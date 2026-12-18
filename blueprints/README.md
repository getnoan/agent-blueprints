# Blueprints

The blueprints NOAN serves through `get_blueprint`, the spec schema and rules, the validator, and `readiness()`, which says whether a company's facts are ready for an agent.

| File | What it is |
|---|---|
| `customer-service.json`, `website.json` | A blueprint each: `key`, `version`, `name`, `summary` (the `list_blueprints` line) and the partly filled `spec`. `templates` names the Config and Playbook templates, and `fills` lists each `{{placeholder}}` in them with what the coding agent puts there |
| `billing.json`, `billing.config.md`, `billing.playbook.md` | Payment reminders and billing questions by email, from the facts and the billing system. Reminders start at `review-first`; a refund is drafted only within the refunds policy and under its cap, and a person approves each one |
| `outreach.json`, `outreach.config.md`, `outreach.playbook.md` | A first email and up to two follow-ups to contacts a teammate tags, each approved by a person, and the replies answered or handed on. It never finds or adds a contact, and any reply or opt-out ends the sequence |
| `weekly-digest.json`, `weekly-digest.config.md`, `weekly-digest.playbook.md` | A weekly email to the team of what moved in NOAN (tasks, fact versions, notes, assets) in two to four themes set against `Strategy/goals`. Internal, so the audience adds no needs, and it only reads and reports |
| `research.json`, `research.config.md`, `research.playbook.md` | Once a month, web research on the market and competitors that refreshes the `Strategy/market` and `Strategy/competitors` facts, and a briefing to the team. It writes only those two facts, through a `facts` operation that follows the key's fact change approval setting. It never rewrites what the company sells, to whom or how it positions itself: a finding that disagrees with those facts goes in the briefing |
| `fact-upkeep.json`, `fact-upkeep.config.md`, `fact-upkeep.playbook.md` | Once a week, an audit of every fact for gaps, contradictions, overlaps and size, plus the `[Fact Candidate]` review queue. It never writes a fact: each fix is a recommendation with an id, posted as a comment on the block and handed to the reviewers in one task |
| `website-chat.json`, `website-chat.config.md`, `website-chat.playbook.md` | A chat widget on the website that answers visitors from the facts, opens a support case for a customer, and hands follow-ups to a person. A service built on `reference/service/kit.mjs`; the reference service is getnoan/verity-chat |
| `meetings.json`, `meetings.config.md` | Booking pages: a guest picks a kind of meeting and a time the host is free, and it books, moves or cancels the meeting on the host's calendar and records it on the guest's contact. No model writes anything, so it has a Config and no Playbook, and no disclosure line. A service built on `reference/service/kit.mjs`; the reference service is getnoan/verity-meetings |
| `content.json`, `content.config.md`, `content.playbook.md` | A newsletter and social posts on the channels the person picks, each published only after a person approves it. `Event/launches` is required, because an issue or post needs real news; with none current, the Config skips the slot |
| `general.json`, `general.config.md`, `general.playbook.md` | A draft. Does what a teammate asks across the workspace, by a task assigned to it or an email from a verified team member, and answers where they asked. Its Config's `## Who can see what` section says which stacks each person can read, and code enforces it under every tool. It never writes a fact, emails anyone outside the team or publishes: a fact change becomes a task for the owner. It runs on `reference/general/`, not on the one-decision worker |
| `results-reporting.json`, `results-reporting.config.md`, `results-reporting.playbook.md` | A blueprint in the same shape, needing thirteen financial reporting subtypes. Its Config template's `[[REPORTING SUBTYPES]]` and `[[RULE SUBTYPES]]` fences are what an agent built from it reads its facts by, and together they list exactly its needs |
| `customer-service.config.md`, `customer-service.playbook.md` | The Customer Service templates. The coding agent fills every placeholder, and the person confirms both before they are written. They name subtypes, never block slugs, so they work wherever a company keeps its facts |
| `custom-agent.md`, `custom-agent.config.md`, `custom-agent.playbook.md` | How the coding agent builds an agent no blueprint fits: the spec fields and who sets them, the rules, hosts, the agent's blocks in NOAN, tests and go-live, a blank spec and a worked example. The two templates are the generic Config and Playbook, and §6 lists what goes in each placeholder |
| `examples/billing-on-stripe.json` | A full spec with no blueprint: billing help on Stripe and email, which the validator's test runs every refusal and flag on |
| `readiness.mjs` | `readiness(blueprint, facts, { vocabulary, guides, trusted, key, today })`. The call does no I/O; the needs each audience adds come from `spec/rules.json` |
| `spec/schema.json` | The agent spec as a JSON Schema: what `get_blueprint` returns as `schema`. A blueprint's `spec` is one with some fields left out. Platform words (`service`, `kind`, `op`, `grants`) are open strings; anything else unknown goes in `custom` |
| `spec/rules.json` | What `get_blueprint` returns as `rules`: the operation classes and their starting autonomy, the needs each audience adds, what the validator refuses, what the coding agent flags once and what is fixed, the defaults, the host needs and hosts, browser control, the build steps, and the test sets and bar. They sit in `spec/` because everything in this folder ending in `.json` is read as a blueprint |
| `validate.mjs` | `validate(spec, { vocabulary, blueprint, targets, partial })` returns `{ ok, refuse, flag, unchecked, required }`. It checks the spec against `spec/schema.json`, then refuses only what `rules.json` says can't work, each with its rule's message, and flags choices past a default without refusing them. `blueprint` is the one the spec started from, to flag a limit it loosens. `targets` (`{ members, tags, channels }`) checks hand-off routing; without it routing comes back in `unchecked`. `partial` skips the top-level required fields, for a blueprint's own spec. `required` is the spec's required needs plus what its audience adds. The call does no I/O |

```bash
node agents/test-blueprints.mjs
node agents/test-blueprint-validate.mjs
```

The test also checks that every placeholder in a template is in `fills` and the other way round, that a template names only the blueprint's own needs, and that the validator takes every blueprint's spec (a draft may name candidates). `test-blueprint-validate.mjs` runs each refusal and flag on `examples/billing-on-stripe.json`, and checks that `spec/rules.json` names the same classes, autonomy levels and audiences as the schema.

## How readiness reads the inputs

- **Needs:** the blueprint's, plus what its audience adds (`required_by_audience` in `spec/rules.json`: `external` adds hand-off rules and disclosure, `public` adds tone and regulated claims), which are always `required`.
- **Which facts count:** approved, with a `pinned`, `override` or `agent` label, or a `classifier` label on a subtype in `trusted`. An `expires` subtype's fact counts only up to its `Valid until` or `Review by` date, and not at all without one. A `mixed` fact never fills a need.
- **Floors:** the vocabulary's `filled`, measured across every fact that counts. Items are counted with the guide's `item` definition (`subtype-guides/fact-items.mjs`, the same parser the guide checker uses). A need's `filled` in a blueprint can only raise the floor.
- **States:** `filled`, `unreadable` (filled, but only with facts outside `key.stacks`), `thin`, `mixed`, `missing`.
- **Gate:** each need gets `pass`, `warn`, `block` or `shown`, from the need's level and state. `ready` is true when nothing blocks.
- **Stacks:** every stack holding a fact that counts for a need: what the agent's key should select.

`trusted` holds the subtypes whose classifier labels NOAN trusts, which NOAN supplies. A fact with any other classifier label counts only once its block is pinned to the subtype or an agent wrote the label.
