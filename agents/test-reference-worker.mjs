// The reference worker's cycle, through its entry point against a local NOAN and a local
// model: switched off on the Agents page, it does nothing; only its own tagged tasks are worked; a
// reply under review becomes a parked draft that "send" approves, and a teammate's own words
// replace a draft only on a reply; the model sees its own latest finished tasks; a record acts at once; a
// hand-off assigns the routed person with needs-human and a respond-by line; DRY_RUN acts on
// nothing outside; email over Resend becomes tasks and replies on its own thread; a blocking
// need holds; and a failing check files one task and adds to it.

import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { connectResend } from "../reference/run.mjs";
import { runCycle } from "../reference/worker.mjs";
import { addMemo } from "../reference/noan.mjs";

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const { guides } = read("../subtype-guides/write-guides.json");
const blueprint = read("../blueprints/customer-service.json");
let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; console.error(`FAIL ${msg}`); } };

let switchedOff = false, meDown = false;
const AGENT = { id: "agent-1", name: "Kettlewell Help", email: "agent@example.com", role: "bot" };
const PRIYA = { id: "m-priya", name: "Priya", email: "priya@kettlewell.example", role: "owner" };
const ANA = { id: "m-ana", name: "Ana", email: "ana@kettlewell.example", role: "member" };
const MEMBERS = [PRIYA, ANA, AGENT];
const spec = {
  ...blueprint.spec, name: "Kettlewell Help", owner: PRIYA.email, blueprint: "customer-service",
  adapters: [...blueprint.spec.adapters, { id: "updates", kind: "email-out", operations: [{ op: "send update", class: "message", initiates: true }] }],
  handoff: { routing: { "the vet": ANA.email, Billing: "kettlewell-billing" } },
};
const config = `# Kettlewell Help Agent Config\n\n## Spec\n\n\`\`\`json\n${JSON.stringify(spec, null, 2)}\n\`\`\`\n\n## What you do\n\nAnswer customers.\n`;
const required = [...spec.needs.filter((n) => n.level === "required").map((n) => n.subtype), "Process/hand-off-rules", "Agent/disclosure"];

let memoFailsAfterWrite = false;
const db = { tags: [], tasks: [], facts: [], notes: [], writes: [], contacts: [{ id: "contact-sam", name: "Sam Lee", email: "sam@example.com", memos: [{ id: "memo-1", content: "Sam asked about parking last month." }] }] };
let seq = 0;
const id = (p) => `${p}-${++seq}`;
const tag = (name) => db.tags.find((t) => t.name === name) ?? (db.tags.push({ id: id("tag"), name }), db.tags.at(-1));
const fact = (blockId, content, extra = {}) => db.facts.push({ id: id("fact"), blockId, content, approvedAt: "2026-11-01T00:00:00Z", subtype: null, subtypeFrom: null, ...extra });
const task = (title, { assignees = [AGENT], tags = ["kettlewell-help"], completed = false } = {}) =>
  (db.tasks.push({ id: id("task"), title, details: "", status: completed ? "done" : "backlog", completed, externalId: null, createdAt: "2026-11-20T00:00:00Z", assignees, tags: tags.map(tag), contacts: [], comments: [] }), db.tasks.at(-1));
const byTitle = (prefix) => db.tasks.find((t) => t.title.startsWith(prefix));
const says = (t, person, content) => t.comments.push({ id: id("c"), content, createdAt: new Date(Date.parse("2026-11-20T00:00:00Z") + ++seq * 1000).toISOString(), creator: person });
const handBack = (t) => { t.assignees = [AGENT]; };

const serve = (handler) => new Promise((resolve) => {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      const send = (status, json) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(json === undefined ? "" : JSON.stringify(json)); };
      handler(req, new URL(req.url, "http://x"), body ? JSON.parse(body) : null, send);
    });
  });
  server.listen(0, () => resolve(server));
});

