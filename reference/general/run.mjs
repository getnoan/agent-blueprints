// Runs one cycle with email over Resend: mail to MAIL_ADDRESS from a verified team member
// becomes a request, and the answer goes back to that sender on the same thread.

import { existsSync, readdirSync } from "node:fs";
import { intake, receivedEmail, replyAdapter } from "../resend.mjs";
import { runCycle } from "./worker.mjs";

export function connectResend(env = process.env, { notForMe } = {}) {
  return (spec) => {
    if (!env.MAIL_ADDRESS) return { notForMe };
    const { reply } = replyAdapter({ from: env.MAIL_FROM, disclosure: spec.disclosure?.render?.email });
    return { mail: { intake: (ctx) => intake({ ...ctx, address: env.MAIL_ADDRESS }), received: receivedEmail, reply }, notForMe };
  };
}

// A build's own tools: every .mjs file in tools/, each with one tool as its default export.
export async function loadTools(dir = new URL("./tools/", import.meta.url)) {
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((f) => f.endsWith(".mjs")).sort();
  return Promise.all(files.map(async (f) => (await import(new URL(f, dir))).default));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = await runCycle({ connect: connectResend(), tools: await loadTools() });
  if (r.status === "failed") process.exit(1);
}
