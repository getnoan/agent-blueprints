// The blueprint data and its templates name only the blueprint's own subtypes, the
// validator takes every spec, and readiness() gives each need the state and gate its facts
// call for.

import { readFileSync, readdirSync } from "node:fs";
import { AUDIENCE_NEEDS, readiness } from "../blueprints/readiness.mjs";
import { validate } from "../blueprints/validate.mjs";
import { parseSpec } from "../reference/worker.mjs";

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const vocabulary = read("../subtype-guides/subtypes.json");
const { guides } = read("../subtype-guides/write-guides.json");
const today = "2026-11-12";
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
  const empty = readiness(b, [], { vocabulary, guides, today });
  check(!empty.ready && empty.needs.every((n) => n.state === "missing"), `${b.key}: an org with no facts is not ready and every need is missing`);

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

const good = (subtype) => guides[subtype].examples.good;
const fact = (id, subtype, extra = {}) => ({ id, subtype, label: "pinned", approved: true, stack: "Products and Services", content: good(subtype), ...extra });
const state = (r, subtype) => r.needs.find((n) => n.subtype === subtype);
const opts = { vocabulary, guides, today };

// Customer service: the audience adds hand-off rules and disclosure, so nine required needs.
const cs = blueprints["customer-service"];
const csRequired = readiness(cs, [], opts).needs.filter((n) => n.level === "required").map((n) => n.subtype);
check(csRequired.length === 9 && csRequired.includes("Process/hand-off-rules") && csRequired.includes("Agent/disclosure"),
  `customer-service has nine required needs, hand-off rules and disclosure among them (got ${csRequired})`);

// Content is public, so the audience adds regulated claims to its four, launches among them.
const contentRequired = readiness(blueprints.content, [], opts).needs.filter((n) => n.level === "required").map((n) => n.subtype);
check(contentRequired.length === 5 && contentRequired.includes("Risk/regulated-claims") && contentRequired.includes("Event/launches"),
  `content has five required needs, regulated claims and launches among them (got ${contentRequired})`);

// Billing is external, so the audience adds hand-off rules and disclosure to its five.
const billingRequired = readiness(blueprints.billing, [], opts).needs.filter((n) => n.level === "required").map((n) => n.subtype);
check(billingRequired.length === 7 && billingRequired.includes("Process/hand-off-rules") && billingRequired.includes("Commercial/payment-terms"),
  `billing has seven required needs, hand-off rules and payment terms among them (got ${billingRequired})`);

// Outreach is external, so the audience adds hand-off rules and disclosure to its six.
const outreachRequired = readiness(blueprints.outreach, [], opts).needs.filter((n) => n.level === "required").map((n) => n.subtype);
check(outreachRequired.length === 8 && outreachRequired.includes("Agent/disclosure") && outreachRequired.includes("Customer/target-customer"),
  `outreach has eight required needs, disclosure and target customer among them (got ${outreachRequired})`);

// The weekly digest is internal, so the audience adds nothing to its two.
const digestRequired = readiness(blueprints["weekly-digest"], [], opts).needs.filter((n) => n.level === "required").map((n) => n.subtype);
check(digestRequired.length === 2 && digestRequired.includes("Strategy/goals") && digestRequired.includes("Person/team"),
  `weekly-digest has two required needs, goals and team (got ${digestRequired})`);

// Website chat is external, so the audience adds hand-off rules and disclosure to its six.
const chatRequired = readiness(blueprints["website-chat"], [], opts).needs.filter((n) => n.level === "required").map((n) => n.subtype);
check(chatRequired.length === 8 && chatRequired.includes("Agent/disclosure") && chatRequired.includes("Commercial/pricing"),
  `website-chat has eight required needs, disclosure and pricing among them (got ${chatRequired})`);

// Meetings writes no words of its own, so it has a Config template and no Playbook, and the
// audience adds hand-off rules and disclosure to its three.
const facts = (b) => b.spec.adapters.flatMap((a) => a.operations).filter((o) => o.class === "facts");
const research = blueprints.research;
const researchRequired = readiness(research, [], opts).needs.filter((n) => n.level === "required").map((n) => n.subtype);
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