const noanServer = await serve((req, url, input, send) => {
  const parts = url.pathname.split("/").slice(2);
  const page = (items) => {
    const n = +(url.searchParams.get("page") ?? 1), per = +(url.searchParams.get("per_page") ?? 100);
    send(200, { items: items.slice((n - 1) * per, n * per), meta: { hasNext: n * per < items.length } });
  };
  if (req.method !== "GET") db.writes.push(`${req.method} ${url.pathname}`);
  if (req.headers.authorization !== "Bearer test-key") return send(401, { code: "Unauthenticated" });
  if (req.method === "GET" && parts[0] === "me") return meDown ? send(500, { message: "down" }) : send(200, { identity: { ...AGENT, ...(switchedOff ? { isEnabled: false } : {}) } });
  if (req.method === "GET" && parts[0] === "members") return page(MEMBERS);
  if (req.method === "GET" && parts[0] === "tags") return page(db.tags);
  if (req.method === "POST" && parts[0] === "tags") return input.usageInstructions ? send(201, { tag: tag(input.name) }) : send(400, { code: "InvalidArguments", message: "usageInstructions: Required" });
  if (req.method === "POST" && parts[0] === "notes") return (db.notes.push(input), send(201, { note: { id: id("note") } }));
  if (parts[0] === "contacts") {
    const c = db.contacts.find((x) => x.id === parts[1]);
    if (req.method === "GET" && !parts[1]) return page(db.contacts.filter((x) => x.email === url.searchParams.get("email")?.toLowerCase()));
    if (!c) return send(404, { code: "NotFound" });
    if (req.method === "GET") return send(200, { contact: c });
    if (req.method === "POST" && parts[2] === "memos") return (c.memos.unshift(...input.memos.map((m) => ({ id: id("memo"), ...m }))), memoFailsAfterWrite ? send(502, {}) : send(201, {}));
  }
  if (req.method === "GET" && parts[0] === "agents" && parts[1] === AGENT.id && parts[2] === "needs") {
    const unmet = required.filter((s) => !db.facts.some((f) => f.subtype === s)).map((subtype) => ({ subtype, level: "required", state: "missing", gate: "block", blocks: [] }));
    return send(200, { needs: { blocked: unmet.length > 0, unmet } });
  }
  if (req.method === "GET" && parts[0] === "facts") {
    const block = url.searchParams.get("block_id");
    return page(block ? db.facts.filter((f) => f.blockId === block) : db.facts);
  }
  if (req.method === "GET" && parts[0] === "tasks") {
    const ext = url.searchParams.get("external_id");
    const done = url.searchParams.get("completed") === "true";
    const tagged = url.searchParams.get("tag_id");
    return page(db.tasks.filter((t) => t.completed === done && (!ext || t.externalId === ext) && (!tagged || t.tags.some((x) => x.id === tagged))).map((t) => ({ ...t, comments: [...t.comments].reverse() })));
  }
  if (req.method === "POST" && parts[0] === "tasks" && !parts[1]) {
    const t = { id: id("task"), title: input.title, details: input.details, status: input.status, externalId: input.externalId ?? null, completed: false, createdAt: new Date().toISOString(), assignees: [], tags: [], contacts: [], comments: [] };
    db.tasks.push(t);
    return send(201, { task: t });
  }
  const t = db.tasks.find((x) => x.id === parts[1]);
  if (!t) return send(404, { code: "NotFound" });
  if (req.method === "PATCH") { Object.assign(t, input); return send(200, { task: t }); }
  if (req.method === "PUT" && parts[2] === "tags") { t.tags = input.tagIds.map((i) => db.tags.find((x) => x.id === i)); return send(204); }
  if (req.method === "PUT" && parts[2] === "contacts") { t.contacts = input.contactIds.map((i) => { const c = db.contacts.find((x) => x.id === i); return { id: c.id, name: c.name }; }); return send(204); }
  if (req.method === "PUT" && parts[2] === "assignees") { t.assignees = input.assigneeIds.map((i) => MEMBERS.find((m) => m.id === i)); return send(204); }
  if (req.method === "POST" && parts[2] === "comments") { says(t, AGENT, input.content); return send(201, { comment: { id: id("c") } }); }
  send(404, { code: "NotFound" });
});

