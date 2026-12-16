// Is this received email really from a team member? The From line alone can be forged, so
// the receiving mail server's own Authentication-Results header must say DKIM passed for
// the sender's domain and DMARC passed for the From domain.

import { bareEmail } from "../resend.mjs";

// Resend receives mail on Amazon SES, which signs its results with this name.
export const RECEIVING_SERVER = "amazonses.com";

// Resend gives a repeated header as a JSON string of an array.
function values(headers, name) {
  if (!headers || typeof headers !== "object") return [];
  const found = Array.isArray(headers)
    ? headers.filter((h) => String(h?.name ?? "").toLowerCase() === name).map((h) => h?.value)
    : Object.entries(headers).filter(([k]) => k.toLowerCase() === name).map(([, v]) => v);
  const flat = (v) => {
    if (v === undefined || v === null) return [];
    if (Array.isArray(v)) return v.flatMap(flat);
    if (typeof v === "object") return typeof v.value === "string" ? [v.value] : [];
    const s = String(v).trim();
    if (s.startsWith("[")) {
      try { const parsed = JSON.parse(s); if (Array.isArray(parsed)) return parsed.flatMap(flat); } catch { /* a plain value */ }
    }
    return [String(v)];
  };
  return found.flatMap(flat);
}

function withoutComments(s) {
  let out = "", depth = 0;
  for (const ch of String(s)) {
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0) out += ch;
  }
  return out;
}

function parseResults(header) {
  const clauses = withoutComments(header).split(";").map((c) => c.trim()).filter(Boolean);
  const server = clauses.length && !clauses[0].split(/\s+/)[0].includes("=") ? clauses.shift().split(/\s+/)[0].toLowerCase() : null;
  const results = clauses.flatMap((clause) => {
    const [head, ...rest] = clause.split(/\s+/);
    const m = head.match(/^([a-z0-9-]+)(?:\/[0-9.]+)?=([a-z0-9-]+)$/i);
    if (!m) return [];
    const props = Object.fromEntries(rest.map((t) => t.match(/^([a-z0-9-]+\.[a-z0-9-]+)=(.+)$/i)).filter(Boolean).map((p) => [p[1].toLowerCase(), p[2].replace(/^"(.*)"$/, "$1").toLowerCase()]));
    return [{ method: m[1].toLowerCase(), result: m[2].toLowerCase(), props }];
  });
  return { server, results };
}

const address = (v) => {
  const s = String(v ?? "");
  return ((s.match(/<([^<>]+)>/)?.[1] ?? s).match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i)?.[0] ?? "").toLowerCase() || null;
};

// { ok: true, member } or { ok: false, reason }. `people` is the team, agents left out.
export function senderVerdict(email, people, { server = RECEIVING_SERVER } = {}) {
  const no = (reason) => ({ ok: false, reason });
  const froms = values(email?.headers, "from");
  if (froms.length > 1) return no("more than one From header");
  const from = address(froms[0] ?? email?.from);
  if (!from) return no("no From address I can read");
  if (address(email?.from) !== from || bareEmail(email?.from) !== from) return no("the From header and the reported sender differ");
  const member = people.find((m) => m.email?.toLowerCase() === from);
  if (!member) return no(`${from} is not a team member`);

  const domain = from.slice(from.indexOf("@") + 1);
  const all = values(email?.headers, "authentication-results").map(parseResults);
  const ours = all.filter((a) => a.server === server);
  if (ours.length !== 1 || all[0] !== ours[0]) return no(`no single Authentication-Results header from ${server} at the top of the email`);
  const signedBy = (r) => (r.props["header.d"] ?? r.props["header.i"]?.split("@").pop() ?? "").replace(/^@/, "");
  const dkim = ours[0].results.some((r) => r.method === "dkim" && r.result === "pass" && (signedBy(r) === domain || signedBy(r).endsWith(`.${domain}`)));
  if (!dkim) return no(`DKIM did not pass for ${domain}`);
  const dmarc = ours[0].results.some((r) => r.method === "dmarc" && r.result === "pass" && r.props["header.from"] === domain);
  if (!dmarc) return no(`DMARC did not pass for ${domain}`);
  return { ok: true, member };
}
