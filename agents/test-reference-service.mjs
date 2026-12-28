// The service kit against a local NOAN: closed until read; switched off, an unreadable switch,
// a missing Config, a refused spec, a need not ready or no disclosure line closes it; a short
// grace keeps the last good reading through an outage and no longer; a hand-off waits on the
// routed person; the budget lock refuses over budget, unmetered and while spend can't be read.

import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createBudgetLock, createService, handoff } from "../reference/service/kit.mjs";

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const { guides } = read("../subtype-guides/write-guides.json");
const blueprint = read("../blueprints/customer-service.json");
let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; console.error(`FAIL ${msg}`); } };

const AGENT = { id: "agent-1", name: "Kettlewell Chat", email: null, role: "bot" };
const PRIYA = { id: "m-priya", name: "Priya", email: "priya@kettlewell.example", role: "owner" };
const ANA = { id: "m-ana", name: "Ana", email: "ana@kettlewell.example", role: "member" };
const LINE = "You're chatting with Kettlewell's AI assistant.";
const spec = {
  ...blueprint.spec, name: "Kettlewell Chat", owner: PRIYA.email,
  profile: { triggers: [{ kind: "conversation", surface: "chat-widget", access: "anyone", verify: "none" }], audience: "external", runtime: ["service"] },
  host: { name: "render-web-service", kind: "web-service", plan: "starter" },
  handoff: { routing: { "the vet": ANA.email, Billing: "kettlewell-billing" } },
  disclosure: { render: { "chat-widget": LINE } },
};
const configOf = (s) => `# Kettlewell Chat Agent Config\n\n## Spec\n\n\`\`\`json\n${JSON.stringify(s, null, 2)}\n\`\`\`\n`;
const required = [...spec.needs.filter((n) => n.level === "required").map((n) => n.subtype), "Process/hand-off-rules", "Agent/disclosure"];

let enabled = true, meDown = false, seq = 0;
const db = { tags: [], tasks: [], facts: [] };
const id = (p) => `${p}-${++seq}`;
const fact = (blockId, content, extra = {}) => db.facts.push({ id: id("fact"), blockId, content, approvedAt: "2026-11-01T00:00:00Z", subtype: null, subtypeFrom: null, ...extra });

const server = await new Promise((resolve) => {
  const s = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      const url = new URL(req.url, "http://x");
      const parts = url.pathname.split("/").slice(2);
      const input = body ? JSON.parse(body) : null;
      const send = (status, json) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(json === undefined ? "" : JSON.stringify(json)); };
      const page = (items) => send(200, { items, meta: { hasNext: false } });
      if (parts[0] === "me") return meDown ? send(500, { message: "down" }) : send(200, { identity: { ...AGENT, isEnabled: enabled } });
      if (parts[0] === "agents" && parts[1] === AGENT.id && parts[2] === "needs") {
        const unmet = required.filter((s) => !db.facts.some((f) => f.subtype === s)).map((subtype) => ({ subtype, level: "required", state: "missing", gate: "block", blocks: [] }));
        return send(200, { needs: { blocked: unmet.length > 0, unmet } });
      }
      if (parts[0] === "facts") {
        const block = url.searchParams.get("block_id");
        return page(block ? db.facts.filter((f) => f.blockId === block) : db.facts);
      }
      if (parts[0] === "members") return page([PRIYA, ANA, AGENT]);
      if (req.method === "GET" && parts[0] === "tags") return page(db.tags);
      if (req.method === "POST" && parts[0] === "tags") return (db.tags.push({ id: id("tag"), name: input.name }), send(201, { tag: db.tags.at(-1) }));
      if (req.method === "POST" && parts[0] === "tasks" && !parts[1]) return (db.tasks.push({ id: id("task"), ...input, assignees: [], tags: [] }), send(201, { task: db.tasks.at(-1) }));
      const t = db.tasks.find((x) => x.id === parts[1]);
      if (req.method === "PUT" && parts[2] === "assignees") return (t.assignees = input.assigneeIds, send(204));
      if (req.method === "PUT" && parts[2] === "tags") return (t.tags = input.tagIds.map((i) => db.tags.find((x) => x.id === i).name), send(204));
      send(404, { code: "NotFound" });
    });
  });
  s.listen(0, () => resolve(s));
});
process.env.NOAN_API_URL = `http://127.0.0.1:${server.address().port}`;
process.env.NOAN_API_KEY = "test-key";

let clock = Date.parse("2026-12-16T10:00:00Z");
const now = () => clock;
const env = { CONFIG_BLOCK_ID: "b-config", PLAYBOOK_BLOCK_ID: "b-playbook" };
const quiet = () => {};
const service = (more = {}) => createService({ env, surface: "chat-widget", now, log: quiet, ...more });

const svc = service();
check(svc.state().open === false, "closed before the first reading");

let s = await svc.refresh();
check(!s.open && s.reason === "the Config block has no fact", `no Config fact closes it (got ${s.reason})`);

fact("b-config", configOf(spec));
s = await svc.refresh();
check(!s.open && s.reason === "the Playbook block has no fact", `no Playbook fact closes it (got ${s.reason})`);

fact("b-playbook", "# Kettlewell Chat Playbook\n\nWarm and brief.");
s = await svc.refresh();
check(!s.open && s.reason.startsWith("not ready:") && s.reason.includes("Process/hand-off-rules"), `a required need not ready closes it (got ${s.reason})`);