const website = blueprints.website;
const websiteRequired = readiness(website, [], opts).needs.filter((n) => n.level === "required").map((n) => n.subtype);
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
const meetingsRequired = readiness(meetings, [], opts).needs.filter((n) => n.level === "required").map((n) => n.subtype);
check(meetingsRequired.length === 5 && meetingsRequired.includes("Process/booking") && meetingsRequired.includes("Process/hand-off-rules"),
  `meetings has five required needs, booking and hand-off rules among them (got ${meetingsRequired})`);
check(meetings.templates.config && !meetings.templates.playbook, "meetings has a Config template and no Playbook");

const allButHandOff = csRequired.filter((s) => s !== "Process/hand-off-rules").map((s, i) => fact(`f${i}`, s));
let r = readiness(cs, allButHandOff, opts);
check(!r.ready && r.needs.filter((n) => n.gate === "block").map((n) => n.subtype).join() === "Process/hand-off-rules",
  "missing hand-off rules alone blocks a customer-facing blueprint that meets every other floor");
r = readiness(cs, [...allButHandOff, fact("h", "Process/hand-off-rules", { stack: "Agent Rules" })], opts);
check(r.ready && r.needs.filter((n) => n.level === "recommended").every((n) => n.gate === "shown"),
  "with hand-off rules filled it is ready, and missing recommended needs are only shown");
check(r.stacks.join() === "Agent Rules,Products and Services", `stacks lists every stack holding a need's fact (got ${r.stacks})`);