// The model answers by task title. It reads the facts first for Sam, so the tool loop runs.
const asked = [];
const DECISIONS = {
  "Reply to Sam": { decision: "operation", adapter: "mail-out", op: "reply", input: { to: "sam@example.com", text: "We open 9 to 1 on Saturdays." }, summary: "Answered from the hours fact." },
  "Log a follow-up": { decision: "operation", adapter: "noan", op: "create task", input: { title: "Call Sam back on Monday" }, summary: "Sam asked for a call." },
  "My cat hasn't eaten": { decision: "handoff", handoff_to: "the vet", respond_by: "within the hour", summary: "A health question." },
  "Invoice question": { decision: "handoff", handoff_to: "Billing", summary: "Billing owns invoices." },
  "Refund please": { decision: "operation", adapter: "stripe", op: "create refund", input: {}, summary: "Sam wants a refund." },
  "Holiday update": { decision: "operation", adapter: "updates", op: "send update", input: { to: "sam@example.com", text: "We close at noon on 24 December." }, summary: "The holiday hours update." },
  "Thanks for the help": { decision: "done", summary: "Sam said thanks; nothing to do.", memo: "Sam said thanks." },
  "Email from Sam": { decision: "operation", adapter: "mail-out", op: "reply", input: { to: "someone-else@example.net", text: "We open 9 to 1 on Saturdays." }, summary: "Answered from the hours fact.", memo: "Sam asked about Saturday hours and was told 9 to 1." },
};
const modelServer = await serve((req, url, input, send) => {
  const first = input.messages[0].content;
  asked.push(first);
  const key = Object.keys(DECISIONS).find((k) => first.includes(`Task: ${k}`));
  const readFirst = key === "Reply to Sam" && input.messages.length === 1;
  send(200, { content: [readFirst
    ? { type: "tool_use", id: id("tu"), name: "list_facts", input: { subtype: "Organization/contact-and-hours" } }
    : { type: "tool_use", id: id("tu"), name: "decide", input: DECISIONS[key] }] });
});

process.env.NOAN_API_URL = `http://127.0.0.1:${noanServer.address().port}`;
process.env.NOAN_API_KEY = "test-key";
const env = { CONFIG_BLOCK_ID: "b-config", PLAYBOOK_BLOCK_ID: "b-playbook", ANTHROPIC_API_KEY: "model-key", ANTHROPIC_BASE_URL: `http://127.0.0.1:${modelServer.address().port}` };
const mails = [];
const adapters = {
  "mail-out": { reply: async (input, { idempotencyKey }) => { mails.push({ ...input, idempotencyKey }); return `replied to ${input.to}`; } },
  updates: { "send update": async (input) => { mails.push({ ...input, update: true }); return `sent the update to ${input.to}`; } },
};
const lines = [];
const run = (extra = {}) => runCycle({ env: { ...env, ...extra }, connect: () => ({ adapters }), log: (l) => lines.push(l) });
const has = (t, name) => t.tags.some((x) => x.name === name);

// Switched off on the Agents page, or /me failing: nothing runs and nothing is written.
switchedOff = true;
let r = await run();
check(r.status === "switched-off" && db.writes.length === 0, `isEnabled: false stops the cycle with no writes (got ${r.status})`);
switchedOff = false; meDown = true;
r = await run();
check(r.status === "switched-off" && db.writes.length === 0, `a failing GET /me stops the cycle with no writes (got ${r.status})`);
meDown = false;

fact("b-config", config);
fact("b-playbook", "# Kettlewell Help Playbook\n\nWarm and brief.");
task("Reply to Sam about Saturday hours");
task("Someone else's tagged task", { assignees: [PRIYA] });
task("Another agent's task", { tags: ["kettlewell-billing"] });
task("Parked already", { tags: ["kettlewell-help", "needs-human"] });
task("Done already", { completed: true });

