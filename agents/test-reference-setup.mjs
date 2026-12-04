// reference/setup.mjs through its entry point, against a stand-in for gh: each key lands as a
// secret and never on screen, a key copied with quotes or spaces is caught, an existing secret
// is kept on Enter, and --local writes a .env only its owner can read.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

let failures = 0;
const check = (ok, what) => { if (!ok) { failures++; console.error(`FAIL ${what}`); } };

const setup = fileURLToPath(new URL("../reference/setup.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "reference-setup-"));
const state = join(dir, "secrets.json");
const gh = join(dir, "gh");
writeFileSync(gh, `#!/usr/bin/env node
const fs = require("fs");
const state = ${JSON.stringify(state)};
const s = JSON.parse(fs.readFileSync(state, "utf8"));
const [cmd, verb, name] = process.argv.slice(2);
if (cmd === "secret" && verb === "list") { process.stdout.write(JSON.stringify(Object.keys(s).map((name) => ({ name })))); process.exit(0); }
if (cmd === "secret" && verb === "set") { s[name] = fs.readFileSync(0, "utf8"); fs.writeFileSync(state, JSON.stringify(s)); process.exit(0); }
process.exit(1);
`);
chmodSync(gh, 0o755);

const run = (args, input, secrets = {}) => {
  writeFileSync(state, JSON.stringify(secrets));
  try {
    const out = execFileSync("node", [setup, ...args], { cwd: dir, input, encoding: "utf8", env: { ...process.env, GH_BIN: gh } });
    return { code: 0, out, secrets: JSON.parse(readFileSync(state, "utf8")) };
  } catch (err) {
    return { code: err.status, out: err.stdout, secrets: JSON.parse(readFileSync(state, "utf8")) };
  }
};

const NOAN = "noan_test_1a2b3c", ANTHROPIC = "sk-ant-test-4d5e6f", RESEND = "re_test_7g8h9i";

let r = run(["--repo", "acme/help"], `${NOAN}\n${ANTHROPIC}\n${RESEND}\n`);
check(r.code === 0 && r.secrets.NOAN_API_KEY === NOAN && r.secrets.ANTHROPIC_API_KEY === ANTHROPIC && r.secrets.RESEND_API_KEY === RESEND,
  `the three keys land as secrets on the repo (code ${r.code})`);
check(![NOAN, ANTHROPIC, RESEND].some((k) => r.out.includes(k)) && r.out.includes("All 3 are saved on acme/help"), "no key is ever printed, and the end says all are saved");

r = run(["--repo", "acme/help", "RESEND_API_KEY"], `“${RESEND}”\n"${RESEND}"\n`);
check(r.out.includes("space or a quote mark") && r.secrets.RESEND_API_KEY === RESEND, "a key copied with curly quotes is refused, and straight quotes are stripped");

r = run(["--repo", "acme/help", "ANTHROPIC_API_KEY"], `${RESEND}\n${ANTHROPIC}\n`);
check(r.out.includes("should start sk-ant-") && r.secrets.ANTHROPIC_API_KEY === ANTHROPIC, "the wrong provider's key is refused");

r = run(["--repo", "acme/help", "NOAN_API_KEY"], "\n", { NOAN_API_KEY: "kept" });
check(r.code === 0 && r.secrets.NOAN_API_KEY === "kept" && r.out.includes("Kept NOAN_API_KEY"), "Enter keeps a secret that's already saved");

r = run(["--repo", "acme/help", "NOAN_API_KEY"], "\n\n\n");
check(r.code === 1 && !("NOAN_API_KEY" in r.secrets) && r.out.includes("Still missing on acme/help: NOAN_API_KEY"), "a key never pasted is reported missing and fails");

r = run(["--local", "RESEND_API_KEY"], `${RESEND}\n`);
const env = join(dir, ".env");
check(r.code === 0 && existsSync(env) && readFileSync(env, "utf8") === `RESEND_API_KEY=${RESEND}\n` && (statSync(env).mode & 0o777) === 0o600 && !r.out.includes(RESEND),
  "--local writes the key to a .env only its owner can read");
r = run(["--local", "RESEND_API_KEY"], "re_test_replaced\n");
check(readFileSync(env, "utf8") === "RESEND_API_KEY=re_test_replaced\n", "--local replaces the key's line rather than adding a second");

r = run([], "");
check(r.code === 2 && r.out.includes("--repo <owner/name>"), "with nowhere to save, it says how and saves nothing");

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("ok: setup saves each key as a secret or in a private .env without printing it, and catches a key copied wrong");
