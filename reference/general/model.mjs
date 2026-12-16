// One call to the model. The core takes any function with this shape, so a test or another
// host can pass its own.

export async function callModel({ system, tools, messages, env = process.env }) {
  const base = (env.ANTHROPIC_BASE_URL || "https://api.anthropic.com").replace(/\/+$/, "");
  const key = env.ANTHROPIC_API_KEY || env.LLM_API_KEY;
  if (!key) throw new Error("ANTHROPIC_API_KEY is not set");
  const res = await fetch(`${base}/v1/messages`, {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: env.AGENT_MODEL || "claude-opus-5-5", max_tokens: 4000, system, tools, messages }),
  });
  if (!res.ok) throw new Error(`Model call failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.json();
}