// Ready: only Sam's task is worked. A reply starts at review-first, so it becomes a draft parked to Priya.
for (const s of required) fact(`b-${s}`, guides[s].examples.good, { subtype: s, subtypeFrom: "pinned" });
r = await run();
const sam = byTitle("Reply to Sam");
check(r.status === "ready" && r.outcomes.map((o) => `${o.task}=${o.outcome}`).join() === "Reply to Sam about Saturday hours=draft",
  `only its own tagged, unparked, open task is worked, and the reply is drafted (got ${r.status} ${JSON.stringify(r.outcomes ?? r.error)})`);
check(asked.length === 2 && asked.every((a) => a.includes("Task: Reply to Sam")), "the model is asked about Sam's task only, and reads facts before deciding");
check(sam.assignees[0].id === PRIYA.id && has(sam, "needs-human") && sam.status === null && sam.comments.at(-1).content.includes("```draft") && mails.length === 0,
  "the draft is parked to the fallback person with needs-human and no status (the Needs Human column), and nothing is sent");
check(!byTitle("Parked already").comments.length && !byTitle("Someone else's").comments.length, "other tasks are left alone");

// A draft nobody has answered stays put, even when handed back.
handBack(sam);
await run();
check(sam.comments.length === 1 && mails.length === 0, "a draft handed back with no reply waits");

// "send" approves it: the reply goes out once, the task closes and counts as approved.
says(sam, PRIYA, "Send it!");
await run();
check(mails.length === 1 && mails[0].text === "We open 9 to 1 on Saturdays." && mails[0].idempotencyKey === `${sam.id}:mail-out: reply`
  && sam.completed && has(sam, "kettlewell-help-approved") && !has(sam, "needs-human"),
  `"send" performs the parked draft once and closes the task (got ${JSON.stringify(mails)})`);

// "send: <words>" sends the teammate's words instead of the draft's.
const sam2 = task("Reply to Sam about Sunday hours");
DECISIONS["Reply to Sam"].input.text = "Closed on Sundays.";
await run();
handBack(sam2);
says(sam2, PRIYA, "send: We're closed on Sundays, but call the emergency line if it's urgent.");
await run();
check(mails.at(-1)?.text === "We're closed on Sundays, but call the emergency line if it's urgent.", "send: <words> sends the teammate's words verbatim");

// "retry: <guidance>" asks the model again with the guidance, and drafts again.
const sam3 = task("Reply to Sam about holiday hours");
await run();
handBack(sam3);
says(sam3, PRIYA, "retry: mention the Boxing Day closure");
const before = asked.length;
await run();
check(asked.length > before && asked.at(-1).includes("mention the Boxing Day closure") && sam3.comments.filter((c) => c.content.includes("```draft")).length === 2,
  "retry asks the model again with the guidance and parks a new draft");
check(asked.at(-1).includes("Your latest finished tasks") && asked.at(-1).includes("- Reply to Sam about Saturday hours: replied to sam@example.com")
  && !asked.at(-1).includes("Done already"), "the model sees its own latest finished tasks and what it said on each, and not other tasks");

// An update starts at ask-each-time and goes out exactly as approved: "send: <words>" asks for a new draft.
const update = task("Holiday update for Sam");
await run();
check(update.comments.at(-1).content.includes('"send" to approve it exactly as it is') && !update.comments.at(-1).content.includes("send: <your words>"),
  "a draft that isn't a reply doesn't offer to send other words");
handBack(update);
says(update, PRIYA, "send: We're shut all of Christmas week.");
const askedBeforeUpdate = asked.length, mailsBeforeUpdate = mails.length;
await run();
check(mails.length === mailsBeforeUpdate && asked.length > askedBeforeUpdate && asked.at(-1).includes("We're shut all of Christmas week.")
  && update.comments.filter((c) => c.content.includes("```draft")).length === 2, "send: <words> on an update drafts again with the words as guidance, and sends nothing");
handBack(update);
says(update, PRIYA, "send");
await run();
check(mails.at(-1)?.update && mails.at(-1).text === "We close at noon on 24 December." && update.completed, "send on the new draft sends it as drafted");

