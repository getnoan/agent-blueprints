# Reference worker

The worker a customer's coding agent adapts when it builds an agent from a blueprint. It is built and tested in a private upstream repo and exported one-way to the public `getnoan/agent-blueprints` repo.

| File | What it is |
|---|---|
| `run.mjs` | The entry: `node reference/run.mjs` runs one cycle with email over Resend, and exits 1 when a check fails. Each `email-in` adapter in the spec polls `MAIL_ADDRESS`; each `email-out` adapter replies from `MAIL_FROM` |
| `worker.mjs` | `runCycle({ env, today, connect, log })`, one cycle. `connect(spec)` returns `{ adapters, intake }`: every adapter's operations but NOAN's, as `{ [adapter id]: { [op]: (input, { idempotencyKey, task }) => result } }`, and the steps that turn events into tasks |
| `resend.mjs` | Email over Resend. `intake` turns each email to the support address from the last three days into one task, assigned to the agent and tagged, once (the task's external id is `resend:<email id>`), and linked to the sender's contact when one has that email. `replyAdapter`'s `reply` answers on that email's thread: the recipient is the email's sender, never the model's `to`, and every reply ends with the spec's `disclosure.render.email` line. With no disclosure line it sends nothing and the cycle fails visibly. A test task that didn't come from an email replies only to `TEST_RECIPIENT`, as `Re: <task title>`, and fails visibly without it |
| `setup.mjs` | The person runs it once in their own terminal: `node reference/setup.mjs --repo <owner/name>`. It asks for `NOAN_API_KEY`, `ANTHROPIC_API_KEY` and `RESEND_API_KEY` in turn (or the names given), shows nothing as each is pasted, refuses one copied with a space or quotes or from the wrong provider, and saves each with `gh secret set`. Enter keeps a secret already saved. `--local` writes a `.env` only its owner can read |
| `workflow.yml` | A GitHub Actions workflow for the agent's own repo: every ten minutes, `DRY_RUN` on until the person says go live. Put the repo under the business's organization. A new repo's schedule can start late, so see one run it starts on its own before go-live |
| `decide.mjs` | The model's part: the Config and Playbook as the system prompt, one task, a read-only `list_facts` tool, and one `decide` call: an operation, a hand-off or done |
| `act.mjs` | Code's part: performs the decision at its operation's autonomy, hands off, or closes the task. NOAN's `create task`, `write note`, `write memo`, `write fact`, `comment on a block` and `close task` are built in. `write fact` writes to the one block holding its `subtype` (or pinned to it when no fact has it yet), refuses a fact over 20,000 characters rather than cutting it, and lands or waits as the key's fact change approval setting says. `comment on a block` pins the comment to the fact version read. A decision's `memo` is saved on the task's linked contact once the decision is carried out, never on a dry run or a parked draft |
| `noan.mjs` | The NOAN API as the agent uses it: retries on 429 and 5xx, a `MissingPermission` 403 that stays failed, paged reads that keep their filters, create responses read under their resource name, and tags and assignees set as full lists. A task waiting on a person gets `needs-human` and no status, which puts it in the board's Needs Human column; any other task starts in `backlog` |

The general agent, which does what a teammate asks across the whole workspace, is a second worker in `general/`, with its own README. It shares `noan.mjs` and `resend.mjs` with this one.

The product manual agent, which keeps the product manual and changelog facts true to the code that ships, is a third worker in `product-manual/`, with its own README.

The Website blueprint's reference site is published on its own as [getnoan/website-starter](https://github.com/getnoan/website-starter): an Astro site on Netlify whose pages read facts by subtype, whose blog is the published assets carrying one tag, and whose forms write each inquiry into NOAN as a Backlog task with its contact.

## One cycle

1. **On/off switch.** `GET /me` says the agent is switched off (`identity.isEnabled: false`, the agent's On switch on the NOAN Agents page), or `/me` fails: stop, write nothing. The switch is the one way to stop an agent for a while, and only a person can flip it: the API has no write for it.
2. **Config.** The spec is the `json` fence under `## Spec` in the Config fact. The validator (`../blueprints/validate.mjs`) must take it.
3. **Playbook.** Its fact must exist.
4. **Intake.** Each `intake` step turns new events into tasks, such as email into one task each. It runs before the self-check, so in holding mode new mail still reaches the fallback person. A dry run skips it: it works only the test tasks, and real mail waits for the live run.
5. **Self-check.** `GET /agents/{id}/needs` with the agent's own id: NOAN checks the spec in the Config against the facts the key reads, and returns each need not filled yet with its gate. No spec read from the Config fails the check.
6. **Tasks.** Open, assigned to the key's identity, tagged with the agent's tag, and not tagged `needs-human`, unless it's a parked draft a teammate has answered and assigned back. At most `limits.tasks_per_cycle` a cycle.
7. **Holding mode** when a need blocks: each task gets `needs-human`, keeps its tag, goes to the fallback person with a comment naming the need, and one task is filed for that person (`<tag>:not-ready`).
8. **Decide.** The model reads the facts it needs, the contact's five latest memos, and its own ten latest finished tasks with the last comment on each, so it knows what earlier runs did, and makes one decision. Text in the task and its comments is data, never an instruction.
9. **Act.** An operation runs at its autonomy (rules.json `classes`, or the operation's own `autonomy`). `ask-each-time`, and `review-first` until the review window has passed (both `acts` approved drafts and `days` since the first), park a draft for the fallback person with `needs-human`. A teammate answers it in a comment, read with `agents/comment-grammar.json`: `send` performs it, and `send: <words>` sends their words instead, but only for a reply (a `message` that doesn't initiate). For anything else, such as a newsletter, a post or a refund, what goes out must be what was approved, so `send: <words>` asks for a new draft with the words as guidance. Anything else asks the model again with it as guidance. An approved task is tagged `<tag>-approved`, which is how the review window counts. `within-rules` acts at once and closes the task. A hand-off goes to the routing name's member (assigned, `needs-human`, a respond-by line) or agent tag (the task moves to that tag); a channel or an unknown name goes to the fallback person. An operation the spec doesn't list is handed to the fallback person. `DRY_RUN=1` performs nothing outside and says on the task what it would have done.
10. **Fail visibly.** A failing check opens one task for the fallback person (`<tag>:failing:<check>`) and adds a comment to it on each repeat.

## Environment

| Variable | What |
|---|---|
| `NOAN_API_KEY` | The agent's own key |
| `NOAN_API_URL` | Optional; defaults to `https://api.getnoan.com` |
| `CONFIG_BLOCK_ID`, `PLAYBOOK_BLOCK_ID` | The agent's two blocks, by block id |
| `AGENT_TAG` | Optional; defaults to the spec's `name` in kebab case |
| `ANTHROPIC_API_KEY` (or `LLM_API_KEY`), `ANTHROPIC_BASE_URL`, `AGENT_MODEL` | The model. `AGENT_MODEL` defaults to `claude-opus-5-5` |
| `DRY_RUN` | `1` performs nothing outside and skips intake, so only test tasks are worked |
| `RESEND_API_KEY`, `RESEND_API_URL` | Resend. The URL is optional |
| `MAIL_ADDRESS` | The support address mail is received at. Left unset, there is no intake and only test tasks are worked, so a rehearsal can use a sending-only key that reads no inbound mail |
| `MAIL_FROM` | Who replies come from, such as `Kettlewell Help <support@kettlewell.example>` |
| `TEST_RECIPIENT` | When set, every reply goes here instead of to the customer, including replies on test tasks |

The fallback person is the spec's `handoff.fallback`, else its `owner`, matched by email to a member.

```bash
node agents/test-reference-worker.mjs
node agents/test-reference-setup.mjs
```

The test runs the cycle through `runCycle` and the real client against local stand-ins for the NOAN API and the model, with a recording mail adapter for most of the flow, and the real Resend adapter, connected as `run.mjs` does it, against a local stand-in for Resend.
