// What shipped in the product's repo between two points, read with a read-only GitHub token.
// Every read that fails throws: an expired token must never look like a quiet week.

const DAY = 86400000;
const FILE_MAX = 8000;
const CHANGE_MAX = 60000;
const IGNORE = ["**/tests/**", "**/test/**", "**/__tests__/**", "**/*.test.*", "**/*.spec.*", ".github/**", "**/*.lock", "**/package-lock.json", "**/pnpm-lock.yaml"];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function inTurn(items, limit, fn) {
  const out = Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

function globToRegExp(glob) {
  const body = glob.replace(/\*\*\/|\*\*|\*|\?|[.+^${}()|[\]\\]/g, (m) => ({ "**/": "(?:.*/)?", "**": ".*", "*": "[^/]*", "?": "[^/]" })[m] ?? `\\${m}`);
  return new RegExp(`^${body}$`);
}

// product: { repo, shipped: "merged" | "release", branch?, ignore? }
export function openRepo({ product, token, api = "https://api.github.com" }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(product?.repo ?? "")) throw new Error("The spec's custom.product.repo must be owner/name");
  if (!["merged", "release"].includes(product.shipped)) throw new Error('The spec\'s custom.product.shipped must be "merged" or "release"');
  if (!token) throw new Error("PRODUCT_GITHUB_TOKEN is not set");
  const root = `${api.replace(/\/$/, "")}/repos/${product.repo}`;
  const ignored = [...IGNORE, ...(product.ignore ?? [])].map(globToRegExp);
  let branch = product.branch;

  async function get(path, { raw = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${root}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "product-manual-agent" } });
      if (res.ok) return raw ? res.text() : res.json();
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await wait(500 * 2 ** attempt);
        continue;
      }
      const hint = res.status === 401 ? " The GitHub token has expired or is wrong." : res.status === 403 || res.status === 404 ? " The token may not cover this repo, or lacks read access to its contents and pull requests." : "";
      throw new Error(`GitHub GET ${path.split("?")[0]} answered ${res.status}.${hint}`);
    }
  }

  async function pages(path, pick = (x) => x) {
    const out = [];
    for (let page = 1; ; page++) {
      const items = pick(await get(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`));
      out.push(...items);
      if (items.length < 100) return out;
    }
  }

  const ref = encodeURIComponent;

  // The points to read between. since is where the last run ended, or null on the first run,
  // which reads the last seven days.
  async function range(since, now = Date.now()) {
    branch ??= (await get("")).default_branch;
    if (product.shipped === "merged") {
      const to = (await get(`/commits?sha=${ref(branch)}&per_page=1`))[0]?.sha;
      if (!to) throw new Error(`The ${branch} branch has no commits`);
      const from = since ?? (await get(`/commits?sha=${ref(branch)}&per_page=1&until=${new Date(now - 7 * DAY).toISOString()}`))[0]?.sha ?? null;
      return { to, steps: from === to ? [] : [{ from, to }] };
    }
    const releases = (await pages("/releases")).filter((r) => !r.draft && !r.prerelease).sort((a, b) => Date.parse(a.published_at) - Date.parse(b.published_at));
    if (!releases.length) throw new Error("The repo has no published release");
    const at = since ? releases.findIndex((r) => r.tag_name === since) : releases.findLastIndex((r) => Date.parse(r.published_at) <= now - 7 * DAY);
    if (since && at < 0) throw new Error(`The release I read last, ${since}, isn't published any more`);
    const steps = releases.slice(at + 1).map((r, i) => ({ from: releases[at + i]?.tag_name ?? null, to: r.tag_name, shipped: r.published_at }));
    return { to: releases.at(-1).tag_name, steps };
  }

  const fromPull = (p, shipped) => ({ id: `#${p.number}`, number: p.number, commit: p.merge_commit_sha, url: p.html_url, title: p.title, body: (p.body ?? "").slice(0, 2000), shipped: (shipped ?? p.merged_at).slice(0, 10) });
  const fromCommit = (c, shipped) => ({ id: c.sha.slice(0, 10), commit: c.sha, url: c.html_url, title: c.commit.message.split("\n")[0], body: c.commit.message.split("\n").slice(1).join("\n").trim().slice(0, 2000), shipped: (shipped ?? c.commit.committer.date).slice(0, 10) });

  // A commit's change is the pull request it was first merged in, or the commit itself when it was
  // pushed without one. Merge commits are left out: what they bring in is listed on its own.
  async function changesIn(steps) {
    const found = {};
    for (const { from, to, shipped } of steps) {
      const commits = (from
        ? await pages(`/compare/${ref(from)}...${ref(to)}`, (r) => r.commits)
        : await pages(`/commits?sha=${ref(to)}`)).filter((c) => c.parents.length < 2);
      const changes = await inTurn(commits, 6, async (c) => {
        const merged = (await get(`/commits/${c.sha}/pulls`)).filter((p) => p.merged_at).sort((a, b) => Date.parse(a.merged_at) - Date.parse(b.merged_at));
        return merged.length ? fromPull(merged[0], shipped) : fromCommit(c, shipped);
      });
      for (const c of changes) found[c.id] ??= c;
    }
    return Object.values(found);
  }

  // A change with the code a customer could notice. GitHub leaves the diff out of a large file, so
  // that file is read whole; `unread` names what still couldn't be shown.
  async function withCode(change) {
    const all = change.number
      ? await pages(`/pulls/${change.number}/files`)
      : await pages(`/commits/${change.commit}`, (c) => c.files ?? []);
    const files = all.filter((f) => !ignored.some((rx) => rx.test(f.filename)));
    const parts = [];
    const unread = [];
    let used = 0;
    for (const f of files) {
      let code = f.patch ?? "";
      if (!code && f.changes > 0 && f.status !== "removed") {
        code = await get(`/contents/${f.filename.split("/").map(ref).join("/")}?ref=${ref(change.commit)}`, { raw: true })
          .then((t) => `(GitHub gives no diff for this file, so this is the whole file after the change)\n${t}`, () => "");
        if (!code) unread.push(f.filename);
      }
      const part = `### ${f.filename} (${f.status}, +${f.additions} -${f.deletions})\n${code.length > FILE_MAX ? `${code.slice(0, FILE_MAX)}\n[cut here]` : code || "(no diff to show)"}`;
      if (used + part.length > CHANGE_MAX) {
        unread.push(f.filename);
        continue;
      }
      parts.push(part);
      used += part.length;
    }
    return { ...change, files: files.map((f) => f.filename), code: parts.join("\n\n"), unread };
  }

  return { range, changesIn, withCode };
}
