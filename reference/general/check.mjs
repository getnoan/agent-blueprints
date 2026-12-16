// The check to run before go-live: `node reference/general/check.mjs`. It reads the same
// things a cycle reads, writes nothing, and says what each person will be able to see.

import { openAgent } from "./core.mjs";
import { loadTools } from "./run.mjs";
import { hiddenFor, normTitle } from "./visibility.mjs";

// { ok, lines }. ok is false when a cycle would stop or an email could not be answered.
export async function check({ env = process.env, tools = [] } = {}) {
  const lines = [];
  const agent = await openAgent({ env: { ...env, DRY_RUN: "1" }, tools, log: (l) => lines.push(l) });
  if (agent.status !== "ready") return { ok: false, lines: [...lines, `Not ready: ${agent.status}${agent.check ? ` at the ${agent.check} check` : ""}.`] };

  const { visibility, stackTitles, owner, people, spec } = agent;
  const sees = (hidden) => hidden.all ? "no facts at all, until the stack name in their line is fixed" : hidden.titles.length
    ? `everything but ${stackTitles.filter((t) => hidden.titles.includes(normTitle(t))).join(", ")}`
    : "everything";
  lines.push(`Owner: ${owner.name || owner.email}, who approves every fact change and sees everything.`);
  for (const m of people.filter((x) => x.id !== owner.id)) {
    const own = visibility.people[m.email.toLowerCase()] ? "" : " (the default)";
    lines.push(`${m.name || m.email} <${m.email}> sees ${sees(hiddenFor(visibility, { email: m.email, stackTitles }))}${own}.`);
  }
  const strangers = Object.keys(visibility.people).filter((e) => !people.some((m) => m.email.toLowerCase() === e));
  if (strangers.length) lines.push(`These lines name nobody on the team, so they do nothing: ${strangers.join(", ")}.`);
  lines.push(visibility.board === "requester"
    ? `A request on a task sees what its requester sees. When NOAN can't name the requester it sees ${sees(hiddenFor(visibility, { stackTitles }))}.`
    : `A request on a task sees ${sees(hiddenFor(visibility, { stackTitles }))}, because the whole team reads the answer.`);

  const mail = [
    !env.MAIL_ADDRESS && "MAIL_ADDRESS is not set",
    !env.MAIL_FROM && "MAIL_FROM is not set",
    !(env.RESEND_API_KEY || process.env.RESEND_API_KEY) && "RESEND_API_KEY is not set",
    !spec.disclosure?.render?.email && "the spec has no disclosure.render.email line",
  ].filter(Boolean);
  const emailOff = !env.MAIL_ADDRESS;
  lines.push(emailOff ? "Email is off: MAIL_ADDRESS is not set. Tasks still work." : mail.length ? `Email can't work yet: ${mail.join(", ")}.` : `Email is on at ${env.MAIL_ADDRESS}, for verified team members only.`);
  lines.push(agent.tools.length ? `Your own tools that are on: ${agent.tools.join(", ")}.` : "None of your own tools is on.");
  lines.push(env.DRY_RUN === "1" ? "DRY_RUN is 1: a cycle writes nothing." : "DRY_RUN is not 1: a cycle acts for real.");
  const ok = emailOff || !mail.length;
  return { ok, lines: [...lines, ok ? "Ready." : "Not ready."] };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { ok, lines } = await check({ tools: await loadTools() });
  console.log(lines.join("\n"));
  if (!ok) process.exit(1);
}
