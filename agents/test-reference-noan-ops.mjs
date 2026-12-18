// The reference worker's built-in NOAN writes for the Market research and Fact upkeep
// blueprints: write fact, comment on a block and close task, against a fake NOAN.

import { createServer } from "node:http";
import { FACT_MAX, NOAN_OPS, autonomyOf, factSources } from "../reference/act.mjs";

let failures = 0;
const check = (ok, msg) => { if (ok) console.log(`  ok   ${msg}`); else { failures++; console.error(`  FAIL ${msg}`); } };

const db = { facts: [], blocks: [{ id: "b-pos", subtype: "Strategy/positioning" }, { id: "b-other", subtype: "Product/faqs" }, { id: "b-seg-1", subtype: "Customer/segments" }, { id: "b-seg-2", subtype: "Customer/segments" }], posts: [], tasks: [{ id: "t-1", completed: false, status: "backlog" }] };
let rejectSources = false;
const fact = (blockId, blockSlug, subtype, id) => db.facts.push({ id, blockId, blockSlug, subtype, content: "x" });
fact("b-market", "strategy-market", "Strategy/market", "f-market-2");
fact("b-comp-a", "competitors-a", "Strategy/competitors", "f-comp-a");
fact("b-comp-b", "competitors-b", "Strategy/competitors", "f-comp-b");

const server = await new Promise((resolve) => {
  const s = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      const url = new URL(req.url, "http://x");
      const input = body ? JSON.parse(body) : null;
      const send = (status, json) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(json === undefined ? "" : JSON.stringify(json)); };
      const parts = url.pathname.split("/").slice(2);
      if (req.method !== "GET") db.posts.push({ method: req.method, path: url.pathname, input });
      if (req.method === "GET" && parts[0] === "facts") {
        const block = url.searchParams.get("block_id");
        const items = block ? db.facts.filter((f) => f.blockId === block) : db.facts;
        return send(200, { items, meta: { hasNext: false } });
      }
      if (req.method === "GET" && parts[0] === "blocks") return send(200, { items: db.blocks, meta: { hasNext: false } });
      if (req.method === "POST" && parts[0] === "facts") {
        if (rejectSources && input.sources) return send(400, { code: "InvalidArguments", message: "sources.0.url: Invalid url" });
        return send(201, { fact: { id: "f-new" } });
      }
      if (req.method === "POST" && parts[0] === "blocks" && parts[2] === "comments") return send(201, { comment: { id: "c-1" } });
      if (req.method === "PATCH" && parts[0] === "tasks") {
        const t = db.tasks.find((x) => x.id === parts[1]);
        if (!t) return send(404, { code: "NotFound" });
        Object.assign(t, input);
        return send(200, { task: t });
      }
      send(404, { code: "NotFound" });
    });
  });
  s.listen(0, () => resolve(s));
});
process.env.NOAN_API_URL = `http://127.0.0.1:${server.address().port}`;
process.env.NOAN_API_KEY = "test-key";
const last = () => db.posts.at(-1);
const refused = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };

check(autonomyOf({ class: "facts" }) === "key", "a facts operation acts and leaves approval to the key's setting, so the worker never parks it as a draft");

// write fact
let r = await NOAN_OPS["write fact"]({ subtype: "Strategy/market", content: "The market.", sources: ["https://a.example/report", "https://a.example/report", "https://b.example/?token=s3cret", "ftp://c.example/x", { url: "https://d.example/" }] });
check(r === "wrote a fact on block b-market" && last().input.blockId === "b-market", "write fact finds the one block holding the subtype");
check(JSON.stringify(last().input.sources) === JSON.stringify([{ url: "https://a.example/report" }, { url: "https://d.example/" }]),
  `sources are deduped, http(s) only, and never carry a credential (got ${JSON.stringify(last().input.sources)})`);
let n = db.posts.length;
let e = await refused(() => NOAN_OPS["write fact"]({ subtype: "Strategy/competitors", content: "x" }));
check(e?.includes("2 blocks hold a Strategy/competitors fact") && db.posts.length === n, "two blocks holding the subtype are refused, with nothing written");
e = await refused(() => NOAN_OPS["write fact"]({ subtype: "Strategy/goals", content: "x" }));
check(e?.includes("No block holds or is pinned to Strategy/goals") && db.posts.length === n, "no block holding or pinned to the subtype is refused: it never makes a block");
e = await refused(() => NOAN_OPS["write fact"]({ subtype: "Customer/segments", content: "x" }));
check(e?.includes("2 blocks hold") && db.posts.length === n, "two empty blocks pinned to the subtype are refused too");
r = await NOAN_OPS["write fact"]({ subtype: "Strategy/positioning", content: "The first one." });
check(r === "wrote a fact on block b-pos" && last().input.blockId === "b-pos", "with no fact yet, the first goes on the one block pinned to the subtype");
n = db.posts.length;
r = await NOAN_OPS["write fact"]({ block_id: "b-comp-b", subtype: "Strategy/competitors", content: "Competitors." });
check(r === "wrote a fact on block b-comp-b" && last().input.blockId === "b-comp-b" && !("sources" in last().input), "block_id names the block, and no sources leaves the key out");
e = await refused(() => NOAN_OPS["write fact"]({ block_id: "b-market", content: "y".repeat(FACT_MAX + 1) }));
check(e?.includes("over the 20000 limit") && db.posts.length === n + 1, "a fact over the limit is refused, never cut");
e = await refused(() => NOAN_OPS["write fact"]({ block_id: "b-market", content: "  " }));
check(e?.includes("needs content"), "an empty fact is refused");
rejectSources = true;
r = await NOAN_OPS["write fact"]({ block_id: "b-market", content: "Again.", sources: ["https://a.example/"] });
check(r === "wrote a fact on block b-market" && !("sources" in last().input) && db.posts.at(-2).input.sources, "a source the API refuses is dropped and the fact still written");
rejectSources = false;

// comment on a block
r = await NOAN_OPS["comment on a block"]({ block_id: "b-market", content: "Replace this, with that." });
check(r === "commented on block b-market" && last().path === "/v1/blocks/strategy-market/comments" && last().input.factId === "f-market-2",
  "a comment goes to the block's slug, pinned to the fact version read");
r = await NOAN_OPS["comment on a block"]({ block_id: "b-market", content: "Older.", fact_id: "f-market-1" });
check(last().input.factId === "f-market-1", "fact_id pins the comment to the version the finding was drafted against");
e = await refused(() => NOAN_OPS["comment on a block"]({ block_id: "b-empty", content: "x" }));
check(e?.includes("has no fact to comment on"), "a block with no fact is refused");

// close task
r = await NOAN_OPS["close task"]({ task_id: "t-1" });
check(r === "closed task t-1" && db.tasks[0].completed === true && db.tasks[0].status === "done", "close task sets completed and done together");
e = await refused(() => NOAN_OPS["close task"]({}));
check(e?.includes("needs task_id"), "close task with no id is refused");

check(factSources(["https://user:pw@x.example/"]).length === 0, "a URL with a username and password is never a source");

server.close();
if (failures) { console.error(`\n${failures} failure(s)`); process.exit(1); }
console.log("\nok: the reference worker writes a fact only to the one block holding its subtype and never past the limit, pins block comments to the version read, and closes a task as done");
