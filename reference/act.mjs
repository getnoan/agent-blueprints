// Code's part of a cycle: perform a decision at its operation's autonomy, hand off, or close
// the task. The model never writes anything itself.

import { readFileSync } from "node:fs";
import { RULES } from "../blueprints/validate.mjs";
import { PARK_TAG, addMemo, blockFact, comment, createTask, getAll, memberId, noan, setAssignees, setStatus, setTags, tagId } from "./noan.mjs";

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

export const FACT_MAX = 20000;

// The pages a fact was drafted from: http(s) only, none carrying a credential, at most 20.
// A source is shown to everyone in the project.
export function factSources(urls = []) {
  const out = [];
  for (const raw of urls) {
    let u;
    try { u = new URL(String(raw?.url ?? raw).trim()); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) continue;
    if ([...u.searchParams.keys()].some((k) => /^(api[_-]?key|key|token|access[_-]?token|auth|secret|sig|signature|password|code)$/i.test(k))) continue;
    if (!out.some((s) => s.url === u.href)) out.push({ url: u.href });
    if (out.length === 20) break;
  }
  return out;
}

// The one block holding the subtype's current fact or, when no fact has it yet, the one block
// pinned to it, so a first fact lands where the team set it up. None, or more than one, is for a
// person to settle: the agent never picks between two blocks or makes a new one.
async function blockForSubtype(subtype) {
  let ids = [...new Set((await getAll("/facts")).filter((f) => f.subtype === subtype).map((f) => f.blockId))];
  if (!ids.length) ids = (await getAll("/blocks")).filter((b) => b.subtype === subtype).map((b) => b.id);
  if (ids.length === 1) return ids[0];
  throw new Error(ids.length ? `${ids.length} blocks hold a ${subtype} fact, so name one with block_id` : `No block holds or is pinned to ${subtype}, so name one with block_id`);
}

// noan is built in; every other adapter comes from the caller, keyed by adapter id.
export const NOAN_OPS = {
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
  // A whole new version, as POST /facts always is. It lands or waits for approval as the key's
  // fact change approval setting says. Over the cap it is refused, never cut: a cut fact loses
  // its end silently.
  "write fact": async (input) => {
    const content = String(input.content ?? "");
    if (!content.trim()) throw new Error("write fact needs content");
    if (content.length > FACT_MAX) throw new Error(`The fact is ${content.length} characters, over the ${FACT_MAX} limit, so it wasn't written`);
    const blockId = input.block_id || (input.subtype ? await blockForSubtype(input.subtype) : null);
    if (!blockId) throw new Error("write fact needs block_id or subtype");
    const sources = factSources(input.sources);
    try {
      await noan("POST", "/facts", { blockId, content, ...(sources.length ? { sources } : {}) });
    } catch (e) {
      // A source the API won't take must not cost the fact its write.
      if (!sources.length || e.status !== 400) throw e;
      await noan("POST", "/facts", { blockId, content });
    }
    return `wrote a fact on block ${blockId}`;
  },
  // Pinned to the version read, so NOAN marks the comment outdated once the block moves on. A
  // change that cites it waits for approval.
  "comment on a block": async (input) => {
    const content = String(input.content ?? "").trim();
    if (!content || !input.block_id) throw new Error("comment on a block needs block_id and content");
    const fact = await blockFact(input.block_id);
    if (!fact) throw new Error(`Block ${input.block_id} has no fact to comment on`);
    await noan("POST", `/blocks/${encodeURIComponent(fact.blockSlug)}/comments`, { content, factId: input.fact_id || fact.id });
    return `commented on block ${input.block_id}`;
  },
  "close task": async (input) => {
    if (!input.task_id) throw new Error("close task needs task_id");
    await noan("PATCH", `/tasks/${input.task_id}`, { completed: true, status: "done" });
    return `closed task ${input.task_id}`;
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
