// The tools a request can use, each over the workspace opened for the person asking. No
// tool sends anything outside NOAN, publishes, or writes a fact: a fact change becomes a
// task for the owner to approve.

import { createHash } from "node:crypto";
import { NOTE_MAX, PARK_TAG, createdId } from "../noan.mjs";
import { Refused } from "./workspace.mjs";

const str = (v, max) => String(v ?? "").trim().slice(0, max);
const obj = (properties, required = []) => ({ type: "object", additionalProperties: false, properties, required });
const S = (description) => ({ type: "string", description });
const hash = (...parts) => createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 16);
const words = (q) => str(q, 400).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);

export const TOOLS = [
  { name: "search_facts", description: "Find the business's facts that match a question. It matches words, so use the words a fact would use, and try a second phrasing before saying something isn't recorded.", input_schema: obj({ query: S("what to look for") }, ["query"]) },
  { name: "read_fact", description: "One block's fact in full, by the block from search_facts or list_blocks.", input_schema: obj({ block: S("block slug, id or title") }, ["block"]) },
  { name: "list_stacks", description: "The stacks (areas of the business) you can read.", input_schema: obj({}) },
  { name: "list_blocks", description: "The blocks (one topic each) you can read, optionally in one stack.", input_schema: obj({ stack: S("optional stack title") }) },
  { name: "list_tasks", description: "Tasks on the board, optionally filtered by a word in the title.", input_schema: obj({ query: S("optional word from the title"), done: { type: "boolean", description: "true for completed tasks" } }) },
  { name: "read_task", description: "One task in full with its comments, oldest first.", input_schema: obj({ id: S("task id") }, ["id"]) },
  { name: "list_notes", description: "Notes, optionally filtered by a word in the title.", input_schema: obj({ query: S("optional word from the title") }) },
  { name: "read_note", description: "One note in full.", input_schema: obj({ id: S("note id") }, ["id"]) },
  { name: "search_contacts", description: "Find people and companies in the network by name, company or email.", input_schema: obj({ query: S("name, company or email") }, ["query"]) },
  { name: "read_contact", description: "One contact in full, with their latest memos.", input_schema: obj({ id: S("contact id") }, ["id"]) },
  { name: "list_assets", description: "Saved assets (drafts and documents), optionally filtered by a word in the title.", input_schema: obj({ query: S("optional word from the title") }) },
  { name: "read_asset", description: "One asset's current text.", input_schema: obj({ id: S("asset id") }, ["id"]) },
  { name: "list_tags", description: "The workspace's tags and what each is for.", input_schema: obj({}) },
  { name: "list_members", description: "The people on the team.", input_schema: obj({}) },
  { name: "create_task", description: "Add a task to the board for a teammate. With no assignee it goes to the person asking.", input_schema: obj({ title: S("under 120 characters"), details: S("optional context"), assignee_email: S("optional: a team member's email"), due_date: S("optional YYYY-MM-DD") }, ["title"]) },
  { name: "update_task", description: "Change a task's title, details, status or due date. Details are replaced; to add to a task, comment on it.", input_schema: obj({ id: S("task id"), title: S("optional"), details: S("optional"), status: S("optional: backlog, in-progress or done"), due_date: S('optional YYYY-MM-DD, or "none"') }, ["id"]) },
  { name: "comment_on_task", description: "Add a comment to a task.", input_schema: obj({ id: S("task id"), comment: S("the comment") }, ["id", "comment"]) },
  { name: "assign_task", description: "Add a team member to a task. Everyone already on it stays.", input_schema: obj({ id: S("task id"), email: S("the member's email") }, ["id", "email"]) },
  { name: "tag_task", description: "Add or remove one existing tag on a task.", input_schema: obj({ id: S("task id"), add: S("tag name to add"), remove: S("tag name to remove") }, ["id"]) },
  { name: "create_note", description: "Save a note.", input_schema: obj({ title: S("short title"), content: S("the note") }, ["title", "content"]) },
  { name: "create_contact", description: "Add a person to the network. Someone with the same email is returned as they are.", input_schema: obj({ name: S("full name"), email: S("optional"), company: S("optional"), role: S("optional: their role at that company") }, ["name"]) },
  { name: "update_contact", description: "Correct a contact's name, email, phone number or website.", input_schema: obj({ id: S("contact id"), name: S("optional"), email: S("optional"), phoneNumber: S("optional"), website: S("optional") }, ["id"]) },
  { name: "add_memo", description: "Add a memo to a contact: what was said or agreed, dated in the text.", input_schema: obj({ contact_id: S("contact id"), content: S("the memo"), title: S("optional") }, ["contact_id", "content"]) },
  { name: "create_asset", description: "Save text as an asset, such as a draft the person asked you to keep. It is saved untagged, so nothing publishes it.", input_schema: obj({ title: S("short title"), text: S("the content, exactly as it should be saved"), description: S("optional one line") }, ["title", "text"]) },
  { name: "revise_asset", description: "Save a new version of an asset. Earlier versions are kept.", input_schema: obj({ id: S("asset id"), text: S("the full new content"), title: S("optional new title") }, ["id", "text"]) },
  { name: "create_tag", description: "Create a tag. One with the same name is returned as it is.", input_schema: obj({ name: S("tag name"), usage: S("when this tag should be used") }, ["name", "usage"]) },
  { name: "create_stack", description: "Create a stack. Only the owner can ask for this.", input_schema: obj({ title: S("stack title") }, ["title"]) },
  { name: "create_block", description: "Create an empty block in a stack. Only the owner can ask for this.", input_schema: obj({ stack: S("existing stack title"), title: S("block title") }, ["stack", "title"]) },
  { name: "propose_fact_change", description: "Ask the owner to approve a new fact or a change to one. You never write a fact yourself. Give the whole fact as it should read.", input_schema: obj({ block: S("the block to change, or leave out for a new fact"), content: S("the fact as it should read, in full"), reason: S("why, and who asked") }, ["content", "reason"]) },
];

