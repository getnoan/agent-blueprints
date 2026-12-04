// The validator refuses only what can't work, each with its rule's message, and flags
// choices past a default without refusing them.

import { readFileSync } from "node:fs";
import { RULES, SCHEMA, validate } from "../blueprints/validate.mjs";

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const vocabulary = read("../subtype-guides/subtypes.json");
const customerService = read("../blueprints/customer-service.json");
let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; console.error(`FAIL ${msg}`); } };

const billing = JSON.parse(readFileSync(new URL("../blueprints/examples/billing-on-stripe.json", import.meta.url), "utf8"));
const withOp = (op) => ({ ...billing, adapters: [{ ...billing.adapters[0], operations: [op] }, ...billing.adapters.slice(1)] });
const withProfile = (p) => ({ ...billing, profile: { ...billing.profile, ...p } });
const { owner, ...noOwner } = billing;
const targets = { members: ["priya@kettlewell.example"], tags: ["kettlewell-help"], channels: ["#support"] };
const csSpec = { ...customerService.spec, name: "Kettlewell Help", owner: "priya@kettlewell.example", blueprint: "customer-service" };

const cases = [
  ["the Billing example spec passes; sending reminders on their own is flagged", billing, {}, { refuse: [], flag: ["past-starting-autonomy"] }],
  ["a conversation trigger on a worker alone is refused", withProfile({ triggers: [{ kind: "conversation", surface: "chat-widget" }], runtime: ["worker"] }), {}, { refuse: ["conversation-runtime"] }],
  ["webhook delivery on a cron host is refused as delivery", { ...billing, adapters: [{ ...billing.adapters[0], delivery: "webhook" }, ...billing.adapters.slice(1)] }, {}, { refuse: ["delivery-host"] }],
  ["a voice service on a cron host misses always-on and long-lived connections", withProfile({ triggers: [{ kind: "conversation", surface: "voice-widget" }], runtime: ["service"] }), {}, { refuse: ["host-needs"] }],
  ["the same voice service on a Render web service passes", { ...withProfile({ triggers: [{ kind: "conversation", surface: "voice-widget" }], runtime: ["service"] }), host: { name: "render-web-service", kind: "web-service" } }, {}, { refuse: [] }],
  ["an unknown host is allowed and flagged", { ...billing, host: { name: "heroku", kind: "background-worker" } }, {}, { refuse: [], flag: ["untested-host", "past-starting-autonomy"] }],
  ["a routing name with no target is refused", { ...billing, handoff: { routing: { "the vet": "ana@kettlewell.example" } } }, { targets }, { refuse: ["routing-target"] }],
  ["routing to a member, a tag and a channel passes", { ...billing, handoff: { routing: { Priya: "priya@kettlewell.example", IT: "kettlewell-help", Support: "#support" } } }, { targets }, { refuse: [] }],
  ["routing without the org's targets is reported unchecked, not passed", { ...billing, handoff: { routing: { "the vet": "ana@kettlewell.example" } } }, {}, { refuse: [], unchecked: ["routing-target"] }],
  ["a need outside the vocabulary is refused", { ...billing, needs: [...billing.needs, { subtype: "Product/widgets", level: "required" }] }, {}, { refuse: ["need-vocabulary"] }],
  ["an identity link to a missing adapter is refused", { ...billing, network: { ...billing.network, identity_links: [{ adapter: "paypal", match: "email" }] } }, {}, { refuse: ["identity-link-adapter"] }],
  ["a platform runtime with no hand-off in the platform is refused", withProfile({ runtime: ["platform"] }), {}, { refuse: ["platform-handoff"] }],
  ["a platform runtime that says how a person takes over passes", { ...withProfile({ runtime: ["platform"] }), handoff: { in_platform: "Intercom assigns the conversation to the Support team" } }, {}, { refuse: [] }],
  ["refunds at within-rules are flagged, never refused", withOp({ op: "create refund", class: "money", autonomy: "within-rules", cap: { per_item: 100, currency: "gbp" } }), {}, { refuse: [], flag: ["past-starting-autonomy"] }],
  ["a refund with no cap is flagged, never refused", withOp({ op: "create refund", class: "money" }), {}, { refuse: [], flag: ["money-without-cap"] }],
  ["allowing deletes is flagged, never refused", withOp({ op: "delete customer", class: "irreversible", autonomy: "within-rules" }), {}, { refuse: [], flag: ["past-starting-autonomy"] }],
  ["unknown services and operations pass", { ...billing, adapters: [{ id: "crm", service: "acme-crm", kind: "graphql", operations: [{ op: "frobnicate the deal", class: "record" }] }], network: { reads: { fields: ["email"] } } }, {}, { refuse: [], flag: [] }],
  ["custom takes anything", { ...billing, custom: { anything: [1, { goes: true }] } }, {}, { refuse: [], flag: ["past-starting-autonomy"] }],
  ["a finished spec needs an owner, and an unknown key is refused", { ...noOwner, limit: billing.limits }, {}, { refuse: ["schema"], detail: "spec: missing owner,spec: unknown key limit" }],
  ["a blueprint's partial spec may leave out the owner", noOwner, { partial: true }, { refuse: [], flag: ["past-starting-autonomy"] }],
  ["an operation class outside the eight is refused", withOp({ op: "create refund", class: "refund" }), {}, { refuse: ["schema"] }],
  ["a customer service spec within its blueprint's limits passes", csSpec, { blueprint: customerService }, { refuse: [], flag: [] }],
  ["raising a blueprint limit and removing another are flagged", { ...csSpec, limits: { ...csSpec.limits, budget_per_day_usd: 50, tasks_per_cycle: undefined } }, { blueprint: customerService }, { refuse: [], flag: ["limit-removed", "limit-removed"] }],
];
const ids = (list) => list.map((x) => x.id).join();
for (const [name, spec, opts, want] of cases) {
  const r = validate(JSON.parse(JSON.stringify(spec)), { vocabulary, ...opts });
  const got = { refuse: ids(r.refuse), flag: ids(r.flag), unchecked: r.unchecked.join() };
  const ok = got.refuse === want.refuse.join() && r.ok === (want.refuse.length === 0)
    && (!want.flag || got.flag === want.flag.join())
    && (!want.unchecked || got.unchecked === want.unchecked.join())
    && (!want.detail || r.refuse[0].detail.join() === want.detail);
  check(ok, `${name}: got ${JSON.stringify(got)}${r.refuse[0]?.detail ? ` (${r.refuse[0].detail})` : ""}`);
  const rules = new Map([...RULES.refuse, ...RULES.flag].map((x) => [x.id, x.message]));
  check([...r.refuse, ...r.flag].every((x) => x.id === "schema" || x.message === rules.get(x.id)), `${name}: every result carries its rule's message`);
}