// A record acts at once; a hand-off routes; an unknown operation and a channel go to the fallback person; done closes.
task("Log a follow-up for Sam");
task("My cat hasn't eaten in two days");
task("Invoice question from Sam");
task("Refund please, Sam");
task("Thanks for the help, from Sam");
r = await run();
const outcome = (p) => r.outcomes.find((o) => o.task.startsWith(p))?.outcome;
check(outcome("Log a follow-up") === "acted" && byTitle("Call Sam back").assignees[0].id === PRIYA.id && byTitle("Log a follow-up").completed,
  "a noan record acts at once and closes the task");
const cat = byTitle("My cat");
check(cat.assignees[0].id === ANA.id && has(cat, "needs-human") && cat.status === null && cat.comments.at(-1).content.includes("Respond by: within the hour"),
  "a hand-off assigns the routed person with needs-human and a respond-by line");
const invoice = byTitle("Invoice question");
check(has(invoice, "kettlewell-billing") && !has(invoice, "kettlewell-help") && !has(invoice, "needs-human") && invoice.status === "backlog", "a hand-off to another agent moves the task to that agent's tag, in backlog");
check(outcome("Refund please") === "handoff: unknown operation" && byTitle("Refund please").assignees[0].id === PRIYA.id, "an operation outside the spec is handed to the fallback person");
check(outcome("Thanks for the help") === "done" && byTitle("Thanks for the help").completed, "done closes the task");
check(lines.includes("Thanks for the help, from Sam: no contact on the task, so no memo") && db.contacts[0].memos.length === 1, "a task with no linked contact writes no memo");

// DRY_RUN acts on nothing outside: no mail, no task, only a comment on the test task.
const mailsBefore = mails.length, tasksBefore = db.tasks.length;
task("Reply to Sam about parking");
task("Log a follow-up about parking");
await run({ DRY_RUN: "1" });
check(mails.length === mailsBefore && db.tasks.length === tasksBefore + 2 && byTitle("Reply to Sam about parking").comments[0].content.startsWith("Dry run")
  && byTitle("Log a follow-up about parking").comments[0].content.startsWith("Dry run"), "DRY_RUN sends and creates nothing, and says on the task what it would have done");

// Email over Resend, connected the way run.mjs does it. Mail to the support address becomes one
// task each, once. The reply goes to the sender on the email's own thread with the disclosure
// line, whatever the model put in `to`, and nothing goes out without a disclosure line.
const HOUR = 3600000;
const inbox = [
  { id: "m1", from: "Sam Lee <sam@example.com>", to: ["support@kettlewell.example"], subject: "Saturday hours", created_at: new Date(Date.now() - HOUR).toISOString(), message_id: "<m1@mail>", text: "Are you open on Saturday?" },
  { id: "m2", from: "Kettlewell Help <support@kettlewell.example>", to: ["support@kettlewell.example"], subject: "Our own copy", created_at: new Date(Date.now() - HOUR).toISOString(), text: "x" },
  { id: "m3", from: "Jo <jo@example.com>", to: ["billing@kettlewell.example"], subject: "Another inbox", created_at: new Date(Date.now() - HOUR).toISOString(), text: "x" },
  { id: "m4", from: "Old <old@example.com>", to: ["support@kettlewell.example"], subject: "Last month", created_at: new Date(Date.now() - 10 * 24 * HOUR).toISOString(), text: "x" },
];
const sent = [];
const resendServer = await serve((req, url, input, send) => {
  if (req.headers.authorization !== "Bearer resend-key") return send(401, {});
  if (req.method === "GET" && url.pathname === "/emails/receiving") return send(200, { data: [...inbox].reverse() });
  const m = url.pathname.match(/^\/emails\/receiving\/(.+)$/);
  if (req.method === "GET" && m) return send(200, inbox.find((x) => x.id === m[1]));
  if (req.method === "POST" && url.pathname === "/emails") return (sent.push({ ...input, key: req.headers["idempotency-key"] }), send(200, { id: id("sent") }));
  send(404, {});
});
process.env.RESEND_API_URL = `http://127.0.0.1:${resendServer.address().port}`;
process.env.RESEND_API_KEY = "resend-key";
const mailEnv = { MAIL_ADDRESS: "support@kettlewell.example", MAIL_FROM: "Kettlewell Help <support@kettlewell.example>" };
const runMail = (more = {}, cycleEnv = {}) => runCycle({ env: { ...env, ...cycleEnv }, connect: connectResend({ ...mailEnv, ...more }), log: (l) => lines.push(l) });
const fromEmail = () => db.tasks.filter((t) => t.externalId?.startsWith("resend:"));

