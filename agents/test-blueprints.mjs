// The blueprint data and its templates name only the blueprint's own subtypes, the
// validator takes every spec, and each blueprint's required needs include what its audience adds.

import { readFileSync, readdirSync } from "node:fs";
import { RULES, validate } from "../blueprints/validate.mjs";
import { parseSpec } from "../reference/worker.mjs";

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const vocabulary = read("../subtype-guides/subtypes.json");
const AUDIENCE_NEEDS = RULES.required_by_audience;
let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; console.error(`FAIL ${msg}`); } };

const assignable = new Set(vocabulary.subtypes.filter((s) => s.status === "vocabulary").map((s) => s.key));
// A draft blueprint waits on a vocabulary release, so it may also name candidates.
const known = new Set(vocabulary.subtypes.map((s) => s.key));
const blueprints = Object.fromEntries(readdirSync(new URL("../blueprints/", import.meta.url))
  .filter((f) => f.endsWith(".json"))
  .map((f) => { const b = read(`../blueprints/${f}`); return [b.key, b]; }));

for (const b of Object.values(blueprints)) {
  // A draft names candidates, which only the vocabulary release makes valid needs.
  const refused = validate(b.spec, { vocabulary, partial: true }).refuse
    .filter((r) => !(b.status === "draft" && r.id === "need-vocabulary"));
  check(refused.length === 0, `${b.key}: the validator refuses its spec: ${JSON.stringify(refused)}`);
  const keys = b.spec.needs.map((n) => n.subtype);
  for (const k of keys) {
    if (b.status === "draft") check(known.has(k), `${b.key}: ${k} is not a vocabulary subtype or a candidate`);
    else check(assignable.has(k), `${b.key}: ${k} is not a vocabulary subtype`);
  }
  check(new Set(keys).size === keys.length, `${b.key}: a subtype is listed twice`);
  check(b.spec.needs.every((n) => ["required", "recommended"].includes(n.level)), `${b.key}: a need has an unknown level`);

  if (!b.templates) continue;
  const needs = new Set([...keys, ...(AUDIENCE_NEEDS[b.spec.profile.audience] || [])]);
  const fills = new Set(Object.keys(b.templates.fills));
  const used = new Set();
  for (const part of ["config", "playbook"].filter((p) => b.templates[p])) {
    const text = readFileSync(new URL(`../blueprints/${b.templates[part]}`, import.meta.url), "utf8");
    for (const [, name] of text.matchAll(/\{\{(\w+)\}\}/g)) {
      used.add(name);
      check(fills.has(name), `${b.key} ${part}: {{${name}}} is not in templates.fills`);
    }
    for (const [, key] of text.matchAll(/`([A-Z][a-z]+\/[a-z-]+)`/g)) {
      check(needs.has(key), `${b.key} ${part}: names ${key}, which is not one of the blueprint's needs`);
    }
    // The worker reads its grounding from these fences, so together they list exactly the needs.
    const fenced = [...text.matchAll(/^\[\[([A-Z ]+ SUBTYPES)\]\]\n([\s\S]*?)\n\[\[\/\1\]\]$/gm)].flatMap(([, , body]) => body.split("\n"));
    if (fenced.length) check(fenced.length === needs.size && fenced.every((k) => needs.has(k)),
      `${b.key} ${part}: its subtype fences list ${fenced.length} subtypes, not exactly its ${needs.size} needs`);
  }
  for (const name of fills) check(used.has(name), `${b.key}: templates.fills lists ${name}, which no template uses`);
}

for (const b of Object.values(blueprints)) {
  check(!b.spec.profile.runtime?.includes("service") || b.reference_repo, `${b.key}: a service blueprint names the repo its service ships in`);
}

const required = (b) => [...new Set([
  ...b.spec.needs.filter((n) => n.level === "required").map((n) => n.subtype),
  ...(AUDIENCE_NEEDS[b.spec.profile.audience] || []),
])];

// Customer service: the audience adds hand-off rules and disclosure, so nine required needs.
const cs = blueprints["customer-service"];
const csRequired = required(cs);
check(csRequired.length === 9 && csRequired.includes("Process/hand-off-rules") && csRequired.includes("Agent/disclosure"),
  `customer-service has nine required needs, hand-off rules and disclosure among them (got ${csRequired})`);

// Content is public, so the audience adds regulated claims to its three. News can come from
// launches or from the changelog the product manual agent keeps, so neither blocks it.
const contentRequired = required(blueprints.content);
check(contentRequired.length === 4 && contentRequired.includes("Risk/regulated-claims"),
  `content has four required needs, regulated claims among them (got ${contentRequired})`);
for (const k of ["Event/launches", "Product/changelog", "Product/manual"]) {
  check(blueprints.content.spec.needs.find((n) => n.subtype === k)?.level === "recommended", `content reads ${k}, and an org without one is not blocked`);
}

// Billing is external, so the audience adds hand-off rules and disclosure to its five.
const billingRequired = required(blueprints.billing);
check(billingRequired.length === 7 && billingRequired.includes("Process/hand-off-rules") && billingRequired.includes("Commercial/payment-terms"),
  `billing has seven required needs, hand-off rules and payment terms among them (got ${billingRequired})`);

// Outreach is external, so the audience adds hand-off rules and disclosure to its six.
const outreachRequired = required(blueprints.outreach);
check(outreachRequired.length === 8 && outreachRequired.includes("Agent/disclosure") && outreachRequired.includes("Customer/target-customer"),
  `outreach has eight required needs, disclosure and target customer among them (got ${outreachRequired})`);

// The weekly digest is internal, so the audience adds nothing to its two.
const digestRequired = required(blueprints["weekly-digest"]);
check(digestRequired.length === 2 && digestRequired.includes("Strategy/goals") && digestRequired.includes("Person/team"),
  `weekly-digest has two required needs, goals and team (got ${digestRequired})`);

