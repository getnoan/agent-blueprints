# The service kit

What every always-on service built from a blueprint shares: a website chat, a voice widget, booking pages. A scheduled agent uses `reference/worker.mjs` instead.

## What it does

- **`createService({ surface })`** reads, every minute: the agent's On switch (`GET /me`, `identity.isEnabled`), its Config and Playbook by block id (`CONFIG_BLOCK_ID`, `PLAYBOOK_BLOCK_ID`), the spec through the validator, and the self-check. `state().open` is true only when all of these pass and an external agent has a disclosure line for its surface. Call `start()` once at boot; it refreshes on its own after that.
- **Closed means:** start no new session, and end an open one with the hand-off line. The reason is in `state().reason`, for the service's own log and health check.
- **NOAN can't be read:** closed at once. `graceMs` keeps the last good reading through a short outage; leave it at 0 unless the business has chosen otherwise.
- **`disclosure(spec, surface)`**: the line that says this is an AI, from the spec's `disclosure.render`. The service says it first, in code, not left to the model.
- **`handoff({ ... })`**: a task for the routed person, waiting on them (`needs-human`, no status), with what happened, what the visitor was told and when to respond by. A routing entry that isn't an email goes to the fallback person, since a live visitor can't wait for another agent's schedule.
- **`createBudgetLock({ budgetUsd, spentToday })`**: refuses a session when today's spend has reached the budget, when there is no meter (unless `allowUnmetered` says the operator accepts that), and while spend can't be read. `spentToday({ since })` returns today's spend in USD from wherever the service records it.

## Testing

`node agents/test-reference-service.mjs` runs the kit against a local NOAN. A service built on it adds a text entry point that drives one session without a browser or audio, and a test through its own server.
