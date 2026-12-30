# Product manual agent

A worker that keeps a company's product manual true to the product. It reads the code that shipped, corrects the `Product/manual` facts it made wrong or incomplete, and logs what customers would notice in the `Product/changelog` fact. It shares `../noan.mjs`, the self-check and the visible failures with the reference worker beside it.

| File | What it is |
|---|---|
| `run.mjs` | The entry: `node reference/product-manual/run.mjs` runs one cycle, and exits 1 when a check fails or the run stops |
| `worker.mjs` | `runCycle({ env, now, log })`: the checks, when a run is due, every write to NOAN, and the note |
| `shipped.mjs` | What shipped, from GitHub, and its code. Every failed read throws |
| `review.mjs` | The model's part: sort the changes, check each page, settle a change that pages pass to each other, write the changelog lines, draft new pages. It writes nothing |
| `edit-page.mjs` | Which proposed edits can be made, and the edited page |
| `changelog-fact.mjs` | The changelog fact: dated lines, newest first |
| `runs.mjs` | What one run leaves for the next, on its own NOAN task |
| `ask.mjs` | One question to the model, answered as JSON |
| `workflow.yml` | A GitHub Actions workflow for the agent's own repo |

## One cycle

1. **On/off switch, Config, spec, Playbook, self-check**, as the reference worker checks them. It also fails when it can read no `Product/manual` fact.
2. **Due?** The workflow wakes daily. A run starts seven days after the last one started (`custom.every_days`), or at once when a teammate assigns the agent a task with its tag. A run that stopped goes on at the next cycle.
3. **Read what shipped** since the last run ended. The first run reads the last seven days. A commit counts as the pull request it was first merged in, or as itself when it was pushed without one. Changes to only tests, build or lock files never reach the model.
4. **Review.** The model reads the Config, the Playbook and the facts the spec's other needs name, such as the words the company uses. Each change is sorted as visible, skipped or held, and each visible one is checked against the pages it could affect. An answer that leaves a change out, or an edit that can't be made, is asked for once more. When pages pass a change to each other, one of them has to take it.
5. **Save the plan** on the run's task, so a run that stops while writing never asks the model again or writes a page twice.
6. **Write.** One new version per page, then one for the changelog. Each starts from the version already waiting for approval, when there is one, so its changes aren't lost, and cites the pull requests.
7. **Account.** A note says where every change went. Held changes, and those it got no usable answer on, are carried to the next run. After three tries without one it leaves the change to a person.

## Approval

Each version waits or goes live as the key's fact change approval setting says. Make the key with approval on. When a write goes live anyway, the run stops after that one write, and the run's task goes to the owner with `needs-human`. It goes on once they assign it back. A company that wants its changes live at once turns approval off on the key and sets `custom.approval` to `"off"` in the spec.

## What code enforces

- Text an edit replaces is on the page exactly once, and the rest of the page is unchanged. Edits that together remove more than a quarter of a page are refused.
- No em dash, code file name, pull request number or anything shaped like a key reaches a page or the changelog.
- A security fix is never compared with the manual or described. The changelog says "Made security improvements." and the note asks a person to check it.
- Changelog dates come from GitHub: the merge, the commit, or the release. A held change is dated when it is released.
- A page over 9,000 characters gets a task suggesting a split. One that would pass 20,000 isn't written.
- A part of the product no page covers becomes a task with a drafted page, at most three a run. The agent never makes a block.
- A page's `As of` line is left alone: it says when someone last checked the whole page.

## In the spec

`custom` holds what this worker reads beyond the common fields:

| Field | What |
|---|---|
| `product.repo` | The product's repo, as `owner/name` |
| `product.shipped` | `"merged"`: everything on the branch has shipped. `"release"`: only what is in a published release has |
| `product.branch` | Optional; defaults to the repo's default branch |
| `product.ignore` | Optional; more file patterns to leave out, such as `"docs/**"` |
| `every_days` | Optional; defaults to 7 |
| `approval` | Optional; `"off"` lets versions go live |

## Environment

| Variable | What |
|---|---|
| `NOAN_API_KEY` | The agent's own key: reads the manual, the changelog and its own stack, and writes facts, tasks and notes |
| `NOAN_API_URL`, `GITHUB_API_URL` | Optional |
| `CONFIG_BLOCK_ID`, `PLAYBOOK_BLOCK_ID` | The agent's two blocks, by block id |
| `PRODUCT_GITHUB_TOKEN` | A fine-grained GitHub token for the product's repo alone, with read-only Contents and Pull requests |
| `ANTHROPIC_API_KEY` (or `LLM_API_KEY`), `ANTHROPIC_BASE_URL`, `AGENT_MODEL` | The model. `AGENT_MODEL` defaults to `claude-opus-5-5` |
| `AGENT_TAG` | Optional; defaults to the spec's `name` in kebab case |
| `DRY_RUN` | `1` writes nothing and prints the note to the log. It leaves no record, so each dry run reads the same seven days again and pays for the model again |

The person saves the keys in their own terminal:

```bash
node reference/setup.mjs --repo <owner/name> NOAN_API_KEY ANTHROPIC_API_KEY PRODUCT_GITHUB_TOKEN
```

```bash
node agents/test-product-manual-reference.mjs
```

The test runs `runCycle` against local stand-ins for GitHub, the NOAN API and the model.
