# General agent

A worker for the `general` blueprint: it does what a teammate asks across the NOAN workspace, with that person's reach, and answers where they asked. It runs on the business's own NOAN key and shares `../noan.mjs` and `../resend.mjs` with the reference worker beside it.

| File | What it is |
|---|---|
| `run.mjs` | The entry: `node reference/general/run.mjs` runs one cycle with email over Resend and the tools in `tools/`, and exits 1 when a check fails |
| `worker.mjs` | `runCycle({ env, connect, log })`, one timed cycle, and the two ways in. `connect(spec)` returns `{ mail, notForMe }` |
| `core.mjs` | `openAgent({ env })` runs the checks and returns `{ status: "ready", handle, ... }`. `handle({ person, audience, text, session, channel })` does one request and returns `{ status, answer, did }`. It knows nothing about tasks, email or hosting, so a web service can call it for another way in |
| `visibility.mjs` | Reads the Config's `## Who can see what` section into the stacks hidden from each person |
| `workspace.mjs` | The workspace as one request may use it. Every tool reads and writes through it |
| `belt.mjs` | The built-in tools: facts, stacks and blocks, tasks, notes, contacts and memos, assets, tags, team members, and `propose_fact_change` |
| `sender.mjs` | Whether a received email is from a team member: the From address is a member's, and the receiving server's own `Authentication-Results` header says DKIM passed for that domain and DMARC passed |
| `model.mjs` | One call to the model |
| `check.mjs` | The check before go-live: `node reference/general/check.mjs` reads what a cycle reads, writes nothing, and prints what each person will see, whether email can work and which of your own tools are on. It exits 1 when a cycle would stop |
| `workflow.yml` | A GitHub Actions workflow for the agent's own repo: every ten minutes, `DRY_RUN` on until the person says go live |

## Installing it

The build steps are the reference worker's (`../../blueprints/spec/rules.json`, `build_steps`), with this worker's files. The blueprint's spec names them in `custom.worker`, `custom.workflow` and `custom.check`.

1. **The agent's place in NOAN**, each write after the person's yes: its own identity and key, and two blocks, Config and Playbook, filled from `../../blueprints/general.config.md` and `general.playbook.md`. Give the agent an identity of its own, or list every other agent's task tag in the spec's `custom.other_agent_tags`.
2. **Who can see what.** Fill the section with the owner, one line per person whose reach differs from the default.
3. **Keys.** The person runs `node reference/setup.mjs --repo <owner/name>` in their own terminal, which saves `NOAN_API_KEY`, `ANTHROPIC_API_KEY` and `RESEND_API_KEY`. A tool's own key is saved the same way: add its name at the end of the command.
4. **The workflow.** Copy `workflow.yml` to `.github/workflows/` in the agent's repo, and set the variables it reads: the two block ids, and `MAIL_ADDRESS` and `MAIL_FROM` for email. Add each tool's key to its `env`.
5. **Check.** `node reference/general/check.mjs`, and read every line of it with the owner: it is the list of who will see what.
6. **Dry run**, then one run the schedule starts on its own, then go live by setting the `DRY_RUN` variable to `0`.

## Ways in

Each way in proves who is asking, hands the core a request, and delivers the answer.

- **Email.** Mail to `MAIL_ADDRESS` from a verified team member becomes a task for the agent (`resend:<email id>`), and the answer goes to that sender on the same thread and to nobody else. The task is closed with a comment that says it was answered, without the answer, because the whole team reads the board. Mail from anyone else becomes no task and gets no reply: `connect`'s `notForMe(email, reason)` is called with it, which is where another agent, such as customer support, takes it.
- **A task.** Any open task assigned to the agent's identity that carries none of the spec's `custom.other_agent_tags`. The requester is who made the task, when the API says, or else the last team member to comment on it. The answer is a comment, and the task is closed. When the agent needs an answer first, the task goes to the requester with `needs-human`, and comes back once they have replied in a comment and assigned it back.

A way in that runs inside a web service, such as a phone line, calls `openAgent()` and then `handle()` with the person it has verified.

## One cycle