// person is the verified member asking, or null on a request the whole team reads.
// session is the request's own id, which keeps a repeated run from creating things twice.
// extra is the build's own tools, already cut down to the ones whose keys are set.
export function belt({ ws, person, owner, members, agentId, tag, session, extra = [], env = {} }) {
  const by = person ? `Asked for by ${person.name || person.email}.` : "Asked for on the board.";
  const people = members.filter((m) => m.email && m.id !== agentId);
  const member = (email) => people.find((m) => m.email.toLowerCase() === str(email, 200).toLowerCase());
  const key = (...parts) => `${tag}:${session}:${hash(...parts)}`;
  const contains = (title, query) => !str(query, 100) || String(title ?? "").toLowerCase().includes(str(query, 100).toLowerCase());

  const tasks = (done = false) => ws.list(`/tasks?completed=${done ? "true" : "false"}`);
  const findTask = async (id) => (await tasks()).find((t) => t.id === id) ?? (await tasks(true)).find((t) => t.id === id) ?? null;
  const tags = () => ws.list("/tags");
  const tagNamed = async (name) => (await tags()).find((t) => t.name.toLowerCase() === str(name, 60).toLowerCase()) ?? null;
  const contact = async (id) => { const res = await ws.get(`/contacts/${encodeURIComponent(str(id, 80))}`).catch(() => null); return res?.contact ?? res; };
  const assets = () => ws.list("/assets");
  const asset = async (id) => (await assets()).find((a) => a.id === id || a.originalId === id) ?? null;

  // A task that waits on a person has needs-human and no status; any other starts in backlog.
  async function newTask({ title, details, assigneeId, externalId, forPerson = false, what }) {
    const open = (await ws.list(`/tasks?completed=false&external_id=${encodeURIComponent(externalId)}`)).find((t) => t.externalId === externalId);
    if (open) return { existing: "task", id: open.id, title: open.title };
    const id = createdId(await ws.write("POST", "/tasks", { title: str(title, 200), details: str(details, 2048), externalId, ...(forPerson ? {} : { status: "backlog" }) }, what), "task");
    if (!id) return { dryRun: true, title: str(title, 200) };
    await ws.write("PUT", `/tasks/${id}/assignees`, { assigneeIds: [assigneeId] });
    if (forPerson) {
      const park = (await tagNamed(PARK_TAG))?.id ?? createdId(await ws.write("POST", "/tags", { name: PARK_TAG, usageInstructions: "Set on a task that waits on a person. Leave it as it is." }), "tag");
      await ws.write("PUT", `/tasks/${id}/tags`, { tagIds: [park] });
    }
    return { created: "task", id, title: str(title, 200) };
  }

  const handlers = {
    async search_facts({ query }) {
      const want = words(query);
      return (await ws.facts())
        .map((f) => ({ f, text: `${f.title} ${f.content}`.toLowerCase() }))
        .map(({ f, text }) => ({ f, score: want.filter((w) => text.includes(w)).length }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 8)
        .map(({ f }) => ({ block: f.block, title: f.title, stack: f.stack, fact: f.content.slice(0, 1500), ...(f.content.length > 1500 ? { note: "an excerpt; read_fact reads the whole fact" } : {}) }));
    },
    async read_fact({ block }) {
      const b = await ws.block(str(block, 200));
      if (!b) return { error: "There is no block by that name that you can read here." };
      const f = (await ws.facts()).find((x) => x.block === (b.slug ?? b.id));
      return { block: b.slug ?? b.id, title: b.title, stack: b.stackTitle, fact: f ? f.content.slice(0, 20000) : null };
    },
    async list_stacks() { return (await ws.stacks()).map((s) => ({ title: s.title })); },
    async list_blocks({ stack = "" } = {}) {
      const want = str(stack, 100).toLowerCase();
      return (await ws.blocks()).filter((b) => !want || String(b.stackTitle ?? "").toLowerCase() === want).slice(0, 200).map((b) => ({ block: b.slug ?? b.id, title: b.title, stack: b.stackTitle }));
    },
    async list_tasks({ query = "", done = false } = {}) {
      return (await tasks(done)).filter((t) => contains(t.title, query)).slice(0, 40)
        .map((t) => ({ id: t.id, title: t.title, status: t.status ?? null, dueDate: t.dueDate ?? null, assignees: (t.assignees ?? []).map((a) => a.name ?? a.email), tags: (t.tags ?? []).map((x) => x.name) }));
    },
    async read_task({ id }) {
      const t = await findTask(str(id, 80));
      if (!t) return { error: "No task with that id." };
      const at = (c) => Date.parse(c.createdAt) || 0;
      const comments = [...(t.comments ?? [])].sort((a, b) => at(a) - at(b)).slice(-20).map((c) => ({ by: c.creator?.name ?? "someone", text: str(c.content, 2000) }));
      return { id: t.id, title: t.title, status: t.status ?? null, completed: Boolean(t.completed), dueDate: t.dueDate ?? null, details: str(t.details, 3000), assignees: (t.assignees ?? []).map((a) => a.name ?? a.email), tags: (t.tags ?? []).map((x) => x.name), comments };
    },
    async list_notes({ query = "" } = {}) {
      return (await ws.list("/notes")).filter((n) => contains(n.title, query)).slice(0, 40).map((n) => ({ id: n.id, title: n.title, createdAt: n.createdAt ?? null }));
    },
    async read_note({ id }) {
      const n = (await ws.list("/notes")).find((x) => x.id === str(id, 80));
      return n ? { id: n.id, title: n.title, content: str(n.content, 20000) } : { error: "No note with that id." };
    },
    async search_contacts({ query }) {
      return (await ws.list(`/contacts?q=${encodeURIComponent(str(query, 200))}`)).slice(0, 15).map((c) => ({ id: c.id, name: c.name, email: c.email ?? null }));
    },
    async read_contact({ id }) {
      const c = await contact(id);
      if (!c?.id) return { error: "No contact with that id." };
      return { id: c.id, name: c.name, email: c.email ?? null, phoneNumber: c.phoneNumber ?? null, website: c.website ?? null, tags: (c.tags ?? []).map((x) => x.name), memos: (c.memos ?? []).slice(0, 10).map((m) => ({ title: m.title ?? null, content: str(m.content, 1500) })) };
    },
    async list_assets({ query = "" } = {}) {
      return (await assets()).filter((a) => contains(a.activeVersion?.title ?? a.title, query)).slice(0, 40).map((a) => ({ id: a.id, title: a.activeVersion?.title ?? a.title, tags: (a.tags ?? []).map((x) => x.name) }));
    },
    async read_asset({ id }) {
      const a = await asset(str(id, 80));
      return a ? { id: a.id, title: a.activeVersion?.title ?? a.title, text: str(a.activeVersion?.text, 20000) } : { error: "No asset with that id." };
    },
    async list_tags() { return (await tags()).map((t) => ({ name: t.name, usage: t.usageInstructions ?? null })); },
    async list_members() { return people.map((m) => ({ name: m.name, email: m.email })); },

    async create_task({ title, details = "", assignee_email = "", due_date = "" }) {
      const assignee = assignee_email ? member(assignee_email) : person ?? owner;
      if (!assignee) return { error: `No team member has the email ${str(assignee_email, 200)}. A task can only go to someone on the team.` };
      const due = str(due_date, 20);
      if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) return { error: "Give the due date as YYYY-MM-DD." };
      const made = await newTask({ title, details: `${str(details, 1900)}\n\n${by}`, assigneeId: assignee.id, externalId: key("task", str(title, 200)), what: `created the task "${str(title, 200)}" for ${assignee.name || assignee.email}` });
      if (made.created && due) await ws.write("PATCH", `/tasks/${made.id}`, { dueDate: due });
      return made;
    },
    async update_task({ id, title = "", details = "", status = "", due_date = "" }) {
      const t = await findTask(str(id, 80));
      if (!t) return { error: "No task with that id." };
      const patch = {};
      if (str(title, 200)) patch.title = str(title, 200);
      if (str(details, 2048)) patch.details = str(details, 2048);
      const st = str(status, 20).toLowerCase();
      if (st) {
        if (!["backlog", "in-progress", "done"].includes(st)) return { error: "Status is backlog, in-progress or done." };
        Object.assign(patch, { status: st, completed: st === "done" });
      }
      const due = str(due_date, 20).toLowerCase();
      if (due) {
        if (due !== "none" && !/^\d{4}-\d{2}-\d{2}$/.test(due)) return { error: 'Give the due date as YYYY-MM-DD, or "none".' };
        patch.dueDate = due === "none" ? null : due;
      }
      if (!Object.keys(patch).length) return { unchanged: t.id };
      await ws.write("PATCH", `/tasks/${t.id}`, patch, `changed the ${Object.keys(patch).filter((k) => k !== "completed").join(", ")} of the task "${t.title}"`);
      return { updated: t.id, changed: Object.keys(patch).filter((k) => k !== "completed") };
    },
    async comment_on_task({ id, comment }) {
      const t = await findTask(str(id, 80));
      if (!t) return { error: "No task with that id." };
      await ws.write("POST", `/tasks/${t.id}/comments`, { content: `${str(comment, 8000)}\n\n${by}` }, `commented on the task "${t.title}"`);
      return { commented: t.id };
    },
    async assign_task({ id, email }) {
      const t = await findTask(str(id, 80));
      if (!t) return { error: "No task with that id." };
      const m = member(email);
      if (!m) return { error: `No team member has the email ${str(email, 200)}.` };
      const current = (t.assignees ?? []).map((a) => a.id);
      if (current.includes(m.id)) return { already: t.id };
      await ws.write("PUT", `/tasks/${t.id}/assignees`, { assigneeIds: [...current, m.id] }, `assigned the task "${t.title}" to ${m.name || m.email}`);
      return { assigned: t.id, to: m.name || m.email };
    },
    async tag_task({ id, add = "", remove = "" }) {
      const plus = str(add, 60), minus = str(remove, 60);
      if (!plus && !minus) return { error: "Say which tag to add or remove." };
      if ([plus, minus].some((n) => n.toLowerCase() === PARK_TAG)) return { error: `${PARK_TAG} is set when a task waits on a person and cleared by that person.` };
      const t = await findTask(str(id, 80));
      if (!t) return { error: "No task with that id." };
      const adding = plus ? await tagNamed(plus) : null;
      if (plus && !adding) return { error: `There is no tag called "${plus}". Create it first with create_tag.` };
      const dropping = minus ? (await tagNamed(minus))?.id : null;
      const next = [...new Set([...(t.tags ?? []).map((x) => x.id).filter((x) => x !== dropping), ...(adding ? [adding.id] : [])])];
      await ws.write("PUT", `/tasks/${t.id}/tags`, { tagIds: next }, `changed the tags on the task "${t.title}"`);
      return { tagged: t.id };
    },
    async create_note({ title, content }) {
      const externalId = key("note", str(title, 120));
      const have = (await ws.list("/notes")).find((n) => n.externalId === externalId);
      if (have) return { existing: "note", id: have.id };
      const res = await ws.write("POST", "/notes", { title: str(title, 120), content: `${str(content, NOTE_MAX - 300)}\n\n${by}`, externalId }, `saved the note "${str(title, 120)}"`);
      return { created: "note", id: createdId(res, "note") ?? null };
    },
    async create_contact({ name, email = "", company = "", role = "" }) {
      const address = str(email, 200).toLowerCase();
      if (address) {
        const have = (await ws.list(`/contacts?email=${encodeURIComponent(address)}`)).find((c) => c.email?.toLowerCase() === address);
        if (have) return { existing: "contact", id: have.id, name: have.name };
      }
      const body = { name: str(name, 120), ...(address ? { email: address } : {}), ...(str(company, 120) ? { companyRoles: [{ companyName: str(company, 120), ...(str(role, 120) ? { role: str(role, 120) } : {}) }] } : {}) };
      const res = await ws.write("POST", "/contacts", body, `added the contact ${body.name}`, { retryServerErrors: false });
      return { created: "contact", id: createdId(res, "contact") ?? null, name: body.name };
    },
    async update_contact({ id, ...fields }) {
      const c = await contact(id);
      if (!c?.id) return { error: "No contact with that id." };
      const patch = Object.fromEntries(["name", "email", "phoneNumber", "website"].filter((k) => str(fields[k], 200) && str(fields[k], 200) !== String(c[k] ?? "")).map((k) => [k, str(fields[k], 200)]));
      if (!Object.keys(patch).length) return { unchanged: c.id };
      await ws.write("PATCH", `/contacts/${c.id}`, patch, `changed the ${Object.keys(patch).join(", ")} of the contact ${c.name}`);
      return { updated: c.id, changed: Object.keys(patch) };
    },
    async add_memo({ contact_id, content, title = "" }) {
      const c = await contact(contact_id);
      if (!c?.id) return { error: "No contact with that id." };
      const text = `${str(content, 8000)}\n\n${by}`;
      if ((c.memos ?? []).some((m) => m.content === text)) return { existing: "memo", contact: c.id };
      await ws.write("POST", `/contacts/${c.id}/memos`, { memos: [{ content: text, ...(str(title, 200) ? { title: str(title, 200) } : {}) }] }, `added a memo to ${c.name}`, { retryServerErrors: false });
      return { added: "memo", contact: c.id };
    },
    async create_asset({ title, text, description = "" }) {
      const body = str(text, 50000);
      const have = (await assets()).find((a) => (a.activeVersion?.title ?? a.title) === str(title, 120) && a.activeVersion?.text === body);
      if (have) return { existing: "asset", id: have.id };
      const res = await ws.write("POST", "/assets", { title: str(title, 120), text: body, createPrompt: by, ...(str(description, 500) ? { description: str(description, 500) } : {}) }, `saved the asset "${str(title, 120)}"`, { retryServerErrors: false });
      return { created: "asset", id: createdId(res, "asset") ?? null };
    },
    async revise_asset({ id, text, title = "" }) {
      const a = await asset(str(id, 80));
      if (!a) return { error: "No asset with that id." };
      const name = str(title, 120) || a.activeVersion?.title || a.title || "Untitled";
      if (a.activeVersion?.text === str(text, 50000)) return { unchanged: a.id };
      await ws.write("POST", `/assets/${a.originalId ?? a.id}/versions`, { title: name, text: str(text, 50000), createPrompt: by }, `saved a new version of the asset "${name}"`, { retryServerErrors: false });
      return { revised: a.id };
    },
    async create_tag({ name, usage }) {
      const n = str(name, 60);
      if (n.toLowerCase() === PARK_TAG) return { error: `${PARK_TAG} is the board's own tag.` };
      const have = await tagNamed(n);
      if (have) return { existing: "tag", name: have.name };
      await ws.write("POST", "/tags", { name: n, usageInstructions: str(usage, 1000) || by }, `created the tag ${n}`);
      return { created: "tag", name: n };
    },
    async create_stack({ title }) {
      if (!person || person.id !== owner.id) return { error: "Only the owner can ask for a new stack." };
      const name = str(title, 100);
      if ((await ws.stacks()).some((s) => s.title.toLowerCase() === name.toLowerCase())) return { existing: "stack", title: name };
      await ws.write("POST", "/stacks", { title: name, blocks: [] }, `created the stack ${name}`);
      return { created: "stack", title: name };
    },
    async create_block({ stack, title }) {
      if (!person || person.id !== owner.id) return { error: "Only the owner can ask for a new block." };
      const target = (await ws.stacks()).find((s) => s.title.toLowerCase() === str(stack, 100).toLowerCase());
      if (!target) return { error: "Name an existing stack from list_stacks." };
      const name = str(title, 100);
      if ((await ws.blocks()).some((b) => b.stackTitle === target.title && String(b.title).toLowerCase() === name.toLowerCase())) return { existing: "block", title: name };
      await ws.write("POST", `/stacks/${target.id}/blocks`, { title: name }, `created the block ${name} in ${target.title}`);
      return { created: "block", title: name, stack: target.title };
    },
    async propose_fact_change({ block = "", content, reason }) {
      const ref = str(block, 200);
      if (ref && await ws.isProtected(ref)) return { error: "I can't change my own Config or Playbook, whoever asks. The owner edits them in NOAN." };
      const b = ref ? await ws.block(ref) : null;
      if (ref && !b) return { error: "There is no block by that name that you can read here. Leave block out to propose a new fact." };
      const text = str(content, 1500);
      const where = b ? `the fact in ${b.title} (${b.stackTitle ?? "no stack"})` : "a new fact";
      const made = await newTask({
        title: `Fact change for your approval: ${b ? b.title : str(content, 60)}`,
        details: `${person ? person.name || person.email : "Someone on the board"} asked me to change ${where}. I don't write facts myself.\n\nWhy: ${str(reason, 300)}\n\nProposed text:\n${text}${String(content).trim().length > text.length ? "\n[Cut short here. Ask them for the rest.]" : ""}\n\nTo approve, make the change in NOAN yourself, then complete this task. To decline, complete it with a comment.`,
        assigneeId: owner.id,
        externalId: key("fact", b?.id ?? "", text),
        forPerson: true,
        what: `asked ${owner.name || owner.email} to approve a change to ${where}`,
      });
      return made.existing ? { alreadyQueued: made.id } : { queued: `The owner, ${owner.name || owner.email}, has it to approve. Nothing is changed until they do.` };
    },
  };

  const asker = person ? { name: person.name, email: person.email } : null;
  for (const t of extra) {
    handlers[t.name] = async (input) => {
      const run = () => t.run(input, { env, person: asker });
      if (!t.writes) return run();
      return (await ws.act(t.what ? str(t.what(input), 200) : `used ${t.name}`, run)) ?? { dryRun: true };
    };
  }

  return {
    tools: [...TOOLS, ...extra.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema }))],
    async run(name, input) {
      if (!handlers[name]) return { error: `There is no tool called ${name}.` };
      try {
        return await handlers[name](input ?? {});
      } catch (err) {
        if (err instanceof Refused) return { error: err.message };
        throw err;
      }
    },
  };
}
