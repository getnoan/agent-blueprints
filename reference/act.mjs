// Code's part of a cycle: perform a decision at its operation's autonomy, hand off, or close
// the task. The model never writes anything itself.

import { readFileSync } from "node:fs";
import { RULES } from "../blueprints/validate.mjs";
import { PARK_TAG, addMemo, comment, createTask, getAll, memberId, noan, setAssignees, setStatus, setTags, tagId } from "./noan.mjs";

const GRAMMAR = JSON.parse(readFileSync(new URL("../agents/comment-grammar.json", import.meta.url), "utf8"));
const DRAFT = /```draft\n([\s\S]*?)\n```/;

export function commentVerb(text) {
  for (const [verb, { pattern, payload }] of Object.entries(GRAMMAR.verbs)) {
    const m = text.match(new RegExp(pattern, "i"));
    if (m) return { verb, payload: payload ? m[payload] : null };
  }
  return { verb: GRAMMAR.fallback.verb, payload: text };
}

export function pendingDraft(task, agentId) {
  const comments = task.comments ?? [];
  const at = comments.findLastIndex((c) => c.creator?.id === agentId && DRAFT.test(c.content));
  if (at < 0) return null;
  const reply = comments.slice(at + 1).find((c) => c.creator?.id !== agentId);
  return { draft: JSON.parse(comments[at].content.match(DRAFT)[1]), reply: reply ? commentVerb(reply.content) : null };
}

export function findOperation(spec, adapter, op) {
  const a = (spec.adapters ?? []).find((x) => x.id === adapter);
  const o = a?.operations?.find((x) => x.op === op);
  return o ? { adapter: a, operation: o } : null;
}

// A teammate's own words replace a draft only on a reply. A newsletter, a post or a refund goes
// out exactly as it was approved.
export function takesOwnWords(operation) {
  return operation?.class === "message" && !operation.initiates;
}

export function autonomyOf(operation) {
  if (operation.autonomy) return operation.autonomy;
  const cls = RULES.classes[operation.class];
  return operation.class === "message" && operation.initiates ? cls.starts_at_when_initiates : cls.starts_at;
}

// review-first drafts until both parts of the review window have passed.
async function reviewWindowOpen(spec, tag) {
  const { acts, days } = spec.autonomy?.review_window ?? RULES.defaults.autonomy.review_window;
  const approved = (await getAll("/tasks?completed=true")).filter((t) => t.tags?.some((x) => x.name === `${tag}-approved`));
  if (approved.length < acts) return true;
  const first = Math.min(...approved.map((t) => Date.parse(t.createdAt)));
  return Date.now() - first < days * 86400000;
}

// noan is built in; every other adapter comes from the caller, keyed by adapter id.
const NOAN_OPS = {
  "create task": async (input, { fallbackId }) => {
    const assignee = input.assignee_email ? await memberId(input.assignee_email) : fallbackId;
    return `created task ${await createTask({ title: input.title, details: input.details ?? "", assignee })}`;
  },
  "write note": async (input) => {
    await noan("POST", "/notes", { title: input.title, content: String(input.content).slice(0, 25000) });
    return "wrote a note";
  },
  "write memo": async (input) => {
    const contact = (await noan("GET", `/contacts?email=${encodeURIComponent(input.contact_email)}`)).items?.[0];
    if (!contact) throw new Error(`No contact has the email ${input.contact_email}`);
    await noan("POST", `/contacts/${contact.id}/memos`, { memos: [{ content: input.content, ...(input.title ? { title: input.title } : {}) }] });
    return "wrote a memo";
  },
};

async function perform({ adapter, operation, input, idempotencyKey, adapters, fallbackId, task }) {
  if (adapter.service === "noan" || adapter.id === "noan") {
    const run = NOAN_OPS[operation.op];
    if (!run) throw new Error(`No implementation for noan: ${operation.op}`);
    return run(input, { fallbackId });
  }
  const run = adapters[adapter.id]?.[operation.op];
  if (!run) throw new Error(`No implementation for ${adapter.id}: ${operation.op}`);
  return run(input, { idempotencyKey, task });
}

const close = (taskId) => noan("PATCH", `/tasks/${taskId}`, { completed: true, status: "done" });

