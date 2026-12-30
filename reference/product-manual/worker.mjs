// One cycle of the product manual agent: read what shipped, have the model compare it with the
// manual, then write each page's edits as one new fact version, log what customers would
// notice, and say where every change went.

import { readFileSync } from "node:fs";
import { validate } from "../../blueprints/validate.mjs";
import { PARK_TAG, blockFact, comment, createTask, getAll, memberId, noan, openTaskByExternalId, setAssignees, setStatus, setTags, tagId } from "../noan.mjs";
import { selfCheck } from "../selfcheck.mjs";
import { kebab, parseSpec } from "../spec.mjs";
import { failVisibly } from "../worker.mjs";
import { openModel } from "./ask.mjs";
import { addLines, entries, firstChangelog } from "./changelog-fact.mjs";
import { applyEdits } from "./edit-page.mjs";
import { review } from "./review.mjs";
import { finishRun, lastRun, noteOnce, openRun, runRef, savePlan, savedPlan } from "./runs.mjs";
import { inTurn, openRepo } from "./shipped.mjs";

const VOCABULARY = JSON.parse(readFileSync(new URL("../../subtype-guides/subtypes.json", import.meta.url), "utf8"));
const DAY = 86400000;
const EARLY = DAY / 2;
const PAGE_LONG = 9000;
const CHANGELOG_LONG = 60;
const TRIES_MAX = 3;

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const link = (a) => `[${a.id}](${a.url}) ${a.title}`;
const section = (title, rows) => (rows.length ? `## ${title}\n${rows.map((r) => `- ${r}`).join("\n")}` : "");

// The version to edit: the newest one waiting for approval, so its changes aren't lost, or
// the live one.
async function newestVersion(factId) {
  const { items } = await noan("GET", `/facts/${factId}/versions?include_drafts=true&per_page=20`);
  return items.find((v) => v.status === "pending" && !v.outdated) ?? items.find((v) => v.approvedAt) ?? null;
}

async function writeVersion({ blockId, content, carried = [], accounts, text }) {
  const urls = [...new Set(accounts.map((a) => a.url))];
  const sources = [...carried, ...urls.filter((url) => !carried.some((s) => s.url === url)).map((url) => ({ url }))].slice(-20);
  const res = await noan("POST", "/facts", { blockId, content, sources, rationale: { text: text.slice(0, 2000), sources: urls.slice(0, 20).map((url) => ({ type: "reference", url })) } });
  return res.fact ?? res;
}

