// Email over Resend: received mail becomes a task for the agent, and a reply goes back on
// the email's own thread. The recipient always comes from that email, never from the model.

import { comment, contactByEmail, createTask, getAll, setContacts, tagId } from "./noan.mjs";

const DETAILS_ROOM = 1900;

const api = () => (process.env.RESEND_API_URL || "https://api.resend.com").replace(/\/$/, "");

async function resend(method, path, body, headers = {}) {
  const key = (process.env.RESEND_API_KEY || "").trim();
  if (!key) throw new Error("RESEND_API_KEY is not set");
  const res = await fetch(`${api()}${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Resend ${method} ${path}: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

export const bareEmail = (addr) => String(addr ?? "").match(/<?([^<>\s]+@[^<>\s]+)>?\s*$/)?.[1].toLowerCase() ?? null;
const stripHtml = (html) => String(html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

// Mail to `address` from the last `days` days, each turned into one task tagged for the agent.
// Mail that `accept` turns down becomes no task.
export async function intake({ address, tag, agentId, days = 3, accept = () => true, log = console.log }) {
  const since = Date.now() - days * 86400000;
  const own = address.toLowerCase();
  const mail = ((await resend("GET", "/emails/receiving?limit=100")).data ?? [])
    .filter((m) => (m.to ?? []).some((t) => bareEmail(t) === own) && bareEmail(m.from) !== own && Date.parse(m.created_at) >= since)
    .reverse();
  const agentTag = await tagId(tag);
  let created = 0;
  for (const m of mail) {
    const externalId = `resend:${m.id}`;
    if ((await getAll(`/tasks?external_id=${encodeURIComponent(externalId)}`)).some((t) => t.externalId === externalId)) continue;
    const full = await resend("GET", `/emails/receiving/${m.id}`);
    if (!(await accept(full))) continue;
    const body = full.text?.trim() || stripHtml(full.html);
    const long = body.length > DETAILS_ROOM;
    const id = await createTask({
      title: `Email from ${m.from}: ${m.subject || "(no subject)"}`.slice(0, 200),
      details: long ? `${body.slice(0, DETAILS_ROOM)}\n[The whole message is in the first comment.]` : body,
      assignee: agentId,
      tagIds: [agentTag],
      externalId,
    });
    if (long) await comment(id, body);
    const contact = await contactByEmail(bareEmail(m.from));
    if (contact) await setContacts(id, [contact.id]);
    created++;
  }
  if (created) log(`${created} email(s) became tasks`);
  return created;
}

export const receivedEmail = (id) => resend("GET", `/emails/receiving/${encodeURIComponent(id)}`);

// The `reply` operation. `disclosure` is the spec's disclosure.render.email line, which every
// reply carries; TEST_RECIPIENT, when set, gets the mail instead of the customer, and is the
// only one a test task that didn't come from an email can reply to.
export function replyAdapter({ from, disclosure, testRecipient = null }) {
  return {
    reply: async (input, { idempotencyKey, task }) => {
      if (!disclosure) throw new Error("The spec has no disclosure.render.email line, so I can't send an email");
      const inboundId = task.externalId?.startsWith("resend:") ? task.externalId.slice("resend:".length) : null;
      if (!inboundId && !testRecipient) throw new Error("This task didn't come from an email, so there is no one to reply to");
      if (!input.text?.trim()) throw new Error("The reply has no text");
      const original = inboundId ? await resend("GET", `/emails/receiving/${inboundId}`) : { subject: task.title };
      const to = testRecipient || bareEmail(original.from);
      const subject = /^re:/i.test(original.subject ?? "") ? original.subject : `Re: ${original.subject || "your message"}`;
      await resend("POST", "/emails", {
        from, to: [to], subject, text: `${input.text.trim()}\n\n${disclosure}`,
        ...(original.message_id ? { headers: { "In-Reply-To": original.message_id } } : {}),
      }, { "Idempotency-Key": idempotencyKey.slice(0, 256) });
      return `replied to ${to}`;
    },
  };
}
