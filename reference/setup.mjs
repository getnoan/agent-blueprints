//   node reference/setup.mjs --repo <owner/name> [--local] [NAME ...]

import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";

export const KEYS = {
  NOAN_API_KEY: { what: "the agent's own NOAN key", where: "NOAN's API keys page, which your coding agent opens with the agent's name, stacks and scopes filled in" },
  ANTHROPIC_API_KEY: { what: "the model", where: "https://platform.claude.com/settings/keys", prefix: "sk-ant-" },
  RESEND_API_KEY: { what: "email over Resend", where: "https://resend.com/api-keys", prefix: "re_" },
  PRODUCT_GITHUB_TOKEN: { what: "reading the product's code", where: "https://github.com/settings/personal-access-tokens/new, for the product's repo alone, with read-only Contents and Pull requests", prefix: "github_pat_", byName: true },
};

export function cleanKey(name, raw) {
  let v = raw.trim();
  if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1).trim();
  if (!v) return { error: "Nothing was pasted." };
  if (/[\s‘’“”"'`]/.test(v)) return { error: "That has a space or a quote mark in it, so it was copied with something extra. Copy just the key and paste it again." };
  const prefix = KEYS[name]?.prefix;
  if (prefix && !v.startsWith(prefix)) return { error: `That doesn't look like ${name}: it should start ${prefix}. Paste it again.` };
  return { value: v };
}

function terminal() {
  const stdin = process.stdin;
  let pending = "";
  let ended = false;
  const read = (hidden) => new Promise((resolve) => {
    const raw = hidden && stdin.isTTY;
    if (raw) stdin.setRawMode(true);
    let buf = "";
    const finish = () => {
      stdin.removeListener("data", onData);
      stdin.removeListener("end", onEnd);
      if (raw) { stdin.setRawMode(false); process.stdout.write("\n"); }
      stdin.pause();
      resolve(buf);
    };
    const take = () => {
      while (pending.length) {
        const c = pending[0];
        pending = pending.slice(1);
        if (c === "\r" && pending[0] === "\n") continue;
        if (c === "\n" || c === "\r") { finish(); return true; }
        if (c === "\u0003") { if (raw) stdin.setRawMode(false); process.stdout.write("\n"); process.exit(130); }
        if (c === "\u007f" || c === "\b") buf = buf.slice(0, -1);
        else buf += c;
      }
      return false;
    };
    const onData = (chunk) => { pending += chunk; take(); };
    const onEnd = () => { ended = true; finish(); };
    if (take()) return;
    if (ended) return finish();
    stdin.setEncoding("utf8");
    stdin.on("data", onData);
    stdin.once("end", onEnd);
    stdin.resume();
  });
  return { say: (t) => process.stdout.write(`${t}\n`), secret: () => read(true) };
}

function writeEnv(path, name, value) {
  const lines = existsSync(path) ? readFileSync(path, "utf8").split("\n").filter((l) => l && !l.startsWith(`${name}=`)) : [];
  writeFileSync(path, `${[...lines, `${name}=${value}`].join("\n")}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const io = terminal();
  const gh = env.GH_BIN || "gh";
  const repoAt = argv.indexOf("--repo");
  const repo = repoAt >= 0 ? argv[repoAt + 1] : null;
  const local = argv.includes("--local");
  const names = argv.filter((a, i) => !a.startsWith("--") && argv[i - 1] !== "--repo");
  const wanted = names.length ? names : Object.keys(KEYS).filter((name) => !KEYS[name].byName);
  if (!repo && !local) {
    io.say("Say where the keys go: --repo <owner/name> for GitHub Actions secrets, --local for a .env here, or both.");
    return 2;
  }
  const listed = () => JSON.parse(execFileSync(gh, ["secret", "list", "--repo", repo, "--json", "name"], { encoding: "utf8" })).map((s) => s.name);
  const before = repo ? listed() : [];

  for (const [i, name] of wanted.entries()) {
    const k = KEYS[name] ?? { what: name, where: "the screen your coding agent opened" };
    io.say(`\nKey ${i + 1} of ${wanted.length}: ${name}, for ${k.what}.`);
    io.say(`Make it at ${k.where}, copy it, and paste it here. Nothing shows as you paste. Then press Enter.`);
    if (before.includes(name)) io.say("It's already saved. Press Enter to keep it, or paste a new one.");
    let value = null;
    for (let tries = 0; tries < 3 && value === null; tries++) {
      const raw = await io.secret();
      if (!raw.trim() && before.includes(name)) break;
      const r = cleanKey(name, raw);
      if (r.error) io.say(r.error);
      else value = r.value;
    }
    if (value === null) {
      io.say(before.includes(name) ? `Kept ${name}.` : `${name} wasn't saved. Run this again when you have it.`);
      continue;
    }
    if (repo) execFileSync(gh, ["secret", "set", name, "--repo", repo], { input: value, stdio: ["pipe", "ignore", "inherit"] });
    if (local) writeEnv(".env", name, value);
    io.say(`Saved ${name}${repo ? ` to ${repo}` : ""}${local ? `${repo ? " and" : ""} to .env` : ""}.`);
  }

  if (repo) {
    const missing = wanted.filter((n) => !listed().includes(n));
    io.say(missing.length ? `\nStill missing on ${repo}: ${missing.join(", ")}.` : `\nAll ${wanted.length} are saved on ${repo}. Tell your coding agent it's done.`);
    return missing.length ? 1 : 0;
  }
  io.say("\nDone. Tell your coding agent.");
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main());