// Website chat is external, so the audience adds hand-off rules and disclosure to its six.
const chatRequired = required(blueprints["website-chat"]);
check(chatRequired.length === 8 && chatRequired.includes("Agent/disclosure") && chatRequired.includes("Commercial/pricing"),
  `website-chat has eight required needs, disclosure and pricing among them (got ${chatRequired})`);

// Meetings writes no words of its own, so it has a Config template and no Playbook, and the
// audience adds hand-off rules and disclosure to its three.
const facts = (b) => b.spec.adapters.flatMap((a) => a.operations).filter((o) => o.class === "facts");
const research = blueprints.research;
const researchRequired = required(research);
check(researchRequired.length === 2 && researchRequired.includes("Organization/overview") && researchRequired.includes("Customer/target-customer"),
  `research has two required needs, overview and target customer (got ${researchRequired})`);
check(facts(research).length === 1, "research has one facts operation, which follows the key's approval setting");
for (const k of ["Strategy/market", "Strategy/competitors"]) {
  check(research.spec.needs.find((n) => n.subtype === k)?.level === "recommended", `research reads ${k} before refreshing it, and an org without one is not blocked`);
}
const upkeep = blueprints["fact-upkeep"];
check(facts(upkeep).length === 0, "fact-upkeep never writes a fact");
check(upkeep.spec.adapters.flatMap((a) => a.operations).some((o) => o.op === "comment on a block" && o.class === "record"), "fact-upkeep hands a finding on as a block comment");
check(upkeep.spec.needs.filter((n) => n.level === "required").length === 1, "fact-upkeep has one required need");

const manual = blueprints["product-manual"];
check(required(manual).join() === "Product/manual", "product-manual needs a manual to keep, and nothing else blocks it");
check(facts(manual).length === 1, "product-manual has one facts operation, which follows the key's approval setting");
check(manual.spec.adapters.find((a) => a.id === "product-code").operations.every((o) => o.class === "read"), "product-manual only reads the product's code");

const website = blueprints.website;
const websiteRequired = required(website);
check(websiteRequired.length === 9 && websiteRequired.includes("Risk/regulated-claims"),
  `website has the eight required needs the site build reads, plus regulated claims from its public audience (got ${websiteRequired})`);
const websiteOps = website.spec.adapters.flatMap((a) => a.operations);
check(facts(website).length === 0 && !websiteOps.some((o) => o.class === "message"), "website never writes a fact or messages anyone; a chat on the site is the website-chat blueprint");
check(websiteOps.filter((o) => o.class === "publish" && o.autonomy === "within-rules").map((o) => o.op).join() === "rebuild from approved facts",
  "website publishes on its own only a rebuild from facts already approved");
check(website.spec.network.writes.contacts === "always" && websiteOps.some((o) => o.op === "create task"), "website writes each inquiry as a task with its contact");
const chatPlaybook = readFileSync(new URL("../blueprints/website-chat.playbook.md", import.meta.url), "utf8");
check(/^`SOURCES: \["heading one","heading two"\]`$/m.test(chatPlaybook), "website-chat's Playbook gives the sources line in the format the chat service parses");

const meetings = blueprints.meetings;
const meetingsRequired = required(meetings);
check(meetingsRequired.length === 5 && meetingsRequired.includes("Process/booking") && meetingsRequired.includes("Process/hand-off-rules"),
  `meetings has five required needs, booking and hand-off rules among them (got ${meetingsRequired})`);
check(meetings.templates.config && !meetings.templates.playbook, "meetings has a Config template and no Playbook");

// Results reporting: the public audience adds tone and regulated claims to its six required needs.
const rr = blueprints["results-reporting"];
const rrRequired = required(rr);
check(rrRequired.length === 8 && rrRequired.includes("Policy/tone") && rrRequired.includes("Risk/regulated-claims"),
  `results-reporting has eight required needs, tone and regulated claims among them (got ${rrRequired})`);

// A custom agent has no blueprint JSON, so custom-agent.md §6 is its list of fills.
const customDoc = readFileSync(new URL("../blueprints/custom-agent.md", import.meta.url), "utf8");
const fillTable = customDoc.match(/^\| Placeholder \|.*\n\|---.*\n((?:\|.*\n)+)/m)[1];
const customFills = new Set([...fillTable.matchAll(/^\| `([a-z_]+)`(?:, `([a-z_]+)`)? \|/gm)].flatMap(([, a, b]) => (b ? [a, b] : [a])));
const customUsed = new Set(["config", "playbook"].flatMap((part) =>
  [...readFileSync(new URL(`../blueprints/custom-agent.${part}.md`, import.meta.url), "utf8").matchAll(/\{\{(\w+)\}\}/g)].map(([, n]) => n)));
check(customUsed.size > 0 && [...customUsed].every((n) => customFills.has(n)) && [...customFills].every((n) => customUsed.has(n)),
  `the custom agent templates use exactly the placeholders custom-agent.md lists (used ${[...customUsed]}, listed ${[...customFills]})`);
const example = JSON.parse(customDoc.match(/## 9\.[\s\S]*?```json\n([\s\S]*?)\n```/)[1]);
const customConfig = readFileSync(new URL("../blueprints/custom-agent.config.md", import.meta.url), "utf8").replace("{{spec}}", JSON.stringify(example, null, 2));
check(JSON.stringify(parseSpec(customConfig)) === JSON.stringify(example), "the worker reads the worked example's spec back out of a filled custom Config");

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log(`ok: ${Object.keys(blueprints).length} blueprints and their templates name only their own subtypes, the validator takes every spec, and every blueprint has its required needs`);
