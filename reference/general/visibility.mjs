// Who can see what: the Config's own section, read into the stacks hidden from each person.
// A section that is missing or can't be read throws, and the caller stops the agent.

export class VisibilityError extends Error {}

const HEADING = /^## Who can see what[ \t]*$/m;
const BOARD = { "what everyone can see": "everyone", "what the requester can see": "requester" };

export const normTitle = (t) => String(t ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function reach(value, line) {
  if (/^everything$/i.test(value)) return [];
  const m = value.match(/^hide\s+(.+)$/i);
  const titles = m ? m[1].split(",").map((t) => t.trim()).filter(Boolean) : [];
  if (!titles.length) throw new VisibilityError(`I can't read this line under "Who can see what": ${line}`);
  return titles;
}

// The Config without its spec and its visibility lines, which is what the model is given.
export function configForModel(config) {
  return config
    .replace(/^## Spec[ \t]*\n[\s\S]*?(?=^## |(?![\s\S]))/m, "")
    .replace(/^## Who can see what[ \t]*\n[\s\S]*?(?=^## |(?![\s\S]))/m, "");
}

// { default: [titles], people: { email: [titles] }, board: "everyone" | "requester" }
export function parseVisibility(config) {
  const at = config.search(HEADING);
  if (at < 0) throw new VisibilityError('The Config has no "## Who can see what" section');
  const body = config.slice(at).split("\n").slice(1).join("\n").split(/^## /m)[0];
  const out = { default: null, people: {}, board: "everyone" };
  let factChanges = null;
  for (const raw of body.split("\n")) {
    const line = raw.replace(/^\s*[-*]\s+/, "").trim();
    if (!line || line.startsWith(">")) continue;
    const m = line.match(/^([^:]+):\s*(.+)$/);
    if (!m) throw new VisibilityError(`I can't read this line under "Who can see what": ${line}`);
    const key = m[1].trim().toLowerCase();
    const value = m[2].trim();
    if (key === "default") out.default = reach(value, line);
    else if (key === "fact_changes") factChanges = value.toLowerCase();
    else if (key === "board") {
      if (!BOARD[value.toLowerCase()]) throw new VisibilityError(`board is "${Object.keys(BOARD).join('" or "')}", not "${value}"`);
      out.board = BOARD[value.toLowerCase()];
    } else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key)) out.people[key] = reach(value, line);
    else throw new VisibilityError(`I can't read this line under "Who can see what": ${line}`);
  }
  if (!out.default) throw new VisibilityError('"Who can see what" has no default line');
  if (factChanges !== "owner approves") throw new VisibilityError('"Who can see what" needs the line "fact_changes: owner approves"');
  return out;
}

// Every stack title the section names that the workspace doesn't have.
export function unknownStacks(visibility, stackTitles) {
  const have = new Set(stackTitles.map(normTitle));
  const named = [...visibility.default, ...Object.values(visibility.people).flat()];
  return [...new Set(named.filter((t) => !have.has(normTitle(t))))];
}

// What one request can't see: { all, titles }. `all` hides every stack, which is what a
// line naming a stack the workspace doesn't have gets until the owner fixes it.
// email null is a request answered where the whole team reads it, so it sees only what
// every listed person and the default can see.
export function hiddenFor(visibility, { email = null, owner = false, stackTitles }) {
  if (owner) return { all: false, titles: [] };
  const have = new Set(stackTitles.map(normTitle));
  const lists = email ? [visibility.people[email.toLowerCase()] ?? visibility.default] : [visibility.default, ...Object.values(visibility.people)];
  const titles = [...new Set(lists.flat().map(normTitle))];
  return { all: titles.some((t) => !have.has(t)), titles };
}
