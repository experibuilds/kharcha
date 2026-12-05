// GET /api/fx?date=YYYY-MM-DD → { date, pkr_per_eur }. Historic rates are immutable → cached long.
const SOURCES = tag => [
  `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${tag}/v1/currencies/eur.min.json`,
  `https://${tag}.currency-api.pages.dev/v1/currencies/eur.min.json`,
];

export default async function handler(req, res) {
  const today = new Date().toISOString().slice(0, 10);
  let date = String(req.query.date || today).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: "date must be YYYY-MM-DD" });
  if (date > today) date = today;
  if (date < "2024-03-02") date = "2024-03-02"; // oldest date the source has
  // today's file may not be published yet → fall back to latest, then to the previous days
  const tags = date === today ? ["latest"] : [date, prevDay(date), prevDay(prevDay(date))];
  for (const tag of tags) {
    for (const url of SOURCES(tag)) {
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
        if (!r.ok) continue;
        const j = await r.json();
        const rate = j?.eur?.pkr;
        if (!(rate > 0)) continue;
        res.setHeader("Cache-Control", tag === "latest" ? "public, s-maxage=3600, max-age=600" : "public, s-maxage=31536000, max-age=86400, immutable");
        return res.status(200).json({ date: j.date || date, pkr_per_eur: rate });
      } catch { /* next source */ }
    }
  }
  return res.status(502).json({ error: "Exchange rate source unavailable" });
}

function prevDay(d) { const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); }
