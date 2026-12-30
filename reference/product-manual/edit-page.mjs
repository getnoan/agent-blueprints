// The model proposes edits to a page; this decides which can be made, and makes them. Text an edit
// replaces must be on the page exactly once, and everything outside the edits stays as it was.

import { FACT_MAX } from "../act.mjs";

const KEEP_AT_LEAST = 0.75;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
const TABLE_ROW = /^\s*\|/;
const KEY_SHAPED = /\b(?:sk-[\w-]{8}|gh[a-z]_\w{8}|github_pat_\w{8}|npak_\w{4}|xox[a-z]-|AKIA[A-Z0-9]{8})/;
const CODE_FILE = /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|swift|php|cs|vue|svelte|sql)$/;

function findOnce(page, quote) {
  const words = quote.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words[0]) return { problem: "it names no text on the page" };
  const hits = [...page.matchAll(new RegExp(words.join("\\s+"), "g"))];
  if (hits.length !== 1) return { problem: hits.length ? `the text it replaces is on the page ${hits.length} times` : "the text it replaces isn't on the page" };
  return { start: hits[0].index, end: hits[0].index + hits[0][0].length };
}

function endOfLine(page, line) {
  const want = line.trim();
  if (!want) return { problem: "it names no line to go after" };
  let at = 0;
  const hits = page.split("\n").flatMap((l) => {
    const end = at + l.length;
    at = end + 1;
    return l.trim() === want ? [{ start: end, end, line: l }] : [];
  });
  if (hits.length !== 1) return { problem: hits.length ? `the line it goes after is on the page ${hits.length} times` : "the line it goes after isn't on the page" };
  return hits[0];
}

// What must not reach the manual or the changelog, whoever asked for it.
export function unfit(text, changes = []) {
  if (/—/.test(text)) return "it uses an em dash";
  if (KEY_SHAPED.test(text)) return "it holds something shaped like a key";
  if (/github\.com\//i.test(text) || changes.some((c) => new RegExp(`(?:^|\\W)${c.id}\\b`).test(text))) return "it names a pull request or commit";
  const file = changes.flatMap((c) => c.files ?? []).map((f) => f.split("/").at(-1)).find((f) => CODE_FILE.test(f) && text.includes(f));
  return file ? `it names the file ${file}` : null;
}

// edits: { kind: "fix" | "add", find, text }. Returns the page with every edit that can be made,
// and says why for each that can't. An edit the page already carries is left out quietly, so
// a run that stopped half way can go again.
export function applyEdits(page, edits) {
  const placed = [];
  const failed = [];
  for (const edit of edits) {
    const text = edit.text.trim();
    if (placed.some((p) => p.edit.kind === edit.kind && p.edit.find === edit.find && p.edit.text === edit.text)) continue;
    const at = edit.kind === "add" ? endOfLine(page, edit.find) : findOnce(page, edit.find);
    if (text && page.includes(text) && (edit.kind === "add" || at.problem || text.includes(edit.find.trim()))) continue;
    if (edit.kind === "add" && !text) failed.push({ edit, problem: "it adds nothing" });
    else if (at.problem) failed.push({ edit, problem: at.problem });
    else if (placed.some((p) => at.start < p.end && p.start < at.end)) failed.push({ edit, problem: "it overlaps another edit" });
    else {
      const sameList = [LIST_ITEM, TABLE_ROW].some((rx) => rx.test(at.line ?? "") && rx.test(edit.text));
      placed.push({ ...at, edit, words: edit.kind === "add" ? `${sameList ? "\n" : "\n\n"}${sameList ? edit.text.trimEnd() : text}` : text });
    }
  }
  const inOrder = [...placed].sort((a, b) => a.start - b.start || a.end - b.end);
  let at = 0;
  const content = inOrder.map((p) => {
    const piece = page.slice(at, p.start) + p.words;
    at = p.end;
    return piece;
  }).join("") + page.slice(at);
  const refuse = (problem) => ({ content: page, applied: [], failed: [...failed, ...placed.map(({ edit }) => ({ edit, problem }))] });
  if (content.length > FACT_MAX) return refuse(`the page would be ${content.length} characters, over the ${FACT_MAX} limit`);
  if (content.length < page.length * KEEP_AT_LEAST) return refuse("together the edits would remove more than a quarter of the page");
  return { content, applied: placed.map((p) => p.edit), failed };
}