// A test blueprint for the per-state cases, on FAQs (a 5-item floor) and an expiring offer.
const bp = (audience, faqs = {}) => ({
  key: "test", spec: { profile: { audience }, needs: [{ subtype: "Product/faqs", level: "required", ...faqs }, { subtype: "Commercial/offers", level: "required" }] },
});
const questions = good("Product/faqs").split(/\n(?=### )/);
const faqsWith = (n) => [questions[0], ...questions.slice(1, n + 1)].join("\n");
const offer = fact("o", "Commercial/offers");

const cases = [
  ["five FAQs fill the need", bp("internal"), [fact("a", "Product/faqs"), offer], {}, "filled", "pass"],
  ["four FAQs are thin, and thin warns on a need the blueprint set", bp("internal"), [fact("a", "Product/faqs", { content: faqsWith(4) }), offer], {}, "thin", "warn"],
  ["three facts with two, two and one FAQ fill it together", bp("internal"),
    [fact("a", "Product/faqs", { content: faqsWith(2) }), fact("b", "Product/faqs", { content: faqsWith(2) }), fact("c", "Product/faqs", { content: faqsWith(1) }), offer], {}, "filled", "pass"],
  ["a blueprint raising the floor to six makes five FAQs thin", bp("internal", { filled: { min_items: 6 } }), [fact("a", "Product/faqs"), offer], {}, "thin", "warn"],
  ["a classifier label on an untrusted subtype counts as nothing", bp("internal"), [fact("a", "Product/faqs", { label: "classifier" }), offer], {}, "missing", "block"],
  ["a classifier label on a trusted subtype counts", bp("internal"), [fact("a", "Product/faqs", { label: "classifier" }), offer], { trusted: ["Product/faqs"] }, "filled", "pass"],
  ["a fact waiting for approval counts as nothing", bp("internal"), [fact("a", "Product/faqs", { approved: false }), offer], {}, "missing", "block"],
  ["a mixed fact warns for an internal agent", bp("internal"), [fact("a", "Product/faqs", { mixed: true }), offer], {}, "mixed", "warn"],
  ["a mixed fact blocks an external agent", bp("external"), [fact("a", "Product/faqs", { mixed: true }), offer], {}, "mixed", "block"],
  ["a filled fact outside the key's stacks is unreadable", bp("internal"), [fact("a", "Product/faqs", { stack: "Support" }), offer], { key: { stacks: ["Products and Services"] } }, "unreadable", "block"],
  ["the same fact inside the key's stacks is filled", bp("internal"), [fact("a", "Product/faqs", { stack: "Support" }), offer], { key: { stacks: ["Support", "Products and Services"] } }, "filled", "pass"],
];
for (const [name, blueprint, facts, extra, wantState, wantGate] of cases) {
  const need = state(readiness(blueprint, facts, { ...opts, ...extra }), "Product/faqs");
  check(need.state === wantState && need.gate === wantGate, `${name}: want ${wantState}/${wantGate}, got ${need.state}/${need.gate}`);
}

check(state(readiness(bp("internal"), [offer], opts), "Commercial/offers").state === "filled", "an offer before its end date is filled");
check(state(readiness(bp("internal"), [offer], { ...opts, today: "2027-02-01" }), "Commercial/offers").state === "missing", "an offer past its end date reads missing");
const undated = fact("o", "Commercial/offers", { content: good("Commercial/offers").replace(/\nValid until .*/, "") });
check(state(readiness(bp("internal"), [undated], opts), "Commercial/offers").state === "missing", "an expiring offer with no end date reads missing");

// The public audience adds tone and regulated claims; a thin need the audience added blocks.
const pub = { key: "pub", spec: { profile: { audience: "public" }, needs: [{ subtype: "Organization/overview", level: "required" }] } };
const toneThin = fact("t", "Policy/tone", { content: "# Tone\n\nKettlewell sounds calm.\n\n## How it sounds\n- Calm: short sentences.\n" });
r = readiness(pub, [fact("ov", "Organization/overview"), toneThin, fact("rc", "Risk/regulated-claims")], opts);
check(state(r, "Policy/tone")?.state === "thin" && state(r, "Policy/tone").gate === "block" && !r.ready,
  "a thin need the public audience added blocks going live");

// Results reporting: the public audience adds tone and regulated claims to its six required needs,
// and a reporting fact counts only until its review date.
const rr = blueprints["results-reporting"];
const rrRequired = readiness(rr, [], opts).needs.filter((n) => n.level === "required").map((n) => n.subtype);
check(rrRequired.length === 8 && rrRequired.includes("Policy/tone") && rrRequired.includes("Risk/regulated-claims"),
  `results-reporting has eight required needs, tone and regulated claims among them (got ${rrRequired})`);
const period = (review) => `# FY2030 Q2 results\n\nPeriod: FY2030 Q2 (ended 2030-06-30) · Report type: quarterly results · Released: 2030-07-20 · Units: USD millions\n\n- Total revenue: $80.4M, up 5.2% vs last year (last year $76.4M); consensus $79.0M\n- Net income: $9.8M (last year $8.1M)\n- Operating income: $14.2M (last year $12.0M)\n- Diluted EPS: $0.97 (last year $0.81)\n\nReview by ${review}\n`;
const reported = (review) => rrRequired.map((k, i) => ({
  id: `r${i}`, subtype: k, label: "pinned", approved: true, stack: "Financial Results",
  content: guides[k] ? good(k).replace(/^(Valid until|Review by) \d{4}-\d{2}-\d{2}\.?$/m, `Review by ${review}`) : `${period(review)}${"Detail line for the period, as reported. ".repeat(8)}`,
}));
r = readiness(rr, reported("2030-10-20"), { ...opts, today: "2030-08-01" });
check(r.ready, `results-reporting is ready while the period's facts are inside their review date (blocked: ${r.needs.filter((n) => n.gate === "block").map((n) => `${n.subtype} ${n.state}`)})`);
r = readiness(rr, reported("2030-10-20"), { ...opts, today: "2030-10-21" });
check(!r.ready && state(r, "Event/reporting-period").state === "missing" && state(r, "Organization/overview").state === "filled",
  "past the review date the period's facts read missing, and the standing ones stay filled");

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
console.log(`ok: ${Object.keys(blueprints).length} blueprints and their templates name only their own subtypes, the validator takes every spec, and readiness() gives every state its gate`);
