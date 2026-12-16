// One cycle of an agent built from a blueprint: the on/off switch, the
// self-check, read the Config and Playbook, find its tasks, decide and act on each, and
// fail visibly.

import { readFileSync } from "node:fs";
import { readiness } from "../blueprints/readiness.mjs";
import { validate } from "../blueprints/validate.mjs";
import { act, findOperation, pendingDraft, takesOwnWords } from "./act.mjs";
import { decide } from "./decide.mjs";
import {
  PARK_TAG, blockFact, comment, createTask, getAll, memberId, noan, openTaskByExternalId, recentMemos, setAssignees, setStatus, setTags, tagId,
} from "./noan.mjs";

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const VOCABULARY = read("../subtype-guides/subtypes.json");
const { guides: GUIDES } = read("../subtype-guides/write-guides.json");

const kebab = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function parseSpec(config) {
  const m = config.match(/^## Spec\s*\n+```json\n([\s\S]*?)\n```/m);
  if (!m) throw new Error("The Config has no ## Spec block with a json fence");
  return JSON.parse(m[1]);
}

// connect(spec) returns { adapters, intake }: the operations of every adapter but noan as
// { [adapter id]: { [op]: (input, { idempotencyKey, task }) => result } }, and the steps that
// turn events into tasks, each called with { tag, agentId }.
export async function runCycle({ env = process.env, today = new Date().toISOString().slice(0, 10), connect = () => ({}), log = console.log } = {}) {
  const me = await noan("GET", "/me").catch(() => null);
  if (!me?.identity || me.identity.isEnabled === false) {
    log(me?.identity ? "Switched off in NOAN, so nothing runs" : "GET /me failed, so nothing runs");
    return { status: "switched-off" };
  }

  const configFact = await blockFact(env.CONFIG_BLOCK_ID);
  const spec = configFact ? parseSpec(configFact.content) : null;
  if (!spec) throw new Error("The Config block has no fact");
  const tag = env.AGENT_TAG || kebab(spec.name);
  const fallbackEmail = spec.handoff?.fallback || spec.owner;

  return failVisibly({ tag, fallbackEmail, log }, async (check) => {
    check("spec");
    const verdict = validate(spec, { vocabulary: VOCABULARY });
    if (!verdict.ok) throw new Error(verdict.refuse.map((r) => `${r.message} (${JSON.stringify(r.detail)})`).join("\n"));

    check("playbook");
    const playbook = await blockFact(env.PLAYBOOK_BLOCK_ID);
    if (!playbook) throw new Error("The Playbook block has no fact");

    check("intake");
    const { identity } = me;
    const { adapters = {}, intake = [] } = connect(spec);
    // A dry run works only the test tasks, so real mail waits in its inbox for the live run.
    if (env.DRY_RUN === "1") log("Dry run: no intake");
    else for (const step of intake) await step({ tag, agentId: identity.id, log });

    check("self-check");
    const allFacts = await getAll("/facts");
    const facts = allFacts.filter((f) => f.subtype);
    const trusted = [...new Set(facts.filter((f) => f.subtypeFrom === "classifier").map((f) => f.subtype))];
    const ready = readiness({ key: tag, spec }, facts.map((f) => ({
      id: f.id, subtype: f.subtype, label: f.subtypeFrom, approved: Boolean(f.approvedAt), stack: null, content: f.content,
    })), { vocabulary: VOCABULARY, guides: GUIDES, trusted, today });

    check("tasks");
    // The API lists comments newest first, and pendingDraft and the model both read them oldest first.
    const at = (c) => Date.parse(c.createdAt) || 0;
    // A parked draft comes back once a teammate has replied to it and assigned it back.
    const tasks = (await getAll("/tasks?completed=false"))
      .map((t) => ({ ...t, comments: [...(t.comments ?? [])].sort((a, b) => at(a) - at(b)) }))
      .filter((t) =>
      t.assignees?.some((a) => a.id === identity.id)
      && t.tags?.some((x) => x.name === tag)
      && (!t.tags?.some((x) => x.name === PARK_TAG) || pendingDraft(t, identity.id)?.reply));

    const blocking = ready.needs.filter((n) => n.gate === "block");
    if (blocking.length) {
      await hold({ tag, fallbackEmail, tasks, blocking, log });
      return { status: "holding", blocking: blocking.map((n) => n.subtype), tasks: [] };
    }
    const batch = tasks.slice(0, spec.limits?.tasks_per_cycle ?? tasks.length);
    log(`${batch.length} of ${tasks.length} task(s) to work`);
    check("act");
    const history = batch.length ? await recentWork(tag, identity.id) : [];
    const outcomes = [];
    for (const task of batch) {
      const pending = pendingDraft(task, identity.id);
      const verb = pending?.reply?.verb;
      const ownWords = verb === "send_with_text" && takesOwnWords(findOperation(spec, pending.draft.adapter, pending.draft.op)?.operation);
      const approval = verb === "send" || ownWords;
      const decision = approval
        ? { decision: "operation", ...pending.draft, input: ownWords ? { ...pending.draft.input, text: pending.reply.payload } : pending.draft.input, summary: "Sent after a teammate approved the draft." }
        : await decide({ task, config: configFact.content, playbook: playbook.content, spec, facts: allFacts, agentId: identity.id, memos: task.contacts?.[0] ? await recentMemos(task.contacts[0].id) : [], history, guidance: pending?.reply?.payload, env });
      outcomes.push({ task: task.title, outcome: await act({ task, decision, spec, tag, agentId: identity.id, fallbackEmail, adapters, dryRun: env.DRY_RUN === "1", approved: Boolean(approval), log }) });
    }
    return { status: "ready", outcomes };
  });
}

// The ten latest finished tasks the agent commented on, newest first, each with its last comment,
// so the model knows what earlier runs already did.
async function recentWork(tag, agentId) {
  const at = (c) => Date.parse(c.createdAt) || 0;
  return (await getAll(`/tasks?completed=true&tag_id=${await tagId(tag)}`))
    .map((t) => ({ title: t.title, last: [...(t.comments ?? [])].sort((a, b) => at(b) - at(a)).find((c) => c.creator?.id === agentId), when: Date.parse(t.updatedAt ?? t.createdAt) || 0 }))
    .filter((t) => t.last)
    .sort((a, b) => b.when - a.when)
    .slice(0, 10)
    .map((t) => `${t.title}: ${t.last.content.replace(/```draft[\s\S]*?```/g, "").trim().slice(0, 300)}`);
}

// Holding mode: act on nothing, hand each task to the fallback person, and file one
// task for the owner.
async function hold({ tag, fallbackEmail, tasks, blocking, log }) {
  const line = `Not ready: ${blocking.map((n) => `${n.subtype} is ${n.state}`).join(", ")}.`;
  log(`Holding. ${line}`);
  const person = await memberId(fallbackEmail);
  const park = await tagId(PARK_TAG);
  for (const t of tasks) {
    await setTags(t.id, [...t.tags.map((x) => x.id), park]);
    await setStatus(t.id, null);
    await setAssignees(t.id, [person]);
    await comment(t.id, `Handed to you because I can't run yet. ${line}`);
  }
  const externalId = `${tag}:not-ready`;
  if (!(await openTaskByExternalId(externalId))) {
    await createTask({ title: `${tag} can't run until its facts are ready`, details: `${line}\nFill these needs, and I pick work up again on the next cycle.`, assignee: person, externalId, forPerson: true });
  }
}

// A failing check files one open task for the fallback person and adds to it on repeats.
export async function failVisibly({ tag, fallbackEmail, log }, body) {
  let current = "start";
  try {
    return await body((name) => { current = name; });
  } catch (err) {
    log(`Failed at ${current}: ${err.message}`);
    const externalId = `${tag}:failing:${current}`;
    const open = await openTaskByExternalId(externalId);
    const text = `The ${current} check failed:\n${err.message}`;
    if (open) await comment(open.id, text);
    else await createTask({ title: `${tag}: the ${current} check is failing`, details: text, assignee: await memberId(fallbackEmail), externalId, forPerson: true });
    return { status: "failed", check: current, error: err.message };
  }
}
