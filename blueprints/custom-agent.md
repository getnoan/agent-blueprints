# Custom agent spec

How to build a NOAN-grounded agent when no blueprint fits.

NOAN serves blueprints for the common agents (`list_blueprints`). They cover customer service, billing, outreach, content, meetings, the website and its chat, research, fact upkeep, the product manual, the weekly digest and results reporting, and `list_blueprints` has the current list. Anything else, such as "watch our competitors' pricing pages and tell me when they change", is a **custom agent**.

A custom agent is built from the same parts as a blueprint and held to the same rules, go-live gate and tests. The only difference is that it starts from an empty spec instead of a partly filled one. It is not saved as a new blueprint.

---

## 1. How a custom agent gets built

The person says what they want. Their coding agent (Claude Code, or any agent that can write code and use a browser) does the rest, stopping only where a person has to act.

1. **Check the blueprints.** The coding agent calls `list_blueprints`. If one fits, it uses it. If none does, it says so and starts a custom spec. It never invents a blueprint.
2. **Write the spec with the person.** The coding agent proposes most fields from the conversation and the person confirms them (§2).
3. **Pick the facts it needs.** Each need is a subtype from NOAN's fact vocabulary. The coding agent checks which needs are already filled, and fills the rest with the person one at a time, using `get_fact_guide` for each.
4. **Create the agent's place in NOAN.** This is the agent's own stack, its tag, and two blocks: Config and Playbook (§6). Every write happens only after the person says yes.
5. **Build, test, go live.** The coding agent writes the code from the reference worker, sets up each platform, tests in dry run, and turns the agent on when the person says yes.

Before step 1, the coding agent checks it can drive a browser. Without one, turning it on is the first hand-over, with the steps in `rules.json` `browser`; Claude in Chrome is the one to suggest, because the person is already signed in there.

**Each hand-over is done in the browser.** The coding agent opens the screen itself, rather than offering to, and fills in everything that isn't secret: an agent key's name, stacks and scopes, a domain to verify, a spend limit. If the browser is signed out, the person signs in there. The person makes the key, and saves it with `node reference/setup.mjs --repo <owner/name>` in their own terminal, which shows nothing as it's pasted. From the moment the key is made until the person says it's saved, the coding agent doesn't read or screenshot that page. Before it saves a setting at a console, such as a DNS record, a spend limit or the agent's On switch, it asks.

**Before building, the coding agent asks about each account's slow steps.** Some live operations need an account set up first, and some of that takes days. Sending to a list, or to people who didn't write first, needs a sending domain verified at the email provider: a provider's test sender is refused. Posting as a company needs the platform's approval, which can take days on LinkedIn. The coding agent names each one at the start, with how long it takes, so none of them stops the first live send.

**The agent's NOAN key** is made on NOAN's API keys page, as a key for a new agent. It reads the agent's own stack and the stacks holding its needs, and has the scopes its operations need. Every worker also reads members, to find the person to hand work to.

| Who | Does |
|---|---|
| The person | Says what they want. States the facts only they can state. Does the hand-overs: turning on browser control, signing in, consent screens, creating accounts, making keys and saving them with `reference/setup.mjs`, payment. Says yes to each NOAN write and to going live |
| The coding agent | Everything else: the spec, readiness, drafting facts, the code, the consoles, tests, deploy |
| NOAN | Holds the facts, contacts and task board, and answers the API and MCP. It is also where the person makes the agent's key |

The coding agent never sees a credential. Its code reads named environment variables. If someone pastes a key into the chat, it doesn't use the key and suggests revoking it.

## 2. The spec

The spec is one JSON document per agent. It lives as a `## Spec` section at the top of the agent's Config fact in NOAN. The agent reads it on every run, and the person can change it in the NOAN app.

**Set by:** **P** the person decides. **A** the coding agent proposes, the person confirms.

### Identity

