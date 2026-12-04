// Runs one cycle with email over Resend: every email-in adapter in the spec polls MAIL_ADDRESS,
// when it's set, and every email-out adapter replies from MAIL_FROM.

import { intake, replyAdapter } from "./resend.mjs";
import { runCycle } from "./worker.mjs";

export function connectResend(env = process.env) {
  return (spec) => {
    const adapters = {};
    const steps = [];
    for (const a of spec.adapters ?? []) {
      if (a.kind === "email-out") {
        adapters[a.id] = replyAdapter({ from: env.MAIL_FROM, disclosure: spec.disclosure?.render?.email, testRecipient: env.TEST_RECIPIENT || null });
      }
      if (a.kind === "email-in") {
        steps.push(env.MAIL_ADDRESS ? (ctx) => intake({ ...ctx, address: env.MAIL_ADDRESS }) : ({ log }) => log("No MAIL_ADDRESS, so no email intake"));
      }
    }
    return { adapters, intake: steps };
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = await runCycle({ connect: connectResend() });
  if (r.status === "failed") process.exit(1);
}
