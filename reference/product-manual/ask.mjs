// One question to the model, answered in the JSON shape asked for.

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function openModel(env = process.env) {
  const base = (env.ANTHROPIC_BASE_URL || "https://api.anthropic.com").replace(/\/+$/, "");
  const key = env.ANTHROPIC_API_KEY || env.LLM_API_KEY;
  if (!key) throw new Error("ANTHROPIC_API_KEY is not set");
  const used = { input: 0, output: 0 };

  async function ask({ system, user, schema }) {
    const body = JSON.stringify({
      model: env.AGENT_MODEL || "claude-opus-5-5",
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      output_config: { effort: "medium", format: { type: "json_schema", schema } },
      system,
      messages: [{ role: "user", content: user }],
    });
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${base}/v1/messages`, { method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" }, body });
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        await wait(2000 * 2 ** attempt);
        continue;
      }
      if (!res.ok) throw new Error(`Model call failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
      const reply = await res.json();
      used.input += reply.usage?.input_tokens ?? 0;
      used.output += reply.usage?.output_tokens ?? 0;
      if (reply.stop_reason !== "end_turn") throw Object.assign(new Error(`The model stopped early: ${reply.stop_reason}`), { stoppedEarly: true });
      return JSON.parse(reply.content.find((b) => b.type === "text").text);
    }
  }
  return { ask, used };
}