const external = validate(billing, { vocabulary }).required;
const internal = validate(withProfile({ audience: "internal" }), { vocabulary }).required;
check(external.length === 5 && external.includes("Process/hand-off-rules") && external.includes("Agent/disclosure") && internal.length === 3,
  `an external agent's required needs grow by hand-off rules and disclosure (external ${external}, internal ${internal})`);

check(JSON.stringify(Object.keys(RULES.classes).sort()) === JSON.stringify([...SCHEMA.$defs.operation.properties.class.enum].sort()),
  "rules.json classes and the schema's operation classes are the same eight");
check(JSON.stringify(Object.keys(RULES.autonomy).sort()) === JSON.stringify([...SCHEMA.$defs.operation.properties.autonomy.enum].sort()),
  "rules.json autonomy levels and the schema's are the same");
const assignable = new Set(vocabulary.subtypes.filter((s) => s.status === "vocabulary").map((s) => s.key));
check(JSON.stringify(Object.keys(RULES.required_by_audience).sort()) === JSON.stringify([...SCHEMA.properties.profile.properties.audience.enum].sort())
  && Object.values(RULES.required_by_audience).flat().every((k) => assignable.has(k)),
  "rules.json names a list of needs for every audience, all vocabulary subtypes");
const hostNeeds = new Set(Object.keys(RULES.host_needs));
check(Object.values(RULES.hosts).every((h) => h.meets.every((n) => hostNeeds.has(n))), "every host meets only host needs rules.json defines");

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log(`ok: ${cases.length} specs, each refused only for what can't work and flagged for what goes past a default`);