// Never throws: the decision has already been carried out.
async function record(task, decision, log) {
  const memo = decision.memo?.trim();
  if (!memo) return;
  const contact = task.contacts?.[0];
  if (!contact) return log(`${task.title}: no contact on the task, so no memo`);
  await addMemo(contact.id, { title: task.title, content: memo }).catch((err) => log(`${task.title}: the memo wasn't saved: ${err.message}`));
}

async function park(task, personId, text, extraTags = []) {
  await setTags(task.id, [...task.tags.map((x) => x.id), await tagId(PARK_TAG), ...extraTags]);
  await setAssignees(task.id, [personId]);
  await setStatus(task.id, null);
  await comment(task.id, text);
}

export async function act({ task, decision, spec, tag, agentId, fallbackEmail, adapters = {}, dryRun = false, approved = false, log = console.log }) {
  const fallbackId = await memberId(fallbackEmail);

  if (decision.decision === "done") {
    if (!dryRun) await record(task, decision, log);
    await comment(task.id, decision.summary);
    await close(task.id);
    return "done";
  }

  if (decision.decision === "handoff") {
    const to = spec.handoff?.routing?.[decision.handoff_to];
    const respond = decision.respond_by ? `\nRespond by: ${decision.respond_by}` : "";
    if (to && !to.includes("@") && !to.startsWith("#")) {
      const tags = task.tags.filter((x) => x.name !== tag && x.name !== PARK_TAG).map((x) => x.id);
      await setTags(task.id, [...tags, await tagId(to)]);
      await setStatus(task.id, "backlog");
      if (!dryRun) await record(task, decision, log);
      await comment(task.id, `Handed to ${to}. ${decision.summary}${respond}`);
      return `handoff to agent ${to}`;
    }
    const personId = to?.includes("@") ? await memberId(to) : fallbackId;
    const via = to?.startsWith("#") ? ` (${to} isn't reachable from here, so this comes to you)` : "";
    await park(task, personId, `Handed to you${via}: ${decision.summary}${respond}`);
    if (!dryRun) await record(task, decision, log);
    return "handoff";
  }

  const found = findOperation(spec, decision.adapter, decision.op);
  if (!found) {
    await park(task, fallbackId, `I chose ${decision.adapter}: ${decision.op}, which isn't in my spec, so this comes to you. ${decision.summary}`);
    return "handoff: unknown operation";
  }
  const level = autonomyOf(found.operation);
  const drafts = !approved && (level === "ask-each-time" || (level === "review-first" && await reviewWindowOpen(spec, tag)));
  const what = `${found.adapter.id}: ${found.operation.op}`;

  if (dryRun) {
    const memo = decision.memo ? ` Memo: ${decision.memo}` : "";
    await comment(task.id, `Dry run. I would ${drafts ? "draft" : "do"} ${what} with ${JSON.stringify(decision.input ?? {})}. ${decision.summary}${memo}`);
    await close(task.id);
    return "dry run";
  }
  if (drafts) {
    const draft = { adapter: decision.adapter, op: decision.op, input: decision.input ?? {}, ...(decision.memo ? { memo: decision.memo } : {}) };
    const options = takesOwnWords(found.operation)
      ? `Reply "send" to approve, "send: <your words>" to send your words instead, or "retry: <guidance>" for a new draft.`
      : `Reply "send" to approve it exactly as it is, or "retry: <guidance>" for a new draft.`;
    await park(task, fallbackId, `Draft for your approval: ${what}. ${decision.summary}\n\n\`\`\`draft\n${JSON.stringify(draft, null, 2)}\n\`\`\`\n\n${options} Then assign it back to me.`);
    return "draft";
  }
  const result = await perform({ ...found, input: decision.input ?? {}, idempotencyKey: `${task.id}:${what}`, adapters, fallbackId, task });
  log(`${task.title}: ${result}`);
  await record(task, decision, log);
  if (approved) await setTags(task.id, [...task.tags.filter((x) => x.name !== PARK_TAG).map((x) => x.id), await tagId(`${tag}-approved`)]);
  await comment(task.id, `${result}. ${decision.summary}`);
  await close(task.id);
  return "acted";
}
