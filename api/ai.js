// POST /api/ai — savings tips from the user's own entries. Groq only (privacy: no free-tier fallback that may log/train).
import { getUser, limited } from "./_lib.js";

const CALL_MS = 9_000, DEADLINE_MS = 20_000, RETRY = new Set([500, 502, 503, 504]);
const sleep = ms => new Promise(r => setTimeout(r, ms));

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: "Please sign in again" });
  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0] || "anon";
  if (limited("u:" + user.id, 6, 60 * 60_000) || limited("ip:" + ip, 20, 60 * 60_000))
    return res.status(429).json({ error: "You've asked a lot this hour — try again later." });
  if (!process.env.GROQ_API_KEY) return res.status(500).json({ error: "AI is not configured" });

  const { tx = [], summary = {} } = req.body || {};
  // re-sanitise server-side: keep only the allowed fields
  const clean = (Array.isArray(tx) ? tx : []).slice(0, 400).map(t => ({
    k: t.k === "in" ? "in" : "out", c: String(t.c || "").slice(0, 30), m: String(t.m || "").slice(0, 40),
    a: Math.round(Number(t.a) * 100) / 100 || 0, d: String(t.d || "").slice(0, 10),
  }));
  if (clean.length < 3) return res.status(400).json({ error: "Log a few more expenses first" });
  const s = Object.fromEntries(Object.entries(summary).slice(0, 10).map(([k, v]) => [String(k).slice(0, 20), Number(v) || 0]));

  const prompt = `You are a practical personal-finance coach for someone living in Germany who also has expenses in Pakistan (PKR) and takes part in "committees" (rotating savings groups).
Monthly plan in EUR: ${JSON.stringify(s)}
Their last 3 months of entries (k=in/out, c=category, m=shop, a=amount EUR, d=date):
${clean.map(t => `${t.d},${t.k},${t.c},${t.m},${t.a}`).join("\n")}

Give 3-5 specific, realistic savings tips based ONLY on patterns in this data (name the shop/category and the numbers you see: frequency, totals, trends). Prefer concrete German-market alternatives where relevant (e.g. Aldi/Lidl vs Rewe, Deutschlandticket, switching contracts via Check24/Verivox). No generic advice like "make a budget". Estimate a realistic monthly saving in EUR for each.
Return ONLY JSON: {"tips":[{"title":"max 8 words","detail":"1-2 sentences","save_eur_month":number}]}`;

  const models = (process.env.GROQ_MODELS || "openai/gpt-oss-120b,openai/gpt-oss-20b").split(",").map(m => m.trim());
  const end = Date.now() + DEADLINE_MS;
  let rateLimited = false;
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const left = end - Date.now();
      if (left < 1500) break;
      try {
        const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.GROQ_API_KEY}`, "User-Agent": "kharcha/1.0" },
          body: JSON.stringify({ model, temperature: 0.4, response_format: { type: "json_object" }, messages: [{ role: "user", content: prompt }] }),
          signal: AbortSignal.timeout(Math.min(CALL_MS, left)),
        });
        if (r.ok) {
          const raw = (await r.json())?.choices?.[0]?.message?.content || "";
          try {
            const out = JSON.parse(raw.replace(/```json|```/g, "").match(/\{[\s\S]*\}/)?.[0] || raw);
            const tips = (out.tips || []).slice(0, 6).map(t => ({ title: String(t.title || "").slice(0, 80), detail: String(t.detail || "").slice(0, 400), save_eur_month: Math.max(0, Math.round((Number(t.save_eur_month) || 0) * 100) / 100) })).filter(t => t.title);
            if (tips.length) { console.log("served by", model); return res.status(200).json({ tips }); }
          } catch (e) { console.error("bad output", model, e.message); }
        } else {
          console.error("groq", model, r.status, (await r.text()).slice(0, 200));
          if (r.status === 429) { rateLimited = true; break; }
          if (!RETRY.has(r.status)) break;
        }
      } catch (e) { console.error("groq fetch", model, e.name); }
      await sleep(300);
    }
  }
  return res.status(rateLimited ? 429 : 502).json({ error: rateLimited ? "AI is busy (free limit) — try again in a minute." : "AI couldn't answer right now — try again." });
}