export async function runCycle({ env = process.env, now = Date.now(), log = console.log } = {}) {
  const me = await noan("GET", "/me").catch(() => null);
  if (!me?.identity || me.identity.isEnabled === false) {
    log(me?.identity ? "Switched off in NOAN, so nothing runs" : "GET /me failed, so nothing runs");
    return { status: "switched-off" };
  }
  const agentId = me.identity.id;
  const dryRun = env.DRY_RUN === "1";
  const today = new Date(now).toISOString().slice(0, 10);
  const config = await blockFact(env.CONFIG_BLOCK_ID);
  if (!config) throw new Error("The Config block has no fact");
  const spec = parseSpec(config.content);
  const tag = env.AGENT_TAG || kebab(spec.name);
  const ownerEmail = spec.handoff?.fallback || spec.owner;

  const cycle = async (check) => {
    check("spec");
    const verdict = validate(spec, { vocabulary: VOCABULARY });
    if (!verdict.ok) throw new Error(verdict.refuse.map((r) => `${r.message} (${JSON.stringify(r.detail)})`).join("\n"));
    check("playbook");
    const playbook = await blockFact(env.PLAYBOOK_BLOCK_ID);
    if (!playbook) throw new Error("The Playbook block has no fact");

    check("self-check");
    const { allFacts, blocking } = await selfCheck({ agentId });
    if (blocking.length) throw new Error(`Not ready: ${blocking.map((n) => `${n.subtype} is ${n.state}`).join(", ")}.`);
    const manual = allFacts.filter((f) => f.subtype === "Product/manual");
    if (!manual.length) throw new Error("I read no Product/manual fact, so either there is no manual yet or my key can't read its stack.");

    check("tasks");
    const mine = (await getAll("/tasks?completed=false")).filter((t) => t.tags?.some((x) => x.name === tag));
    const isRun = (t) => t.externalId?.startsWith(runRef(tag));
    const assigned = (t) => t.assignees?.some((a) => a.id === agentId);
    const open = dryRun ? null : mine.find(isRun);
    if (open && !assigned(open)) {
      log("The last run waits on a person");
      return { status: "waiting" };
    }
    const requests = mine.filter((t) => !isRun(t) && assigned(t) && !t.tags.some((x) => x.name === PARK_TAG));
    const last = await lastRun(tag, agentId);
    const every = (spec.custom?.every_days ?? 7) * DAY;
    if (!open && !requests.length && !dryRun && last && now - last.opened < every - EARLY) {
      log("Not due yet");
      return { status: "not-due" };
    }

    let taskId = open?.id;
    if (open?.tags.some((x) => x.name === PARK_TAG)) {
      await setTags(open.id, open.tags.filter((x) => x.name !== PARK_TAG).map((x) => x.id));
      await setStatus(open.id, "in-progress");
    }
    if (!dryRun) taskId ??= await openRun({ tag, agentId, today });

    let plan = open && savedPlan(open, agentId);
    if (plan) log("Going on with the plan from the run that stopped");
    else {
      plan = await makePlan({ check, last, manual, allFacts, playbook });
      if (!dryRun) await savePlan(taskId, plan);
    }
    if (dryRun) {
      const done = await carryOut(plan, { dryRun });
      log(done.note);
      return { status: "dry-run", plan, ...done };
    }

    check("write");
    const done = await carryOut(plan, { taskId });
    if (done.stopped) return { status: "stopped", page: done.stopped };
    for (const t of requests) {
      await comment(t.id, `${done.summary} All a task can do is start me early. For a change you want made to the manual yourself, edit the page in NOAN.`);
      await noan("PATCH", `/tasks/${t.id}`, { completed: true, status: "done" });
    }
    return { status: "ran", ...done };
  };

  async function makePlan({ check, last, manual, allFacts, playbook }) {
    check("repo");
    const repo = openRepo({ product: spec.custom?.product, token: env.PRODUCT_GITHUB_TOKEN, api: env.GITHUB_API_URL });
    const { to, steps } = await repo.range(last?.to ?? null, now);
    const fresh = await repo.changesIn(steps);
    const carried = (last?.carry ?? []).filter((c) => !fresh.some((f) => f.id === c.id)).map((c) => ({ ...c, ...(c.heldFor ? { shipped: today } : {}) }));
    const changes = await inTurn([...fresh, ...carried], 6, repo.withCode);
    log(`${plural(fresh.length, "change")} shipped, ${carried.length} carried over`);

    check("manual");
    const pages = await inTurn(manual, 6, async (f) => {
      const version = await newestVersion(f.id) ?? f;
      return { blockId: f.blockId, content: version.content, title: version.content.match(/^#\s+(.+)$/m)?.[1] ?? f.blockSlug };
    });
    const keys = pages.map((p) => kebab(p.title));
    const keyed = pages.map((p, i) => ({ ...p, key: keys.indexOf(keys[i]) === i ? keys[i] : `${keys[i]}-${i}` }));

    const logs = allFacts.filter((f) => f.subtype === "Product/changelog");
    const blocks = logs.length ? logs.map((f) => f.blockId) : (await getAll("/blocks")).filter((b) => b.subtype === "Product/changelog").map((b) => b.id);
    // A first changelog that still waits for approval isn't in the facts, so its id comes from the last run.
    const logId = logs[0]?.id ?? last?.changelogFact;
    const logNow = blocks.length === 1 && logId ? await newestVersion(logId).catch((err) => { if (err.status === 404) return null; throw err; }) : null;
    const proposed = (await getAll("/tasks?completed=false")).filter((t) => t.externalId?.startsWith(`${tag}:page:`)).map((t) => t.title);

    check("review");
    const model = openModel(env);
    const wanted = new Set(spec.needs.map((n) => n.subtype).filter((k) => k !== "Product/manual" && k !== "Product/changelog"));
    const background = allFacts.filter((f) => wanted.has(f.subtype)).map((f) => `## ${f.subtype}\n\n${f.content}`);
    const system = `${config.content.replace(/^## Spec\s*\n+```json\n[\s\S]*?\n```\s*/m, "")}\n\n# Playbook\n\n${playbook.content}${background.length ? `\n\n# Facts about the company\n\n${background.join("\n\n")}` : ""}`;
    const r = changes.length
      ? await review({ ask: model.ask, system, changes, pages: keyed, changelog: logNow?.content ?? "", proposed, today, log })
      : { pages: [], lines: [], newPages: [], morePages: [], accounts: [] };
    log(`Model use: ${model.used.input} tokens in, ${model.used.output} out`);

    const tries = (id) => (last?.carry ?? []).find((c) => c.id === id)?.tries ?? 0;
    const carry = r.accounts.flatMap((a) => {
      if (a.outcome !== "held" && a.outcome !== "again") return [];
      if (a.outcome === "again" && tries(a.id) + 1 >= TRIES_MAX) return [];
      const c = changes.find((x) => x.id === a.id);
      const { id, number, commit, url, title, body, shipped } = c;
      return [{ id, number, commit, url, title, body: body.slice(0, 300), shipped, logged: a.logged ?? false, ...(a.outcome === "held" ? { heldFor: a.reason } : { tries: tries(a.id) + 1 }) }];
    });
    return { ...r, opened: today, to, carry, changelogBlock: blocks.length === 1 ? blocks[0] : null, changelogBlocks: blocks.length, changelogFact: logId ?? null, tokens: model.used };
  }

  async function carryOut(plan, { taskId, dryRun = false }) {
    const mustWait = spec.custom?.approval !== "off";
    const byId = Object.fromEntries(plan.accounts.map((a) => [a.id, a]));
    const wrote = [];
    const toOwner = [];
    const lost = [];
    const ownerId = dryRun ? null : await memberId(ownerEmail);
    const ownerTask = async (ref, title, details) => {
      toOwner.push(title);
      const externalId = `${tag}:${ref}`;
      if (!dryRun && !(await openTaskByExternalId(externalId))) await createTask({ title, details, assignee: ownerId, externalId, forPerson: true });
    };

    // Writes one version. When approval is meant to be on and the version goes live, the run
    // stops there and waits for the owner.
    async function write(what, input) {
      if (dryRun) {
        wrote.push({ what, waiting: mustWait });
        return true;
      }
      const fact = await writeVersion(input);
      wrote.push({ what, waiting: fact.pendingApproval === true, factId: fact.id });
      if (fact.pendingApproval === true || !mustWait) return true;
      const t = (await getAll("/tasks?completed=false")).find((x) => x.id === taskId);
      await setTags(taskId, [...(t?.tags ?? []).map((x) => x.id), await tagId(PARK_TAG)]);
      await setAssignees(taskId, [ownerId]);
      await setStatus(taskId, null);
      await comment(taskId, `I stopped. My change to "${what}" went live instead of waiting for approval, so please check that page; its version history has the one before. Then turn on fact change approval for my key and assign this task back to me, and I'll go on with the rest.`);
      return false;
    }

    for (const page of plan.pages) {
      const live = await blockFact(page.blockId);
      const base = live && await newestVersion(live.id);
      if (!base) {
        lost.push(`${page.title}: the page is gone, so its edits weren't made`);
        continue;
      }
      const { content, applied, failed } = applyEdits(base.content, page.edits);
      for (const f of failed) lost.push(`${page.title}: ${f.problem}, so I didn't make this edit: ${f.edit.text.trim() || `remove "${f.edit.find}"`}`);
      if (content.length > PAGE_LONG) await ownerTask(`split:${page.blockId}`, `Split the manual page "${page.title}"`, `It is ${content.length} characters. A page over ${PAGE_LONG} is hard to use, and NOAN takes none over 20,000. Move whole sections to a new block with the subtype Product/manual.`);
      if (!applied.length) continue;
      const accounts = [...new Set(applied.flatMap((e) => e.sources))].map((id) => byId[id]);
      if (!(await write(page.title, { blockId: page.blockId, content, carried: base.sources, accounts, text: applied.map((e) => e.reason).join(" ") }))) return { stopped: page.title };
    }

    let changelogFact = plan.changelogFact;
    const logRows = plan.lines.map((l) => `${l.date}: ${l.text}`);
    let notLogged = "";
    if (plan.lines.length && !plan.changelogBlock) {
      notLogged = plan.changelogBlocks
        ? `${plan.changelogBlocks} blocks hold a changelog, so I didn't pick one.`
        : "No block is set up for the changelog. Make one with the subtype Product/changelog, and I'll log changes there.";
    } else if (plan.lines.length) {
      const live = await blockFact(plan.changelogBlock);
      const id = live?.id ?? changelogFact;
      const base = id ? await newestVersion(id).catch((err) => { if (err.status === 404) return null; throw err; }) : null;
      const before = base?.content ?? firstChangelog(me.project?.name ?? "Product", today);
      const content = addLines(before, plan.lines, today);
      if (content === null) notLogged = "The changelog has no ## Changes heading, so I didn't know where to put these.";
      else if (content !== before) {
        const accounts = [...new Set(plan.lines.flatMap((l) => l.sources))].map((x) => byId[x]);
        if (!(await write("Changelog", { blockId: plan.changelogBlock, content, carried: base?.sources, accounts, text: `Logs what shipped up to ${plan.opened}.` }))) return { stopped: "Changelog" };
        changelogFact = wrote.at(-1).factId ?? changelogFact;
        if (entries(content).length > CHANGELOG_LONG) await ownerTask("changelog-long", "Move the oldest changelog entries out", `The changelog has ${entries(content).length} entries. Past ${CHANGELOG_LONG}, move the oldest to a fact for the year they happened.`);
      }
    }

    for (const p of plan.newPages) {
      const title = `Draft of a new manual page: ${p.title}`;
      if (p.content && !dryRun) await noteOnce({ title, content: p.content, externalId: `${tag}:page:${kebab(p.title)}` });
      await ownerTask(`page:${kebab(p.title)}`, `Add a manual page: ${p.title}`, `${p.why}\n\n${p.content ? `My draft is in the note "${title}".` : `I have no draft you can use: ${p.problem}.`} Check it, then save it in a new block with the subtype Product/manual. I keep it true from then on.`);
    }

    const of = (outcome) => plan.accounts.filter((a) => a.outcome === outcome);
    const again = (a) => (plan.carry.some((c) => c.id === a.id) ? "I'll try again next time." : `I've tried ${TRIES_MAX} times, so please check this one yourself.`);
    const waiting = wrote.filter((w) => w.waiting);
    const summary = plan.accounts.length
      ? `I read ${plural(plan.accounts.length, "change")} up to ${plan.opened} and wrote ${plural(wrote.length, "fact")}${waiting.length ? `, ${waiting.length === wrote.length ? "all" : waiting.length} waiting for approval` : ""}.`
      : `Nothing shipped up to ${plan.opened}.`;
    const note = [
      summary,
      section(mustWait ? "Waiting for your approval" : "Written", wrote.map((w) => w.what)),
      section(notLogged ? "For the changelog, not saved" : "Changelog lines", [...(notLogged ? [notLogged] : []), ...logRows]),
      section("Tasks for you", toOwner),
      section("Check these yourself", [
        ...lost,
        ...of("security").map((a) => `${link(a)}: ${a.reason}`),
        ...of("again").map((a) => `${link(a)}: ${a.reason} ${again(a)}`),
        ...plan.accounts.filter((a) => a.unread && a.outcome !== "security").map((a) => `${link(a)}: I could read only part of its code.`),
        ...plan.morePages.map((t) => `No page covers "${t}". I draft three new pages at most in one run.`),
      ]),
      section("Held, because customers can't use it yet", of("held").map((a) => `${link(a)}: ${a.reason}`)),
      section("In the manual or the changelog", of("used").map((a) => `${link(a)}: ${[...a.pages, ...(a.logged ? ["Changelog"] : [])].join(", ")}`)),
      section("Noticed, but no edit needed", of("no edit").map((a) => `${link(a)}: ${a.reason}`)),
      section("Skipped", of("skipped").map((a) => `${link(a)}: ${a.reason}`)),
    ].filter(Boolean).join("\n\n");
    if (dryRun) return { summary, note, wrote };

    if (plan.accounts.length) await noteOnce({ title: `Product manual: what shipped up to ${plan.opened}`, content: note, externalId: `${tag}:run:${taskId}` });
    await finishRun(taskId, `${summary}${plan.accounts.length ? " Where each change went is in my note." : ""}`, { to: plan.to, carry: plan.carry, changelogFact });
    log(summary);
    return { summary, note, wrote };
  }

  if (!dryRun) return failVisibly({ tag, fallbackEmail: ownerEmail, log }, cycle);
  let current = "start";
  try {
    return await cycle((name) => { current = name; });
  } catch (err) {
    log(`Failed at ${current}: ${err.message}`);
    return { status: "failed", check: current, error: err.message };
  }
}
