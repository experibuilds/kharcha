import { useState } from "react";
import { useStore } from "./App";
import { afford, freeCash, insights, planRate } from "./calc";
import Reports from "./Reports";
import { type Cur, addMonths, dateLabel, errMsg, fmt, monthLabel, supabase, toEur, today } from "./lib";

export default function Insights() {
  const s = useStore();
  const { trend, rows, tips, savingRate, b } = insights(s);
  return (
    <>
      <header className="top"><h1>Insights</h1></header>

      <section className="card">
        <h3>{monthLabel(b.cur + "-01", true)} plan</h3>
        <p className="muted small">{b.range.bySalary ? `Salary to salary: ${dateLabel(b.range.start)} → next salary ~${dateLabel(b.nextPay)}` : "No salary logged for this month yet — using your expected salary and the calendar month."}</p>
        <table className="plan">
          <tbody>
            <tr><td>Income{b.salaryIn ? "" : " (expected)"}</td><td>{fmt(b.income, "EUR", 0)}</td></tr>
            <tr><td>− Bills paid from it{b.billsPaid > 0 ? " (incl. late/early ones)" : ""}</td><td>{fmt(b.billsPaid, "EUR", 0)}</td></tr>
            <tr><td>− Bills still to pay</td><td>{fmt(b.billsDue, "EUR", 0)}</td></tr>
            <tr><td>− Rare-cost set-aside</td><td>{fmt(b.rareSetAside, "EUR", 0)}</td></tr>
            <tr><td>− Committees</td><td>{fmt(b.committee, "EUR", 0)}</td></tr>
            <tr><td>− Saving ({b.baseSaving > b.income * s.profile.saving_pct / 100 + 0.5 ? "goals need" : `${s.profile.saving_pct}%`})</td><td>{fmt(b.plannedSaving, "EUR", 0)}</td></tr>
            {b.savingCut > 0 && <tr><td>− Saving moved to trip</td><td>{fmt(b.savingCut, "EUR", 0)}</td></tr>}
            <tr className="total"><td>= Safe to spend</td><td className={b.safeMonth < 0 ? "err" : ""}>{fmt(b.safeMonth, "EUR", 0)}</td></tr>
            {b.tripFromMonth > 0 && <tr><td>− Trip budget ({b.monthTrips.map(t => t.name).join(", ")})</td><td>{fmt(b.tripFromMonth, "EUR", 0)}</td></tr>}
            {b.tripOverspend > 0 && <tr><td className="err">− Trip overspend</td><td className="err">{fmt(b.tripOverspend, "EUR", 0)}</td></tr>}
            <tr><td>Spent so far (day-to-day)</td><td>{fmt(b.spentVariable, "EUR", 0)}</td></tr>
            <tr className="total"><td>Left</td><td className={b.left < 0 ? "err" : "ok"}>{fmt(b.left, "EUR", 0)}</td></tr>
            {b.owedBack > 0 && <>
              <tr><td className="muted">+ Still owed to you (counts once you tap Received)</td><td className="muted">{fmt(b.owedBack, "EUR", 0)}</td></tr>
              <tr><td className="muted">= Left once paid back</td><td className="muted">{fmt(b.leftExpected, "EUR", 0)}</td></tr>
            </>}
          </tbody>
        </table>
        {savingRate !== null && <p className="muted small">Actual saving rate this month so far: <b>{Math.round(savingRate * 100)}%</b> of income received.</p>}
        <p className="muted small">Planned PKR amounts use {s.transfers.length ? `your latest transfer's rate 1 € = Rs ${planRate(s).toFixed(2)}` : s.profile.my_rate ? `your fallback rate 1 € = Rs ${s.profile.my_rate}` : `today's market rate 1 € = Rs ${s.rate.toFixed(1)}`}. Logged entries keep the rate they were saved with.</p>
      </section>

      <Afford />

      <section className="card">
        <h3>Spending, last 6 months</h3>
        <TrendChart data={trend} />
      </section>

      <section className="card">
        <h3>By category · {monthLabel(b.cur + "-01", true)}</h3>
        {rows.length === 0 ? <p className="muted small">No spending logged yet.</p> : <CatBars rows={rows.slice(0, 10)} />}
      </section>

      <section>
        <h3>Where you can save</h3>
        {tips.length === 0 ? <p className="muted card small">Nothing stands out yet — tips appear once you've logged a month or two.</p> :
          tips.map((t, i) => <div key={i} className="card tip"><b>{t.title}</b><p className="small">{t.detail}</p>{t.save ? <p className="small ok">Possible saving ≈ {fmt(t.save, "EUR", 0)}/month</p> : null}</div>)}
      </section>

      <Reports />
      <AskAI />
    </>
  );
}