1. **On/off switch, Config, spec, Playbook**, as the reference worker checks them.
2. **Visibility.** The `## Who can see what` section must be there and every line must read. If not, the cycle stops before any request and the owner gets a task (`<tag>:failing:visibility`).
3. **Stack names.** A stack title in that section that the workspace doesn't have is flagged to the owner once (`<tag>:visibility:unknown-stack`). Until it is fixed, a person whose line names it sees no facts at all.
4. **Intake**, then **tasks**, at most `limits.tasks_per_cycle` a cycle.
5. **Each request** is a tool loop with caps from the spec's `custom.session`: `tool_calls` (25), `seconds` (120) and `writes` (10). The last comment on the task lists what the agent changed.
6. **Fail visibly.** A failing check files one task for the owner. A request that throws goes to the owner with `needs-human` and the error.

## Who can see what

```
## Who can see what

> Lines starting with > are notes.

default: hide Board
ana@kettlewell.example: hide Finance, Board
sam@kettlewell.example: everything
board: what everyone can see
fact_changes: owner approves
```

- A team member with no line gets `default`. The owner (the spec's `owner`) always sees everything.
- `board` says what a request made on a task can see, because its answer is a comment the whole team reads. `what everyone can see` (the default) hides every stack hidden from anyone. `what the requester can see` uses the requester's own line, and falls back to the first when NOAN can't name the requester.
- `fact_changes: owner approves` is required and is the only value.
- The model is given the Config without this section and without the spec.
- Stacks hide facts and blocks. Tasks, notes, contacts and assets are not in stacks, so any team member's request can read them.

## A build's own tools

A tool for something outside NOAN, such as an order system or a calendar, is one file in `reference/general/tools/`. The folder is empty to start with. `run.mjs` loads every `.mjs` file in it, and a tool is offered to the model only when every env variable it names in `needs` is set. So a tool that is already in the folder is switched on by setting its key, and off by unsetting it. A host that calls `openAgent()` itself passes the same list as `tools`.

```js
export default {
  name: "lookup_order",
  description: "Look up one order by its number.",
  input_schema: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
  needs: ["ORDERS_API_KEY"],
  run: async ({ id }, { env, person }) => { /* call the service with env.ORDERS_API_KEY */ },
};
```

- `person` is the verified team member asking (`{ name, email }`), or null on a task whose answer the whole team reads.
- A tool that changes anything sets `writes: true`, and may give `what: (input) => "refunded order 77"`, the line the person reads. Its call is then counted against the request's `writes` cap, skipped on a dry run, and listed in the task's last comment. A tool without `writes: true` runs on a dry run too, so it must only read.
- A tool with the name of a built-in tool, or with a part missing, stops the cycle at the `tools` check.
- "Who can see what" covers NOAN's stacks only. What a tool of your own shows to whom is for its `run` to decide from `person`.
- The agent's rules still hold: a tool that emails someone outside the team or publishes goes past what this worker was approved for. Forward each tool's key in the workflow's `env`.

## What it never does

- Write a fact. `propose_fact_change` files a task for the owner with the text and who asked, and the owner makes the change in NOAN.
- Read, show or propose a change to its own Config or Playbook blocks, whoever asks.
- Email anyone but the verified sender of the email it is answering.
- Publish, or tag an asset or a contact. A tag can start another agent's send.
- Act on a dry run. `DRY_RUN=1` skips intake, asks the model, and writes nothing to NOAN or Resend.

## Environment

The reference worker's variables, except `TEST_RECIPIENT`, which this worker doesn't read: a reply goes to the verified sender or to nobody. Plus:

| Variable | What |
|---|---|
| `MAIL_ADDRESS` | The address the team emails the agent at. Left unset, there is no email way in |
| `MAIL_FROM` | Who replies come from. The spec's `disclosure.render.email` line ends every reply |
| `MAIL_RECEIVING_SERVER` | Optional. The name the receiving mail server signs its `Authentication-Results` header with; defaults to `amazonses.com`, which is what Resend's inbound mail carries |

```bash
node agents/test-general-reference.mjs
```

The test runs `runCycle` with `connectResend`, as `run.mjs` does, against local stand-ins for the NOAN API, the model and Resend.