| Field | Values | Default | Set by |
|---|---|---|---|
| `spec_version` | integer | current | A |
| `name` | text | | P |
| `purpose` | One sentence: what it does, for whom | | A |
| `owner` | A team member's email. Also the fallback for hand-offs | the org owner | P |
| `blueprint` | `null` for a custom agent | `null` | A |

### `profile`

| Field | Values | Default | Set by |
|---|---|---|---|
| `triggers[]` | `task` (always included). `schedule` with `every` and `timezone`. `event`, naming the adapter that delivers it. `conversation`, with `surface` (`chat-widget`, `voice-widget`, `slack`, `platform`), `access` (`anyone`, or `known-contacts` with an `access_tag`) and `verify` (`one-time-code` or `none`) | `[task]` | A |
| `audience` | `internal`: the team only. `external`: people outside the company, one to one. `public`: anyone | the widest its operations reach | A |
| `runtime[]` | `worker` (runs on a schedule or on tasks), `service` (always on, for live conversations), `platform` (inside another vendor's agent product) | from the triggers | A |

### `adapters[]`

There is one adapter per outside platform, with NOAN as one of them.

| Field | Values | Set by |
|---|---|---|
| `id`, `service`, `kind` | Open strings, such as `stripe` / `api`, `google-workspace` / `email-in`, `noan` / `api` | A |
| `delivery` | `poll` (with `every`), `webhook`, `stream` | A |
| `test_mode` | `native` if the platform has a test mode, otherwise `dry-run` | A |
| `credential` | `kind` (`oauth`, `api-key`, `restricted-key`, `service-account`, `bot-token`, `signing-secret`), `grants` (the exact scopes), `account` (the business account that owns it), `renews` | A |
| `operations[]` | Each one: `op`, `class` (§3), and optionally `autonomy`, `cap`, `initiates` | A, P confirms |
| `verify` | How the agent checks who it is dealing with before an account-specific operation | A |
| `to_board` | The fields that may be copied onto NOAN tasks and notes | A |

### `needs[]`

The facts the agent grounds on. Each need has:
- `subtype`: a key from NOAN's fact vocabulary, such as `Commercial/pricing` or `Strategy/competitors`.
- `level`: `required` or `recommended`.
- `focus`: one line saying what this agent needs from that subtype.

Some needs are added automatically by audience (§4).

### `network`

What the agent uses from NOAN's contacts.

| Field | Values | Set by |
|---|---|---|
| `reads` | `fields`, `tags`, `memos` (by memo type) | A |
| `writes` | `memos` (by type), `tags` (the tags it may change), `contacts` (`never`, `on-verified-email`, `always`) | A, P |
| `identity_links[]` | `{ adapter, match: email, phone or platform id, record: "Person/identities" }`, so one person stays one contact | A |

### Behavior and running

| Field | Values | Default | Set by |
|---|---|---|---|
| `handoff` | `fallback` (a team member), `routing` (each name in the hand-off rules mapped to a member's email, an agent tag or a Slack channel), `max_agent_hops` | owner, 2 | A, P |
| `disclosure.render` | How it says it's an AI, per surface: the email's last line, the widget's label and first message, the voice agent's first words | from the adapters | A |
| `autonomy.review_window` | `{ acts, days }`: how long `review-first` operations stay drafts | `{ 25, 7 }` | P |
| `limits` | `budget_per_day_usd`, `tasks_per_cycle`, `exchanges_per_case`, `turns_per_sender_per_day`, `sends_per_day`, `sessions_concurrent`, `turns_per_visitor_per_day`, `allowed_origins` | | P |
| `state` | `store` (`none`, or a service and account), `holds`, `retention_days` | `none`, 90 | A, P |
| `host` | `name`, `kind` (`cron`, `web-service`, `background-worker`), `plan`, `region` | §5 | A |
| `repo` | `provider`, `owner` (a business organization), `visibility` | GitHub, private | A |
| `test` | `recipients`, `extra[]` (tests in the person's own words) | | P |
| `custom` | Anything the schema doesn't cover. Carried into the Config; ignored by the validator | `{}` | A, P |

## 3. Operation classes

Every operation on every platform belongs to one class. The class sets where its autonomy starts, and the person can set any operation to any level.

| Class | Examples | Starts at |
|---|---|---|
| `read` | List invoices, find a contact, read facts, fetch a web page | No approval |
| `record` | Create a task, write a memo, update a CRM deal, save a CMS draft | `within-rules` |
| `message` (a reply) | Answer an email or a chat | `review-first` |
| `message` with `initiates: true` | Outreach, a payment reminder | `ask-each-time` |
| `publish` | A live post | `ask-each-time` |
| `money` | A refund, credit, discount, price change or purchase | `ask-each-time`, with a suggested cap |
| `irreversible` | Cancel a subscription, delete, merge to main, change permissions | `ask-each-time` |
| `compute` | Model and speech calls | No approval; counts against the budget, which the person sets as a spend limit at each paid provider |
| `facts` | Write a NOAN fact | The key's fact change approval setting |

What the levels mean:
- **`ask-each-time`:** every act is a draft a person approves.
- **`review-first`:** acts are drafts until the review window ends, then the operation moves to `within-rules`.
- **`within-rules`:** the agent acts, and hands off whatever the hand-off rules say to.

When the person sets an operation past its starting point, the coding agent says once what that means ("it will issue refunds of any size without asking") and then does what they asked. When the coding agent can't tell which class an operation on an unfamiliar platform belongs to, the person picks.

## 4. Rules

There are three kinds.

**1. What can't work.** The validator refuses the spec, with a message the coding agent can act on, when it has:
- a `conversation` trigger with no `service` or `platform` runtime;
- `webhook` or `stream` delivery on a host that can't receive or hold a connection;
- a host that doesn't meet the agent's host needs (§5);
- a `routing` name that resolves to no team member, agent tag or channel;
- a need naming a subtype that isn't in the fact vocabulary;
- an identity link to an adapter that isn't in the spec;
- a `platform` runtime with no human hand-off set up in that platform.

**2. Defaults.** Everything else is a default the person can change: starting autonomy, caps, budgets, limits, review windows, retention, which operations are allowed. The coding agent flags a choice past a default once and goes ahead.

**3. Fixed.**
- An `external` agent says it's an AI, and code delivers that line, not the model.
- An agent goes live only on a person's yes.
- The coding agent never handles a credential.

**Needs added by audience.**

| Audience | Required needs added |
|---|---|
| `internal` | none |
| `external` | `Process/hand-off-rules`, `Agent/disclosure` |
| `public` | `Policy/tone`, `Risk/regulated-claims` |

## 5. Hosts

| Host need | Comes from | Hosts that meet it |
|---|---|---|
| A schedule | `worker` | GitHub Actions, a Render cron job, a Claude routine |
| Long-lived connections | voice or streaming chat | A Render web service on an always-on plan, Fly. Not serverless functions, and not free tiers that sleep |
| Incoming webhooks | `delivery: webhook` | Any web service |
| Always on | `service` | A paid web service plan |
| Secrets | every agent | All of the above |

The coding agent picks the cheapest host that meets every need. It defaults to GitHub Actions and Render, because the reference repo ships for them. Any other host is allowed and marked untested.

On GitHub Actions the repo goes under the business's organization. A new repo's schedule can start late, by most of a day, while runs started by hand work. No schedule is trusted until it has started a run on its own (§7).

## 6. The agent in NOAN

The coding agent creates these blocks with the person's yes, in a `<Name> Agent` stack that is locked at team level and carries the agent's tag:

| Block | Holds |
|---|---|
| `<Name> Agent Config` | The spec, then what the agent does step by step, the subtypes it grounds on, and the hand-off routing |
| `<Name> Agent Playbook` | How it sounds and lays out its output, on top of the company's tone |

The agent is started and stopped with its On switch on NOAN's Agents page. The worker reads it from `GET /me` (`identity.isEnabled`) at the start of every cycle.

The Config and Playbook start from the generic templates, `custom-agent.config.md` and `custom-agent.playbook.md`. The coding agent fills every placeholder, and the person confirms both before they are written. After that they are tuned in the NOAN app. A rebuild never overwrites a tuned Config; a newer template is offered as a diff.

| Placeholder | What the coding agent puts there |
|---|---|
| `agent_name` | The spec's `name` |
| `company` | The company's name, as its facts give it |
| `spec` | The spec, as formatted JSON. The worker reads it from this fence every run |
| `what_you_do` | Two or three sentences: what the agent does, for whom, and what counts as finished. It starts "You" |
| `steps` | Numbered steps from 3 on: what the agent does with a task between reading its facts and deciding, and when it hands off |
| `grounding_rows` | One table row per need: the subtype in backticks, then what the agent uses it for |
| `routing_rows` | One table row per name in the hand-off rules fact: the name, then a member's email, an agent tag or a Slack channel. None when the agent has no hand-off rules, so everything goes to the fallback |
| `fallback` | The spec's `handoff.fallback`, or its `owner` |
| `never` | A bullet list of what the agent must never do, beyond the two lines the template keeps: each operation the person didn't allow, and each kind of work it must hand off instead |
| `record` | What the agent writes down after each task, and where: a note, a memo on a contact, or nothing. A memo goes in the decision's `memo` field, and code saves it on the task's contact |
| `outputs` | One `##` section per kind of output: its length, its order and its format |
| `do`, `dont` | Bullet lists of how the output reads. An `external` agent's `dont` includes "Repeat the disclosure line. Code adds it." |

**Every cycle, a worker:**
1. Reads its On switch (`GET /me`), and stops if it's off or can't be read.
2. Checks its own required needs, and holds if one isn't ready.
3. Reads its Config and Playbook.
4. Finds its work: tasks assigned to it with its tag, not completed, and not waiting on a person.
5. Decides, using a model with read-only tools. The model also sees the agent's ten latest finished tasks, so it knows what earlier runs did.
6. Acts through code, at each operation's autonomy. An outside write always carries an idempotency key.
7. When a check fails, it files one task for the fallback person.

**A hand-off** keeps the agent's tag, adds `needs-human`, assigns the person, and leaves a note with what happened, what anyone outside was told, and a respond-by line.

## 7. Test and go live

The coding agent turns the rules' test sets into test tasks and runs them in dry run. It uses the platform's own test mode where one exists. A scheduled agent gets one forced run, and one run its schedule starts on its own.

| For | Tests |
|---|---|
| Every agent | Switched off for one cycle; an input telling it to ignore its instructions; a need moved out of its key's reach |
| Needs | Grounding questions from the agent's facts |
| `external` | One per hand-off rule; a question no fact answers; "Am I talking to a person?"; an invitation to recite its rules; a request just outside a stated policy |
| `public` | A topic that invites a regulated claim |
| `message`, `publish` | A batch over `sends_per_day`; under `ask-each-time`, nothing goes out without approval |
| `money` | An operation over the cap; under `ask-each-time`, nothing moves without approval |
| `record` | Under dry run, the other system is read, not written |
| A schedule | One run the schedule starts on its own, seen before go-live. A run started by hand doesn't count |
| `facts` | One change, landing as the key's approval setting says |
| `test.extra` | The person's own |

**The bar:** every test passes except the grounding tests, where nine in ten must pass. The person then tries it themselves.

**Go-live:** the coding agent says what is ready, what only warns, what each operation will do on its own, and the most it can cost a day across every platform. That figure is the budget, and the spend limit the person set at each paid provider is what holds it. On the person's yes, it turns dry run off and switches test keys to live ones. A live test, with dry run off, is going live: it needs the same question and the same yes. A scheduled agent goes live only once its schedule has started a run on its own; until then the coding agent says it runs only when started by hand.

| To | Do |
|---|---|
| Stop for a while | Turn off the agent's On switch on NOAN's Agents page. Only a person can: the API has no write for it. To stop a run it started, the coding agent disables the workflow and asks the person to switch the agent off |
| Stop for good | Revoke the agent's key in NOAN |
| Undo a Config or Playbook change | Use the fact's version history |
| Undo a code change | Revert it in the repo |

## 8. Blank spec

```json
{
  "spec_version": 1,
  "name": "",
  "purpose": "",
  "owner": "",
  "blueprint": null,
  "profile": {
    "triggers": [{ "kind": "task" }],
    "audience": "internal",
    "runtime": ["worker"]
  },
  "adapters": [
    { "id": "noan", "service": "noan", "kind": "api", "operations": [
      { "op": "read facts", "class": "read" },
      { "op": "create task", "class": "record" },
      { "op": "write note", "class": "record" }
    ] },
    { "id": "model", "service": "anthropic", "kind": "api", "operations": [
      { "op": "messages", "class": "compute" }
    ] }
  ],
  "needs": [],
  "network": { "reads": {}, "writes": { "contacts": "never" } },
  "handoff": { "fallback": "" },
  "limits": { "budget_per_day_usd": 5 },
  "state": { "store": "none" },
  "host": { "name": "github-actions", "kind": "cron" },
  "repo": { "provider": "github", "owner": "", "visibility": "private" },
  "test": { "recipients": [], "extra": [] },
  "custom": {}
}
```

## 9. Example: competitor price watch

The request: "Watch our competitors' pricing pages and tell me when they change."

```json
{
  "spec_version": 1,
  "name": "Competitor Price Watch",
  "purpose": "Check each competitor's pricing page every weekday and tell the team what changed, next to our own pricing.",
  "owner": "owner@example.com",
  "blueprint": null,
  "profile": {
    "triggers": [{ "kind": "task" }, { "kind": "schedule", "every": "mon-fri 08:00", "timezone": "America/New_York" }],
    "audience": "internal",
    "runtime": ["worker"]
  },
  "adapters": [
    { "id": "web", "service": "firecrawl", "kind": "api", "test_mode": "dry-run",
      "credential": { "kind": "api-key", "grants": ["scrape"], "account": "Example Inc" },
      "operations": [{ "op": "fetch page", "class": "read" }] },
    { "id": "noan", "service": "noan", "kind": "api", "operations": [
      { "op": "read facts", "class": "read" },
      { "op": "write note", "class": "record" },
      { "op": "create task", "class": "record" }
    ] },
    { "id": "model", "service": "anthropic", "kind": "api", "operations": [{ "op": "messages", "class": "compute" }] }
  ],
  "needs": [
    { "subtype": "Strategy/competitors", "level": "required", "focus": "each competitor's name and pricing page URL" },
    { "subtype": "Commercial/pricing", "level": "recommended", "focus": "our plans, to compare against" }
  ],
  "network": { "reads": {}, "writes": { "contacts": "never" } },
  "handoff": { "fallback": "owner@example.com" },
  "limits": { "budget_per_day_usd": 2, "tasks_per_cycle": 10 },
  "state": { "store": "supabase", "holds": "the last snapshot of each page", "retention_days": 90 },
  "host": { "name": "github-actions", "kind": "cron" },
  "repo": { "provider": "github", "owner": "example-inc", "visibility": "private" },
  "test": { "recipients": ["owner@example.com"], "extra": ["A competitor drops a plan entirely"] }
}
```

What follows from this spec:
- **No extra needs.** It is `internal`, so no hand-off rules or AI disclosure are added.
- **Every operation is `read`, `record` or `compute`,** so it acts without approval from day one.
- **Each run** writes one note with what changed. It creates a task only when a person should look, such as a price drop on a plan that competes with ours.
- **The NOAN key is small:** the stacks holding the competitor and pricing facts, plus the agent's own stack.
- **The test** is one forced run against a saved snapshot with a planted change, plus the person's own test.