function Afford() {
  const s = useStore();
  const [price, setPrice] = useState(""); const [cur, setCur] = useState<Cur>("EUR");
  const [by, setBy] = useState(today());
  const n = parseFloat(price.replace(",", "."));
  const res = n > 0 ? afford(s, toEur(n, cur, s.rate), by) : null;
  return (
    <section className="card">
      <h3>Can I afford it?</h3>
      <div className="grid2">
        <label>Price<div className="row"><button type="button" className="cur small" onClick={() => setCur(cur === "EUR" ? "PKR" : "EUR")}>{cur === "EUR" ? "€" : "Rs"}</button>
          <input inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} placeholder="e.g. 450" /></div></label>
        <label>When<select value={by} onChange={e => setBy(e.target.value)}>
          <option value={today()}>This month</option>
          {[1, 2, 3, 6, 12].map(m => <option key={m} value={addMonths(today(), m)}>In {m} month{m > 1 ? "s" : ""} ({monthLabel(addMonths(today(), m))})</option>)}
        </select></label>
      </div>
      {res && (
        <div className={"verdict " + res.verdict}>
          <b>{res.verdict === "yes" ? "✓ Yes" : res.verdict === "tight" ? "⚠ Tight" : "✕ Not yet"}</b>
          <p className="small">{res.detail}</p>
          <p className="muted small">Free money by then (after bills, committees, usual spending and savings): {fmt(res.available, "EUR", 0)}. Includes free cash from Settings not already promised to a trip ({fmt(freeCash(s), "EUR", 0)}).</p>
        </div>
      )}
    </section>
  );
}

function TrendChart({ data }: { data: { m: string; total: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 320, H = 150, pad = 22, max = Math.max(...data.map(d => d.total), 1);
  const bw = (W - pad) / data.length;
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H + 20}`} role="img" aria-label="Monthly spending, last 6 months">
        <line x1={0} x2={W} y1={H} y2={H} className="axis" />
        {data.map((d, i) => {
          const h = (d.total / max) * (H - pad); const x = i * bw + 6; const w = bw - 12;
          return (
            <g key={d.m} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => setHover(hover === i ? null : i)}>
              <rect x={i * bw} y={0} width={bw} height={H} fill="transparent" />
              {h > 0 && <path d={`M${x},${H} v${-Math.max(h - 4, 0)} q0,-4 4,-4 h${w - 8} q4,0 4,4 v${Math.max(h - 4, 0)} z`} className={"mark" + (i === data.length - 1 ? " current" : "")} />}
              {(hover === i || (hover === null && i === data.length - 1)) && d.total > 0 &&
                <text x={x + w / 2} y={H - h - 6} textAnchor="middle" className="val">{fmt(d.total, "EUR", 0)}</text>}
              <text x={x + w / 2} y={H + 15} textAnchor="middle" className="lbl">{monthLabel(d.m + "-01").split(" ")[0]}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function CatBars({ rows }: { rows: { cat: string; now: number; avg: number }[] }) {
  const max = Math.max(...rows.map(r => Math.max(r.now, r.avg)), 1);
  return (
    <div className="catbars">
      {rows.map(r => (
        <div key={r.cat} className="catrow" title={`${r.cat}: ${fmt(r.now)} this month, ${fmt(r.avg)} 3-month average`}>
          <span className="cname">{r.cat}</span>
          <span className="ctrack">
            <span className="cfill" style={{ width: (r.now / max) * 100 + "%" }} />
            {r.avg > 0 && <span className="cavg" style={{ left: (r.avg / max) * 100 + "%" }} />}
          </span>
          <span className="cval">{fmt(r.now, "EUR", 0)}</span>
        </div>
      ))}
      <p className="muted small"><span className="avg-key" /> = your 3-month average</p>
    </div>
  );
}

interface AiTip { title: string; detail: string; save_eur_month?: number }
function AskAI() {
  const s = useStore();
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [tips, setTips] = useState<AiTip[] | null>(null);
  async function ask() {
    setBusy(true); setErr("");
    try {
      const since = addMonths(today(), -3);
      // privacy: only category, merchant, amount (EUR), date and kind. Never notes or names.
      const tx = s.tx.filter(t => t.spent_on >= since).slice(0, 400).map(t => ({ k: t.kind === "income" ? "in" : t.kind === "refund" ? "back" : "out", c: t.category, m: t.merchant || "", a: Math.round(t.amount_eur * 100) / 100, d: t.spent_on }));
      const b = insights(s).b;
      const summary = { income: Math.round(b.income * 100) / 100, bills: Math.round(b.fixed * 100) / 100, rare_setaside: Math.round(b.rareSetAside * 100) / 100, committees: Math.round(b.committee * 100) / 100, saving_target: Math.round(b.plannedSaving * 100) / 100, saving_pct: s.profile.saving_pct };
      const { data } = await supabase.auth.getSession();
      const r = await fetch("/api/ai", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token}` }, body: JSON.stringify({ tx, summary }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `AI request failed (${r.status})`);
      setTips(j.tips || []);
    } catch (e) { setErr(errMsg(e)); }
    setBusy(false);
  }
  return (
    <section className="card">
      <h3>Ask AI for savings tips</h3>
      <p className="muted small">Sends your last 3 months of entries — category, shop, amount, date only. Never your notes, names or account. Processed by Groq, not used for training.</p>
      <button className="btn" onClick={ask} disabled={busy || s.tx.length < 5}>{busy ? "Thinking…" : s.tx.length < 5 ? "Log a few expenses first" : tips ? "Ask again" : "Get AI tips"}</button>
      {err && <p className="err">{err}</p>}
      {tips?.map((t, i) => <div key={i} className="tip ai"><b>{t.title}</b><p className="small">{t.detail}</p>{t.save_eur_month ? <p className="small ok">≈ {fmt(t.save_eur_month, "EUR", 0)}/month</p> : null}</div>)}
    </section>
  );
}
