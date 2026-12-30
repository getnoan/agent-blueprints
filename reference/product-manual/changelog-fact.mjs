// The changelog fact: one dated line per change, newest first, under ## Changes. The dates and
// the order come from here, never from the model.

const ENTRY = /^- (\d{4}-\d{2}-\d{2}): (.+)$/;

export const firstChangelog = (company, today) => `# ${company} changelog\n\nWhat customers notice in ${company}'s product, newest first.\n\n## Changes\n\nAs of ${today}.`;

export const entries = (content) => content.split("\n").map((l) => l.match(ENTRY)).filter(Boolean).map(([line, date, text]) => ({ line, date, text }));

// Returns null when the fact has no ## Changes heading, so nobody's own layout is rewritten.
export function addLines(content, lines, today) {
  const rows = content.split("\n");
  const heading = rows.findIndex((r) => /^## Changes\s*$/.test(r));
  if (heading < 0) return null;
  const have = new Set(entries(content).map((e) => e.line));
  const add = lines.filter((l) => !have.has(`- ${l.date}: ${l.text}`)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const l of add) {
    const row = `- ${l.date}: ${l.text}`;
    const older = rows.findIndex((r, i) => i > heading && ENTRY.test(r) && r.match(ENTRY)[1] <= l.date);
    if (older >= 0) rows.splice(older, 0, row);
    else {
      const last = rows.findLastIndex((r, i) => i > heading && ENTRY.test(r));
      if (last >= 0) rows.splice(last + 1, 0, row);
      else rows.splice(heading + 1, 0, row);
    }
  }
  return add.length ? rows.join("\n").replace(/^As of \d{4}-\d{2}-\d{2}\.?$/m, `As of ${today}.`) : content;
}
