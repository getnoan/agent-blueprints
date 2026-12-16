// The NOAN workspace as one request may use it. Every tool goes through here, so a stack
// hidden from the person asking is never read, the agent's own blocks are never shown or
// changed, no fact is ever written, and a dry run or a spent write cap writes nothing.

import { getAll, noan } from "../noan.mjs";
import { normTitle } from "./visibility.mjs";

export class Refused extends Error {}

const STACKED = /^\/(facts|blocks|stacks)(\/|\?|$)/;

export function openWorkspace({ hidden, protectedBlockIds = [], dryRun = false, maxWrites = 10 }) {
  const guarded = new Set(protectedBlockIds.filter(Boolean));
  const filtering = hidden.all || hidden.titles.length > 0;
  const hides = (title) => hidden.all || !title ? filtering : hidden.titles.includes(normTitle(title));
  const cache = {};
  const once = (name, load) => (cache[name] ??= load());

  const allStacks = () => once("stacks", () => getAll("/stacks"));
  const allBlocks = () => once("blocks", async () => {
    const titles = Object.fromEntries((await allStacks()).map((s) => [s.id, s.title]));
    return (await getAll("/blocks")).map((b) => ({ id: b.id, slug: b.slug, title: b.title, stackTitle: b.stack?.title ?? titles[b.stack?.id ?? b.stackId] ?? null }));
  });
  const blocks = async () => (await allBlocks()).filter((b) => !guarded.has(b.id) && !hides(b.stackTitle));
  const matches = (b, ref) => b.id === ref || b.slug === ref || normTitle(b.title) === normTitle(ref);

  const ws = {
    dryRun,
    did: [],
    writes: 0,
    stacks: async () => (await allStacks()).filter((s) => !hides(s.title)),
    blocks,
    block: async (ref) => (await blocks()).find((b) => matches(b, ref)) ?? null,
    isProtected: async (ref) => guarded.has(ref) || (await allBlocks()).some((b) => guarded.has(b.id) && matches(b, ref)),
    // A fact with no block the person can see is dropped, whatever else it carries.
    facts: () => once("facts", async () => {
      const visible = await blocks();
      return (await getAll("/facts")).flatMap((f) => {
        const b = visible.find((x) => x.id === f.blockId || (f.blockSlug && x.slug === f.blockSlug));
        return b ? [{ id: f.id, block: b.slug ?? b.id, title: b.title, stack: b.stackTitle, content: String(f.content ?? "") }] : [];
      });
    }),
    get(path) {
      if (STACKED.test(path)) throw new Refused("Stacks, blocks and facts are read through the workspace, never by path");
      return noan("GET", path);
    },
    list(path) {
      if (STACKED.test(path)) throw new Refused("Stacks, blocks and facts are read through the workspace, never by path");
      return getAll(path);
    },
    // `what` is the line the person reads about this write.
    async write(method, path, body, what, { retryServerErrors = true } = {}) {
      if (/^\/facts(\/|\?|$)/.test(path)) throw new Refused("A fact change goes to the owner for approval");
      const call = () => noan(method, path, body, { retryServerErrors });
      if (what) return ws.act(what, call);
      return dryRun ? null : call();
    },
    // Every change goes through here, a tool's own included: counted, skipped on a dry run, and listed.
    async act(what, run) {
      if (ws.writes >= maxWrites) throw new Refused(`I've reached my limit of ${maxWrites} changes for one request`);
      ws.writes++;
      if (dryRun) {
        ws.did.push(`would have ${what}`);
        return null;
      }
      const res = await run();
      ws.did.push(what);
      return res;
    },
  };
  return ws;
}
