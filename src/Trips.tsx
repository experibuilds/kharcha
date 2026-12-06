import { useMemo, useState } from "react";
import { useStore } from "./App";
import { planRate, tripCapacity, tripInfo } from "./calc";
import { type Cur, type PlanLine, type Trip, addMonths, dateLabel, daysUntil, errMsg, fmt, monthLabel, supabase, toEur, today } from "./lib";
import { Modal } from "./Plans";

const TEMPLATE: PlanLine[] = [
  { label: "Flights", amount: 0, currency: "EUR" },
  { label: "Wedding gift / salami", amount: 0, currency: "PKR" },
  { label: "Gifts for family", amount: 0, currency: "PKR" },
  { label: "Wife", amount: 0, currency: "PKR" },
  { label: "Wedding clothes", amount: 0, currency: "PKR" },
  { label: "Food & outings", amount: 0, currency: "PKR" },
  { label: "Local transport", amount: 0, currency: "PKR" },
  { label: "Buffer (unexpected)", amount: 0, currency: "EUR" },
];

export default function Trips() {
  const s = useStore();
  const [edit, setEdit] = useState<Partial<Trip> | null>(null);
  return (
    <section>
      <div className="row between"><h3>Trips</h3><button className="link" onClick={() => setEdit({})}>+ Plan a trip</button></div>
      {s.trips.length === 0 && <p className="muted card small">Plan a trip's budget line by line (flights, gifts, wedding…), see how much you can spend without hurting your savings, then track what you actually spend.</p>}
      {s.trips.map(t => {
        const i = tripInfo(t, s);
        return (
          <button key={t.id} className="card" onClick={() => setEdit(t)}>
            <div className="row between"><b>✈ {t.name}</b><span className={"pill" + (i.status === "now" ? " ok" : "")}>{i.status === "upcoming" ? `in ${daysUntil(t.start_date)} days` : i.status === "now" ? "Now" : "Done"}</span></div>
            <p className="muted small">{dateLabel(t.start_date)} – {dateLabel(t.end_date)} {t.end_date.slice(0, 4)}</p>
            <div className="bar"><div style={{ width: Math.min(100, i.funded ? i.spent / i.funded * 100 : 0) + "%" }} className={i.spent > i.funded ? "warn" : ""} /></div>
            <p className="small">Planned <b>{fmt(i.planned, "EUR", 0)}</b> · budget <b>{fmt(i.funded, "EUR", 0)}</b> · spent <b>{fmt(i.spent, "EUR", 0)}</b> ({i.count})</p>
            {i.planned > i.funded + 1 && <p className="small err">Plan is {fmt(i.planned - i.funded, "EUR", 0)} more than the budget you funded.</p>}
          </button>
        );
      })}
      {edit && <TripForm t={edit} onClose={() => setEdit(null)} />}
    </section>
  );
}

function TripForm({ t, onClose }: { t: Partial<Trip>; onClose: () => void }) {
  const s = useStore();
  const [name, setName] = useState(t.name || "");
  const [start, setStart] = useState(t.start_date || addMonths(today(), 0));
  const [end, setEnd] = useState(t.end_date || addMonths(today(), 0));
  const [lines, setLines] = useState<{ label: string; amount: string; currency: Cur }[]>(
    (t.plan?.length ? t.plan : TEMPLATE).map(l => ({ label: l.label, amount: l.amount ? String(l.amount) : "", currency: l.currency })));
  const [fm, setFm] = useState(t.id ? String(Math.round((t.from_month_eur || 0) * 100) / 100) : "");
  const [fs, setFs] = useState(t.id ? String(Math.round((t.from_saving_eur || 0) * 100) / 100) : "");
  const [fc, setFc] = useState(t.id ? String(Math.round((t.from_cash_eur || 0) * 100) / 100) : "");
  const [shared, setShared] = useState(!!t.household_id);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [armed, setArmed] = useState(false);
  const h = s.households[0];
  const rate = planRate(s);
  const num = (x: string) => Math.max(0, parseFloat(String(x).replace(",", ".")) || 0);

  const planned = lines.reduce((a, l) => a + toEur(num(l.amount), l.currency, rate), 0);
  const cap = useMemo(() => tripCapacity(s, start, t.id), [s, start, t.id]);
  const funded = num(fm) + num(fs) + num(fc);
  const gap = planned - funded;
  const info = t.id ? tripInfo(t as Trip, s) : null;

  function autoFund() {
    let need = planned;
    const a = Math.min(need, cap.fromMonth); need -= a;
    const c = Math.min(need, cap.cash); need -= c;
    const b = Math.min(need, cap.saving * 0.5); need -= b;
    setFm(String(Math.round((a) * 100) / 100)); setFc(String(Math.round((c) * 100) / 100)); setFs(String(Math.round((b) * 100) / 100));
  }

  async function save() {
    if (!name.trim()) return setErr("Give the trip a name.");
    if (end < start) return setErr("End date is before the start date.");
    setBusy(true); setErr("");
    const row = {
      name: name.trim(), start_date: start, end_date: end,
      plan: lines.filter(l => l.label.trim()).map(l => ({ label: l.label.trim(), amount: num(l.amount), currency: l.currency })),
      from_month_eur: num(fm), from_saving_eur: num(fs), from_cash_eur: num(fc), household_id: shared && h ? h.id : null,
    };
    const { error } = t.id ? await supabase.from("trips").update(row).eq("id", t.id) : await supabase.from("trips").insert(row);
    if (error) { setErr(errMsg(error)); setBusy(false); return; }
    await s.reload(); s.toast("Trip saved"); onClose();
  }
  async function del() {
    if (!armed) { setArmed(true); return; }
    setBusy(true); const { error } = await supabase.from("trips").delete().eq("id", t.id!);
    if (error) { setErr(errMsg(error)); setBusy(false); return; }
    await s.reload(); onClose();
  }

  const verdict = funded <= 0 ? null
    : num(fs) === 0 && num(fc) === 0 ? { cls: "yes", text: "Savings untouched — paid from this month's free money." }
    : num(fs) === 0 ? { cls: "yes", text: `Uses ${fmt(num(fc), "EUR", 0)} of cash you already saved; this month's saving stays on plan.` }
    : { cls: "tight", text: `Cuts this month's saving by ${fmt(num(fs), "EUR", 0)} (of ${fmt(cap.saving, "EUR", 0)})${cap.saving > 0 ? ` — goals slip by about ${Math.max(1, Math.round(num(fs) / cap.saving))} month` : ""}.` };

  return (
    <Modal title={t.id ? "Trip" : "Plan a trip"} onClose={onClose}>
      <form className="form" onSubmit={e => { e.preventDefault(); save(); }}>
        <label>Trip name<input value={name} onChange={e => setName(e.target.value)} placeholder="Pakistan — brother's wedding" maxLength={60} autoFocus={!t.id} /></label>
        <div className="grid2">
          <label>From<input type="date" value={start} onChange={e => { setStart(e.target.value); if (end < e.target.value) setEnd(e.target.value); }} /></label>
          <label>To<input type="date" value={end} min={start} onChange={e => setEnd(e.target.value)} /></label>
        </div>

        {info && (
          <div className="note">
            Spent so far: <b>{fmt(info.spent, "EUR", 0)}</b> of {fmt(info.funded, "EUR", 0)} ({info.count} entries) · <b className={info.left < 0 ? "err" : ""}>{fmt(info.left, "EUR", 0)} left</b>
            {Object.keys(info.byLine).length > 0 && <div className="small muted">{Object.entries(info.byLine).sort((a, b) => b[1] - a[1]).map(([c, v]) => `${c} ${fmt(v, "EUR", 0)}`).join(" · ")}</div>}
            <button type="button" className="link" onClick={() => { onClose(); s.openAdd({ spent_on: today() >= start && today() <= end ? today() : start }); }}>+ Add a trip expense</button>
          </div>
        )}

        <h3>Plan</h3>
        <div className="plan-lines">
          {lines.map((l, i) => (
            <div key={i} className="plan-line">
              <input value={l.label} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} aria-label="What" />
              <input inputMode="decimal" value={l.amount} placeholder="0" onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, amount: e.target.value } : x))} aria-label="Amount" />
              <button type="button" className="cur small" onClick={() => setLines(lines.map((x, j) => j === i ? { ...x, currency: x.currency === "EUR" ? "PKR" : "EUR" } : x))}>{l.currency === "EUR" ? "€" : "Rs"}</button>
              <button type="button" className="icon-btn" aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
          <button type="button" className="link" onClick={() => setLines([...lines, { label: "", amount: "", currency: "PKR" }])}>+ Add line</button>
        </div>
        <p className="small">Planned total: <b>{fmt(planned, "EUR", 0)}</b> <span className="muted">(Rs at {rate.toFixed(1)} {s.transfers.length ? "— your latest transfer" : s.profile.my_rate ? "— your fallback rate" : "— market rate"})</span></p>

        <h3>How much can you spend?</h3>
        <table className="plan small"><tbody>
          <tr><td>Free money {cap.months === 0 ? `left this month` : `by ${monthLabel(start)}`} <span className="muted">(no savings touched)</span></td><td>{fmt(cap.fromMonth, "EUR", 0)}</td></tr>
          <tr><td>Cash already saved <span className="muted">(Settings)</span></td><td>{fmt(cap.cash, "EUR", 0)}</td></tr>
          <tr><td>This month's planned saving</td><td>{fmt(cap.saving, "EUR", 0)}</td></tr>
          <tr className="total"><td>Comfortable trip budget</td><td className="ok">{fmt(cap.fromMonth + cap.cash, "EUR", 0)}</td></tr>
          <tr><td>Stretch (also half this month's saving)</td><td>{fmt(cap.fromMonth + cap.cash + cap.saving / 2, "EUR", 0)}</td></tr>
        </tbody></table>
        {cap.cash === 0 && <p className="muted small">Tip: set "Free cash right now" in Settings to include money you already have.</p>}

        <h3>Fund the trip</h3>
        <div className="grid2">
          <label>From free money (max {fmt(cap.fromMonth, "EUR", 0)})<input inputMode="decimal" value={fm} onChange={e => setFm(e.target.value)} placeholder="0" /></label>
          <label>From saved cash (max {fmt(cap.cash, "EUR", 0)})<input inputMode="decimal" value={fc} onChange={e => setFc(e.target.value)} placeholder="0" /></label>
          <label className="span2">From this month's saving (max {fmt(cap.saving, "EUR", 0)})<input inputMode="decimal" value={fs} onChange={e => setFs(e.target.value)} placeholder="0" /></label>
        </div>
        {planned > 0 && <button type="button" className="btn small" onClick={autoFund}>Fund it the gentlest way</button>}
        <p className="small">Trip budget: <b>{fmt(funded, "EUR", 0)}</b>{planned > 0 && (gap > 1 ? <span className="err"> · {fmt(gap, "EUR", 0)} short of the plan — trim the plan or add funding</span> : <span className="ok"> · plan covered ✓</span>)}</p>
        {num(fm) > cap.fromMonth + 1 && <p className="small err">That's more free money than you have — the rest would come out of savings.</p>}
        {verdict && <div className={"verdict " + verdict.cls}><p className="small">{verdict.text}</p></div>}

        {h && <label className="toggle"><input type="checkbox" checked={shared} onChange={e => setShared(e.target.checked)} /><span>Shared household trip</span></label>}
        {err && <p className="err">{err}</p>}
        <div className="row gap">
          {t.id && <button type="button" className={"btn" + (armed ? " danger" : "")} onClick={del} disabled={busy}>{armed ? "Tap again" : "Delete"}</button>}
          <button className="btn primary grow" disabled={busy}>{busy ? "Saving…" : "Save trip"}</button>
        </div>
        <p className="muted small">While the trip runs, new expenses in its dates are tagged to it automatically. Trip spending doesn't eat your normal monthly budget — only the amounts you funded above do.</p>
      </form>
    </Modal>
  );
}