for (const sub of required) fact(`b-${sub}`, guides[sub].examples.good, { subtype: sub, subtypeFrom: "pinned" });
s = await svc.refresh();
check(s.open && s.disclosure === LINE && s.tag === "kettlewell-chat" && s.fallbackEmail === PRIYA.email && s.playbook.includes("Warm"),
  `ready opens it with the disclosure line, tag and fallback person (got ${s.reason})`);

enabled = false;
s = await svc.refresh();
check(!s.open && s.reason === "switched off in NOAN", "switched off on the Agents page closes it");
enabled = true;

meDown = true;
s = await svc.refresh();
check(!s.open && s.reason.startsWith("NOAN can't be read"), "with no grace, an unreadable switch closes it at once");
meDown = false;

const ours = service({ graceMs: 120_000 });
await ours.refresh();
meDown = true;
clock += 60_000;
s = await ours.refresh();
check(s.open, "with a two-minute grace, an outage a minute after the last good reading keeps it open");
clock += 90_000;
s = await ours.refresh();
check(!s.open && s.reason.startsWith("NOAN can't be read"), "past the grace, the outage closes it");
meDown = false;

const noLine = { ...spec, disclosure: { render: { "voice-widget": "This is an AI." } } };
db.facts.find((f) => f.blockId === "b-config").content = configOf(noLine);
s = await svc.refresh();
check(!s.open && s.reason === "no disclosure line for chat-widget in the spec", `an external agent with no line for its surface stays closed (got ${s.reason})`);

db.facts.find((f) => f.blockId === "b-config").content = "# Kettlewell Chat Agent Config\n\nNo spec here.";
await ours.refresh();
s = await ours.refresh();
check(!s.open && s.reason.startsWith("the Config's spec can't be read"), `a Config with no spec closes it at once, even with a grace (got ${s.reason})`);
db.facts.find((f) => f.blockId === "b-config").content = configOf(spec);

const refused = { ...spec, profile: { ...spec.profile, runtime: ["worker"] } };
db.facts.find((f) => f.blockId === "b-config").content = configOf(refused);
s = await svc.refresh();
check(!s.open && s.reason.includes("conversation-runtime"), `a spec the validator refuses closes it (got ${s.reason})`);
db.facts.find((f) => f.blockId === "b-config").content = configOf(spec);

// A service that writes no words (booking pages) opens with no Playbook and no disclosure line.
const silent = { ...spec, disclosure: undefined };
db.facts.find((f) => f.blockId === "b-config").content = configOf(silent);
const playbookFact = db.facts.find((f) => f.blockId === "b-playbook");
db.facts.splice(db.facts.indexOf(playbookFact), 1);
s = await service({ speaks: false, surface: undefined }).refresh();
check(s.open && s.playbook === null && s.disclosure === null, `with speaks: false it opens with no Playbook and no line (got ${s.reason})`);
check(s.grounding["Process/hand-off-rules"]?.[0] === guides["Process/hand-off-rules"].examples.good, "its reading carries each needed fact's text by subtype");
s = await svc.refresh();
check(!s.open && s.reason === "the Playbook block has no fact", "a service that speaks still needs its Playbook");
db.facts.push(playbookFact);
db.facts.find((f) => f.blockId === "b-config").content = configOf(spec);

// A hand-off waits on the routed person; a name that isn't a person goes to the fallback person.
s = await svc.refresh();
await handoff({ ...s, to: "the vet", title: "Visitor asks about a lame dog", happened: "A visitor asked whether their dog needs seeing today.", told: "A vet will email you within the hour.", respondBy: "within the hour" });
const vet = db.tasks.at(-1);
check(vet.assignees[0] === ANA.id && vet.tags.includes("kettlewell-chat") && vet.tags.includes("needs-human") && vet.status === undefined
  && vet.details.includes("The visitor was told: A vet will email you within the hour.") && vet.details.includes("Respond by: within the hour"),
  `a hand-off is a task for the routed person, waiting on them, with what they were told and when (got ${JSON.stringify(vet)})`);
await handoff({ ...s, to: "Billing", title: "Invoice question", happened: "A visitor asked about an invoice." });
check(db.tasks.at(-1).assignees[0] === PRIYA.id, "a hand-off to an agent tag from a live session goes to the fallback person");

// The budget lock.
let spent = 1, throws = false, reads = 0;
const spentToday = async () => { reads++; if (throws) throw new Error("meter down"); return spent; };
const lock = createBudgetLock({ budgetUsd: 5, spentToday, now, log: quiet });
check(await lock() === false, "under budget opens");
spent = 7;
check(await lock() === false && reads === 1, "a good reading is kept for five minutes");
clock += 5 * 60_000;
check(await lock() === true, "at or over budget locks");
clock += 5 * 60_000;
throws = true;
check(await lock() === true, "an unreadable meter locks");
throws = false; spent = 1;
clock += 30_000;
check(await lock() === true, "a failed reading is kept for a minute");
clock += 31_000;
check(await lock() === false, "it reopens once spend reads under budget");
check(await createBudgetLock({ budgetUsd: 5 })() === true, "a budget with no meter locks");
check(await createBudgetLock({ budgetUsd: 5, allowUnmetered: true })() === false, "unless the operator accepts an unmetered budget by name");
check(await createBudgetLock({ budgetUsd: 0 })() === false, "a budget of 0 is no cap");

server.close();
if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("ok: the service kit opens only when switched on, read and ready with a disclosure line, keeps a short grace only when asked, opens with no Playbook or line for a service that writes no words, hands off to a person, and locks on budget");
