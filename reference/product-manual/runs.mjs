// The agent keeps no database. Each run is one NOAN task, and what the next run needs is in the
// agent's own comments on it: the plan, so a run that stopped goes on without asking the model
// again, and at the end where it read to and which changes it carries over.

import { NOTE_MAX, comment, createTask, createdId, getAll, noan, setStatus, tagId } from "../noan.mjs";

const PART = 20000;

const at = (x) => Date.parse(x.createdAt) || 0;
const ascii = (value) => JSON.stringify(value).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
export const runRef = (tag) => `${tag}:run:`;

async function save(taskId, kind, value, intro) {
  const text = ascii(value);
  const parts = Array.from({ length: Math.ceil(text.length / PART) }, (_, i) => text.slice(i * PART, (i + 1) * PART));
  for (const [i, part] of parts.entries()) {
    await comment(taskId, `${i ? "" : `${intro.slice(0, NOTE_MAX - PART - 100)}\n\n`}\`\`\`${kind} ${i + 1}/${parts.length}\n${part}\n\`\`\``);
  }
}

// A run can stop while saving, so only a value with every part counts.
function saved(task, agentId, kind) {
  const parts = (task.comments ?? []).filter((c) => c.creator?.id === agentId).sort((a, b) => at(a) - at(b))
    .map((c) => c.content.trim().match(new RegExp(`\`\`\`${kind} (\\d+)/(\\d+)\\n([\\s\\S]*)\\n\`\`\`$`))).filter(Boolean);
  const total = Number(parts.at(-1)?.[2]);
  const set = parts.slice(-total);
  return total && set.length === total && set.every((p, i) => Number(p[1]) === i + 1) ? JSON.parse(set.map((p) => p[3]).join("")) : null;
}

export const savePlan = (taskId, plan) => save(taskId, "plan", plan, "My working plan, so I can pick this up again if I stop. Nothing to do here.");
export const savedPlan = (task, agentId) => saved(task, agentId, "plan");

export async function finishRun(taskId, summary, record) {
  await save(taskId, "run", record, summary);
  await noan("PATCH", `/tasks/${taskId}`, { completed: true, status: "done" });
}

export async function lastRun(tag, agentId) {
  const known = (await getAll("/tags")).find((t) => t.name.toLowerCase() === tag.toLowerCase());
  if (!known) return null;
  const done = (await getAll(`/tasks?completed=true&tag_id=${known.id}`)).filter((t) => t.externalId?.startsWith(runRef(tag)));
  return done
    .map((t) => ({ opened: at(t), record: saved(t, agentId, "run") }))
    .filter((r) => r.record)
    .sort((x, y) => y.opened - x.opened)
    .map((r) => ({ opened: r.opened, ...r.record }))[0] ?? null;
}

export async function openRun({ tag, agentId, today }) {
  const id = await createTask({
    title: `Product manual run, ${today}`,
    details: "My own task for this run: I read what shipped, draft the manual and changelog changes, and close it. Nothing for you to do here.",
    assignee: agentId, tagIds: [await tagId(tag)], externalId: `${runRef(tag)}${today}`,
  });
  await setStatus(id, "in-progress");
  return id;
}

export async function noteOnce({ title, content, externalId }) {
  const found = (await noan("GET", "/notes?per_page=100&page=1")).items.find((n) => n.externalId === externalId);
  if (found) return found.id;
  return createdId(await noan("POST", "/notes", { title, content: content.length > NOTE_MAX ? `${content.slice(0, NOTE_MAX - 40)}\n\n(Cut here: the note is full.)` : content, externalId }), "note");
}