await runMail();
const samMail = fromEmail()[0];
check(fromEmail().length === 1 && samMail.externalId === "resend:m1" && samMail.details === "Are you open on Saturday?" && has(samMail, "kettlewell-help") && samMail.comments.at(-1)?.content.includes("```draft"),
  `only new mail to the support address becomes a task, and its reply is drafted (got ${fromEmail().map((t) => t.externalId)})`);
check(samMail.contacts.map((c) => c.id).join() === "contact-sam" && asked.at(-1).includes("Earlier memos on this customer, newest first:\nSam asked about parking last month.")
  && samMail.comments.at(-1).content.includes('"memo": "Sam asked about Saturday hours and was told 9 to 1."') && db.contacts[0].memos.length === 1,
  "intake links the sender's contact, the model reads its earlier memos, and a drafted reply carries its memo without writing it");
await runMail();
check(fromEmail().length === 1, "the same email never becomes a second task");

handBack(samMail);
says(samMail, PRIYA, "send");
r = await runMail();
check(r.status === "failed" && r.check === "act" && sent.length === 0, `with no disclosure line in the spec, no email goes out and the run fails visibly (got ${r.status} ${r.check})`);

const disclosed = { ...spec, disclosure: { render: { email: "I'm Kettlewell's AI assistant. A person reads anything I can't answer." } } };
db.facts.find((f) => f.blockId === "b-config").content = config.replace(JSON.stringify(spec, null, 2), JSON.stringify(disclosed, null, 2));
await runMail();
check(sent.length === 1 && sent[0].to.join() === "sam@example.com" && sent[0].subject === "Re: Saturday hours" && sent[0].headers?.["In-Reply-To"] === "<m1@mail>"
  && sent[0].text.endsWith("A person reads anything I can't answer.") && sent[0].key === `${samMail.id}:mail-out: reply` && samMail.completed,
  `the approved reply goes to the sender on the same thread with the disclosure line, never to the model's address (got ${JSON.stringify(sent[0])})`);
check(db.contacts[0].memos[0].content === "Sam asked about Saturday hours and was told 9 to 1." && db.contacts[0].memos[0].title === samMail.title && db.contacts[0].memos.length === 2,
  "once the reply is sent, its memo is saved on the task's contact");

inbox.push({ id: "m5", from: "Alex <alex@example.com>", to: ["support@kettlewell.example"], subject: "Re: Prices", created_at: new Date().toISOString(), message_id: "<m5@mail>", text: "How much is a check-up?" });
DECISIONS["Email from Alex"] = { ...DECISIONS["Email from Sam"] };
await runMail({ TEST_RECIPIENT: "priya@kettlewell.example" });
const alex = fromEmail().find((t) => t.externalId === "resend:m5");
handBack(alex);
says(alex, PRIYA, "send");
await runMail({ TEST_RECIPIENT: "priya@kettlewell.example" });
check(sent.length === 2 && sent[1].to.join() === "priya@kettlewell.example" && sent[1].subject === "Re: Prices", "TEST_RECIPIENT gets the mail instead of the customer");

inbox.push({ id: "m6", from: "Kim <kim@example.com>", to: ["support@kettlewell.example"], subject: "Booking", created_at: new Date().toISOString(), text: "Can I book for Friday?" });
await runMail({}, { DRY_RUN: "1" });
check(!fromEmail().some((t) => t.externalId === "resend:m6"), "a dry run turns no real email into a task");
await runMail();
check(fromEmail().some((t) => t.externalId === "resend:m6"), "the next live run picks the email up");

// A test task that didn't come from an email replies to TEST_RECIPIENT, and to no one without it.
DECISIONS["Email from Kim"] = { decision: "done", summary: "Booked." };
const vaccines = task("Reply to Sam about vaccines");
await runMail();
handBack(vaccines);
says(vaccines, PRIYA, "send");
const sentBefore = sent.length;
r = await runMail();
check(r.status === "failed" && r.check === "act" && sent.length === sentBefore && !vaccines.completed,
  `without TEST_RECIPIENT a test task's reply isn't sent and the run fails visibly (got ${r.status} ${r.check})`);
await runMail({ TEST_RECIPIENT: "priya@kettlewell.example" });
check(sent.length === sentBefore + 1 && sent.at(-1).to.join() === "priya@kettlewell.example" && sent.at(-1).subject === "Re: Reply to Sam about vaccines"
  && !sent.at(-1).headers && sent.at(-1).text.endsWith("A person reads anything I can't answer.") && vaccines.completed,
  `with TEST_RECIPIENT a test task's reply goes there, with the disclosure line (got ${JSON.stringify(sent.at(-1))})`);

// Without MAIL_ADDRESS there is no intake, and the cycle still runs.
inbox.push({ id: "m7", from: "Lee <lee@example.com>", to: ["support@kettlewell.example"], subject: "Hello", created_at: new Date().toISOString(), text: "Hi" });
r = await runCycle({ env, connect: connectResend({ MAIL_FROM: mailEnv.MAIL_FROM }), log: (l) => lines.push(l) });
check(r.status === "ready" && !fromEmail().some((t) => t.externalId === "resend:m7") && lines.includes("No MAIL_ADDRESS, so no email intake"),
  `with no MAIL_ADDRESS intake is skipped and the cycle runs (got ${r.status} ${r.error ?? ""})`);

// Hand-off rules missing: hold, hand the task to Priya, file one task, and file it only once.
db.facts = db.facts.filter((f) => f.subtype !== "Process/hand-off-rules");
const held = task("Reply to Sam about prices");
r = await run();
const notReady = () => db.tasks.filter((t) => t.externalId === "kettlewell-help:not-ready");
check(r.status === "holding" && r.blocking.join() === "Process/hand-off-rules", `a missing required need holds the agent (got ${r.status} ${r.blocking})`);
check(held.assignees[0].id === PRIYA.id && has(held, "needs-human") && held.status === null && has(held, "kettlewell-help") && held.comments[0]?.content.includes("Process/hand-off-rules is missing"),
  "its task is parked to the fallback person, keeps its tag, and says which need isn't ready");
check(notReady().length === 1 && notReady()[0].assignees[0].id === PRIYA.id && notReady()[0].status == null && has(notReady()[0], "needs-human"), "one task is filed for the owner, in the Needs Human column");
await run();
check(notReady().length === 1, "a second holding cycle doesn't file another task");

// A spec the validator refuses: one failing task, added to on the next run.
db.facts.find((f) => f.blockId === "b-config").content = config.replace('"audience": "external"', '"audience": "everyone"');
r = await run();
const failing = () => db.tasks.filter((t) => t.externalId === "kettlewell-help:failing:spec");
check(r.status === "failed" && r.check === "spec" && failing().length === 1 && failing()[0].assignees[0].id === PRIYA.id && failing()[0].status == null && has(failing()[0], "needs-human"),
  `a refused spec files one task for the fallback person (got ${r.status} ${r.check})`);
await run();
check(failing().length === 1 && failing()[0].comments.length === 1 && failing()[0].comments[0].content.includes("spec check failed"), "a repeat failure adds to the open task instead of filing another");

memoFailsAfterWrite = true;
const memosBefore = db.contacts[0].memos.length;
const memoError = await addMemo("contact-sam", { content: "Written once." }).then(() => null, (err) => err);
memoFailsAfterWrite = false;
check(memoError?.status === 502 && db.contacts[0].memos.length === memosBefore + 1, "a memo write that fails after landing isn't retried into a duplicate");

noanServer.close();
modelServer.close();
resendServer.close();
if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("ok: the reference worker stops when switched off, works only its own tasks, drafts, sends on approval, acts, hands off, dry-runs, turns email into tasks and replies on its thread, holds, and files one task per failing check");
