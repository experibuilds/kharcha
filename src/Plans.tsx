import { useState, type ReactNode } from "react";
import { useStore } from "./App";
import { committeeInfo, goalsInfo } from "./calc";
import {
  type Committee, type Cur, type Goal, type Kind, type Recurring, EXPENSE_CATS, INCOME_CATS, addMonths, dateLabel,
  errMsg, firstOfMonth, fmt, monthLabel, monthsBetween, supabase, toEur, today,
} from "./lib";

type Seg = "bills" | "committees" | "goals";

export default function Plans() {
  const [seg, setSeg] = useState<Seg>(() => (localStorage.getItem("plansSeg") as Seg) || "bills");
  const set = (x: Seg) => { setSeg(x); localStorage.setItem("plansSeg", x); };
  return (
    <>
      <header className="top"><h1>Plans</h1></header>
      <div className="seg wide">
        <button className={seg === "bills" ? "on" : ""} onClick={() => set("bills")}>Bills & income</button>
        <button className={seg === "committees" ? "on" : ""} onClick={() => set("committees")}>Committees</button>
        <button className={seg === "goals" ? "on" : ""} onClick={() => set("goals")}>Savings</button>
      </div>
      {seg === "bills" && <Bills />}
      {seg === "committees" && <Committees />}
      {seg === "goals" && <Goals />}
    </>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="sheet-bg" onClick={onClose}>
      <div className="sheet" onClick={e => e.stopPropagation()}>
        <div className="sheet-head"><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close">✕</button></div>
        {children}
      </div>
    </div>
  );
}

// ================= Bills & income =================
function Bills() {
  const s = useStore();
  const [edit, setEdit] = useState<Partial<Recurring> | null>(null);
  const groups: { title: string; hint: string; items: Recurring[] }[] = [
    { title: "Income", hint: "Salary and other regular money in", items: s.recurring.filter(r => r.kind === "income") },
    { title: "Every month", hint: "Rent, phone, gym, subscriptions…", items: s.recurring.filter(r => r.kind === "expense" && r.every_months === 1) },
    { title: "Rare costs", hint: "Yearly insurance, car service… spread into a monthly set-aside", items: s.recurring.filter(r => r.kind === "expense" && r.every_months > 1) },
  ];
  return (
    <>
      {groups.map(g => (
        <section key={g.title}>
          <div className="row between">
            <h3>{g.title}</h3>
            <button className="link" onClick={() => setEdit({ kind: g.title === "Income" ? "income" : "expense", every_months: g.title === "Rare costs" ? 12 : 1 })}>+ Add</button>
          </div>
          {g.items.length === 0 ? <p className="muted card small">{g.hint}</p> : (
            <div className="card list">
              {g.items.map(r => {
                const eur = toEur(r.amount, r.currency, s.rate);
                return (
                  <button key={r.id} className={"tx" + (r.active ? "" : " faded")} onClick={() => setEdit(r)}>
                    <span className="grow">
                      <b>{r.name}{r.household_id ? " · shared" : ""}</b>
                      <small className="muted">{r.category} · next {dateLabel(r.next_due)}{r.every_months > 1 ? ` · every ${r.every_months} months` : ""}{r.active ? "" : " · paused"}</small>
                    </span>
                    <span className="amt">
                      {fmt(r.amount, r.currency)}
                      {r.every_months > 1 ? <small className="muted">{fmt(eur / r.every_months, "EUR", 0)}/mo set aside</small> : r.currency === "PKR" ? <small className="muted">{fmt(eur, "EUR", 0)}</small> : null}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      ))}
      {edit && <RecurringForm r={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function RecurringForm({ r, onClose }: { r: Partial<Recurring>; onClose: () => void }) {
  const s = useStore();
  const [f, setF] = useState({
    kind: (r.kind || "expense") as Kind, name: r.name || "", amount: r.amount ? String(r.amount) : "", currency: (r.currency || "EUR") as Cur,
    category: r.category || (r.kind === "income" ? "Salary" : r.every_months && r.every_months > 1 ? "Insurance" : "Rent"),
    every_months: r.every_months || 1, next_due: r.next_due || today(), remind_days: r.remind_days ?? 3, active: r.active ?? true,
    shared: !!r.household_id,
  });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [armed, setArmed] = useState(false);
  const up = (k: keyof typeof f, v: unknown) => setF({ ...f, [k]: v });
  const cats = f.kind === "income" ? INCOME_CATS : EXPENSE_CATS;
  const h = s.households[0];

  async function save() {
    const amount = parseFloat(f.amount.replace(",", "."));
    if (!f.name.trim() || !(amount > 0)) { setErr("Name and amount are needed."); return; }
    setBusy(true); setErr("");
    const row = { kind: f.kind, name: f.name.trim(), amount, currency: f.currency, category: f.category, every_months: f.every_months,
      next_due: f.next_due, remind_days: f.remind_days, active: f.active, household_id: f.shared && h ? h.id : null };
    const { error } = r.id ? await supabase.from("recurring").update(row).eq("id", r.id) : await supabase.from("recurring").insert(row);
    if (error) { setErr(errMsg(error)); setBusy(false); return; }
    await s.reload(); s.toast("Saved"); onClose();
  }
  async function del() {
    if (!armed) { setArmed(true); return; }
    setBusy(true); const { error } = await supabase.from("recurring").delete().eq("id", r.id!);
    if (error) { setErr(errMsg(error)); setBusy(false); return; }
    await s.reload(); onClose();
  }
  const amt = parseFloat(f.amount.replace(",", ".")) || 0;
  return (
    <Modal title={r.id ? "Edit" : f.kind === "income" ? "Add income" : f.every_months > 1 ? "Add rare cost" : "Add monthly bill"} onClose={onClose}>
      <form className="form" onSubmit={e => { e.preventDefault(); save(); }}>
        <label>Name<input value={f.name} onChange={e => up("name", e.target.value)} placeholder={f.kind === "income" ? "Salary" : "e.g. Car insurance"} autoFocus maxLength={60} /></label>
        <div className="grid2">
          <label>Amount<input inputMode="decimal" value={f.amount} onChange={e => up("amount", e.target.value)} placeholder="0" /></label>
          <label>Currency<select value={f.currency} onChange={e => up("currency", e.target.value)}><option>EUR</option><option>PKR</option></select></label>
          <label>How often<select value={f.every_months} onChange={e => up("every_months", Number(e.target.value))}>
            <option value={1}>Every month</option><option value={2}>Every 2 months</option><option value={3}>Every 3 months</option>
            <option value={6}>Every 6 months</option><option value={12}>Every year</option><option value={24}>Every 2 years</option>
          </select></label>
          <label>{f.kind === "income" ? "Next payday" : "Next due"}<input type="date" value={f.next_due} onChange={e => up("next_due", e.target.value || today())} /></label>
          <label>Category<select value={f.category} onChange={e => up("category", e.target.value)}>{cats.map(c => <option key={c}>{c}</option>)}</select></label>
          <label>Remind me<select value={f.remind_days} onChange={e => up("remind_days", Number(e.target.value))}>
            {[0, 1, 3, 7, 14, 30].map(d => <option key={d} value={d}>{d === 0 ? "On the day" : `${d} day${d > 1 ? "s" : ""} before`}</option>)}
          </select></label>
        </div>
        {f.every_months > 1 && amt > 0 && <p className="note">Set aside <b>{fmt(toEur(amt, f.currency, s.rate) / f.every_months, "EUR")}</b> every month so it's ready when due.</p>}
        {h && <label className="toggle"><input type="checkbox" checked={f.shared} onChange={e => up("shared", e.target.checked)} /><span>Shared household</span></label>}
        {r.id && <label className="toggle"><input type="checkbox" checked={f.active} onChange={e => up("active", e.target.checked)} /><span>Active</span></label>}
        {err && <p className="err">{err}</p>}
        <div className="row gap">
          {r.id && <button type="button" className={"btn" + (armed ? " danger" : "")} onClick={del} disabled={busy}>{armed ? "Tap again" : "Delete"}</button>}
          <button className="btn primary grow" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Modal>
  );
}

// ================= Committees =================
function Committees() {
  const s = useStore();
  const [edit, setEdit] = useState<Partial<Committee> | null>(null);
  return (
    <section>
      <div className="row between"><h3>Your committees</h3><button className="link" onClick={() => setEdit({})}>+ Add</button></div>
      {s.committees.length === 0 && <p className="muted card small">Rotating savings pots: everyone pays monthly, one member takes the full pot each round. Add each one to track payments and your payout month.</p>}
      {s.committees.map(c => {
        const i = committeeInfo(c, s.payments, s.rate);
        const goal = s.goals.find(g => g.id === c.goal_id);
        return (
          <button key={c.id} className="card committee" onClick={() => setEdit(c)}>
            <div className="row between"><b>{c.name}</b><span className={"pill" + (i.finished ? "" : i.paidThisMonth ? " ok" : i.active ? " warn" : "")}>
              {i.finished ? "Finished" : !i.active ? `Starts ${monthLabel(c.start_month)}` : i.paidThisMonth ? "Paid this month" : "Not paid yet"}
            </span></div>
            <p className="muted small">{fmt(c.monthly_amount, c.currency)}/month · {c.members} members · {monthLabel(c.start_month)}–{monthLabel(i.end)}</p>
            <div className="dots" aria-label={`Round ${Math.min(i.round, c.members)} of ${c.members}`}>
              {Array.from({ length: c.members }, (_, k) => {
                const m = addMonths(c.start_month, k);
                const isPayout = m.slice(0, 7) === c.payout_month.slice(0, 7);
                const paid = s.payments.some(p => p.committee_id === c.id && p.month.slice(0, 7) === m.slice(0, 7));
                return <span key={k} title={monthLabel(m)} className={"dot" + (paid ? " paid" : "") + (isPayout ? " payout" : "") + (m.slice(0, 7) === today().slice(0, 7) ? " now" : "")} />;
              })}
            </div>
            <p className="small">
              {i.received ? <>You received your pot of <b>{fmt(i.pot, c.currency)}</b> in {monthLabel(c.payout_month)}.</>
                : <>Your payout: <b>{fmt(i.pot, c.currency)}</b> ({fmt(i.potEur, "EUR", 0)}) in <b>{monthLabel(c.payout_month, true)}</b>{i.monthsToPayout === 0 ? " — this month!" : ` · ${i.monthsToPayout} month${i.monthsToPayout > 1 ? "s" : ""} away`}</>}
              {goal && <> · counts toward <b>{goal.name}</b></>}
            </p>
            <p className="muted small">Paid {i.paidCount} of {c.members} · due day {c.due_day}</p>
          </button>
        );
      })}
      {s.committees.length > 0 && <p className="muted small legend"><span className="dot paid" /> paid <span className="dot payout" /> your payout <span className="dot now" /> this month</p>}
      {edit && <CommitteeForm c={edit} onClose={() => setEdit(null)} />}
    </section>
  );
}

function CommitteeForm({ c, onClose }: { c: Partial<Committee>; onClose: () => void }) {
  const s = useStore();
  const [f, setF] = useState({
    name: c.name || "", monthly_amount: c.monthly_amount ? String(c.monthly_amount) : "", currency: (c.currency || "PKR") as Cur,
    members: c.members ? String(c.members) : "10", member_names: c.member_names || "", start_month: (c.start_month || firstOfMonth(today())).slice(0, 7),
    payout_month: (c.payout_month || firstOfMonth(today())).slice(0, 7), due_day: c.due_day || 1, goal_id: c.goal_id || "",
    paidBefore: true,
  });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [armed, setArmed] = useState(false);
  const up = (k: keyof typeof f, v: unknown) => setF({ ...f, [k]: v });
  const members = parseInt(f.members) || 0;
  const amount = parseFloat(f.monthly_amount.replace(",", ".")) || 0;
  const end = f.start_month && members ? addMonths(f.start_month + "-01", members - 1) : "";

  async function save() {
    if (!f.name.trim() || !(amount > 0) || members < 2) { setErr("Name, amount and at least 2 members are needed."); return; }
    const start = f.start_month + "-01", payout = f.payout_month + "-01";
    if (payout < start || payout > end) { setErr(`Payout month must be between ${monthLabel(start)} and ${monthLabel(end)}.`); return; }
    setBusy(true); setErr("");
    const row = { name: f.name.trim(), monthly_amount: amount, currency: f.currency, members, member_names: f.member_names.trim() || null,
      start_month: start, payout_month: payout, due_day: f.due_day, goal_id: f.goal_id || null };
    const res = c.id ? await supabase.from("committees").update(row).eq("id", c.id).select().single() : await supabase.from("committees").insert(row).select().single();
    if (res.error) { setErr(errMsg(res.error)); setBusy(false); return; }
    // new committee that already started: mark past months as paid
    if (!c.id && f.paidBefore) {
      const months = Math.min(monthsBetween(start, firstOfMonth(today())), members);
      const rows = Array.from({ length: Math.max(0, months) }, (_, k) => ({ committee_id: res.data.id, month: addMonths(start, k) }));
      if (rows.length) await supabase.from("committee_payments").insert(rows);
    }
    await s.reload(); s.toast("Saved"); onClose();
  }
  async function del() {
    if (!armed) { setArmed(true); return; }
    setBusy(true); const { error } = await supabase.from("committees").delete().eq("id", c.id!);
    if (error) { setErr(errMsg(error)); setBusy(false); return; }
    await s.reload(); onClose();
  }
  const started = f.start_month < today().slice(0, 7);
  return (
    <Modal title={c.id ? "Edit committee" : "Add committee"} onClose={onClose}>
      <form className="form" onSubmit={e => { e.preventDefault(); save(); }}>
        <label>Name<input value={f.name} onChange={e => up("name", e.target.value)} placeholder="e.g. Family committee" autoFocus maxLength={60} /></label>
        <div className="grid2">
          <label>Monthly payment<input inputMode="decimal" value={f.monthly_amount} onChange={e => up("monthly_amount", e.target.value)} placeholder="20000" /></label>
          <label>Currency<select value={f.currency} onChange={e => up("currency", e.target.value)}><option>PKR</option><option>EUR</option></select></label>
          <label>Members (= months)<input inputMode="numeric" value={f.members} onChange={e => up("members", e.target.value.replace(/\D/g, ""))} /></label>
          <label>Pay by day<input type="number" min={1} max={28} value={f.due_day} onChange={e => up("due_day", Math.min(28, Math.max(1, Number(e.target.value) || 1)))} /></label>
          <label>First month<input type="month" value={f.start_month} onChange={e => up("start_month", e.target.value)} /></label>
          <label>My payout month<input type="month" value={f.payout_month} min={f.start_month} max={end.slice(0, 7)} onChange={e => up("payout_month", e.target.value)} /></label>
        </div>
        <label>Member names (optional)<input value={f.member_names} onChange={e => up("member_names", e.target.value)} placeholder="Ammi, Sara, Bilal…" /></label>
        <label>Count my payout toward<select value={f.goal_id} onChange={e => up("goal_id", e.target.value)}>
          <option value="">— nothing —</option>{s.goals.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select></label>
        {!c.id && started && <label className="toggle"><input type="checkbox" checked={f.paidBefore} onChange={e => up("paidBefore", e.target.checked)} /><span>I've paid every month so far</span></label>}
        {amount > 0 && members > 1 && <p className="note">Pot: <b>{fmt(amount * members, f.currency)}</b> ≈ {fmt(toEur(amount * members, f.currency, s.rate), "EUR", 0)} · runs until {end && monthLabel(end, true)}</p>}
        {err && <p className="err">{err}</p>}
        <div className="row gap">
          {c.id && <button type="button" className={"btn" + (armed ? " danger" : "")} onClick={del} disabled={busy}>{armed ? "Tap again" : "Delete"}</button>}
          <button className="btn primary grow" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Modal>
  );
}

// ================= Savings =================
function Goals() {
  const s = useStore();
  const [edit, setEdit] = useState<Partial<Goal> | null>(null);
  const [addTo, setAddTo] = useState<Goal | null>(null);
  const info = goalsInfo(s);
  const hasEmergency = s.goals.some(g => g.kind === "emergency");
  return (
    <section>
      <div className="card">
        <div className="row between"><b>Monthly saving</b><span className="pill">{s.profile.saving_pct}% of income</span></div>
        <p className="muted small">Change in Settings. Your goals below need {fmt(info.reduce((a, x) => a + x.perMonth, 0), "EUR", 0)}/month — the higher of the two is reserved before "safe to spend".</p>
      </div>
      {!hasEmergency && (
        <button className="card add-card" onClick={async () => {
          const { error } = await supabase.from("goals").insert({ kind: "emergency", name: "Emergency fund" });
          if (error) s.toast(errMsg(error)); else { await s.reload(); s.toast("Emergency fund added"); }
        }}>+ Add an emergency fund ({s.profile.emergency_months} months of expenses)</button>
      )}
      <div className="row between"><h3>Goals</h3><button className="link" onClick={() => setEdit({ kind: "goal" })}>+ Add goal</button></div>
      {info.length === 0 && <p className="muted card small">e.g. "Trip to Pakistan — 3,000 € by June". The app works out how much to save each month.</p>}
      {info.map(x => (
        <div key={x.g.id} className="card goal">
          <div className="row between">
            <button className="link strong" onClick={() => setEdit(x.g)}>{x.g.name}{x.g.household_id ? " · shared" : ""}</button>
            <span className="muted small">{x.g.target_date ? `by ${monthLabel(x.g.target_date)}` : x.g.kind === "emergency" ? `${s.profile.emergency_months} months` : ""}</span>
          </div>
          <div className="bar"><div style={{ width: x.pct * 100 + "%" }} /></div>
          <p className="small">
            <b>{fmt(x.g.saved_eur, "EUR", 0)}</b> saved{x.incoming > 0 && <> + {fmt(x.incoming, "EUR", 0)} from committee</>} of {fmt(x.target, "EUR", 0)}
            {x.remaining > 0 ? <> · save <b>{fmt(x.perMonth, "EUR", 0)}/month</b></> : <> · <b className="ok">on track ✓</b></>}
          </p>
          {x.g.kind === "emergency" && x.target === 0 && <p className="muted small">Add your bills and some spending first — the target is {s.profile.emergency_months}× your monthly expenses.</p>}
          <div className="row gap"><button className="btn small" onClick={() => setAddTo(x.g)}>Add / withdraw money</button></div>
        </div>
      ))}
      {edit && <GoalForm g={edit} onClose={() => setEdit(null)} />}
      {addTo && <MoneyForm g={addTo} onClose={() => setAddTo(null)} />}
    </section>
  );
}

function GoalForm({ g, onClose }: { g: Partial<Goal>; onClose: () => void }) {
  const s = useStore();
  const [f, setF] = useState({ name: g.name || "", target: g.target_amount ? String(g.target_amount) : "", date: g.target_date || addMonths(today(), 6), saved: g.saved_eur ? String(g.saved_eur) : "", shared: !!g.household_id });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [armed, setArmed] = useState(false);
  const emergency = g.kind === "emergency";
  const up = (k: keyof typeof f, v: unknown) => setF({ ...f, [k]: v });
  const h = s.households[0];
  async function save() {
    const target = parseFloat(f.target.replace(",", "."));
    if (!f.name.trim() || (!emergency && !(target > 0))) { setErr("Name and target are needed."); return; }
    setBusy(true);
    const row = { name: f.name.trim(), target_amount: emergency ? null : target, target_date: emergency ? null : f.date, saved_eur: parseFloat(f.saved.replace(",", ".")) || 0, household_id: f.shared && h ? h.id : null };
    const { error } = g.id ? await supabase.from("goals").update(row).eq("id", g.id) : await supabase.from("goals").insert({ ...row, kind: "goal" });
    if (error) { setErr(errMsg(error)); setBusy(false); return; }
    await s.reload(); s.toast("Saved"); onClose();
  }
  async function del() {
    if (!armed) { setArmed(true); return; }
    setBusy(true); const { error } = await supabase.from("goals").delete().eq("id", g.id!);
    if (error) { setErr(errMsg(error)); setBusy(false); return; }
    await s.reload(); onClose();
  }
  return (
    <Modal title={g.id ? "Edit goal" : "New goal"} onClose={onClose}>
      <form className="form" onSubmit={e => { e.preventDefault(); save(); }}>
        <label>Name<input value={f.name} onChange={e => up("name", e.target.value)} placeholder="e.g. Trip to Lahore" autoFocus maxLength={60} /></label>
        {!emergency && <div className="grid2">
          <label>Target (€)<input inputMode="decimal" value={f.target} onChange={e => up("target", e.target.value)} placeholder="3000" /></label>
          <label>By<input type="date" value={f.date} min={today()} onChange={e => up("date", e.target.value)} /></label>
        </div>}
        <label>Already saved (€)<input inputMode="decimal" value={f.saved} onChange={e => up("saved", e.target.value)} placeholder="0" /></label>
        {h && <label className="toggle"><input type="checkbox" checked={f.shared} onChange={e => up("shared", e.target.checked)} /><span>Shared household goal</span></label>}
        {err && <p className="err">{err}</p>}
        <div className="row gap">
          {g.id && <button type="button" className={"btn" + (armed ? " danger" : "")} onClick={del} disabled={busy}>{armed ? "Tap again" : "Delete"}</button>}
          <button className="btn primary grow" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Modal>
  );
}

function MoneyForm({ g, onClose }: { g: Goal; onClose: () => void }) {
  const s = useStore();
  const [amt, setAmt] = useState(""); const [busy, setBusy] = useState(false);
  async function apply(sign: 1 | -1) {
    const n = parseFloat(amt.replace(",", ".")); if (!(n > 0)) return;
    setBusy(true);
    const { error } = await supabase.from("goals").update({ saved_eur: Math.max(0, g.saved_eur + sign * n) }).eq("id", g.id);
    if (error) { s.toast(errMsg(error)); setBusy(false); return; }
    await s.reload(); s.toast(sign > 0 ? `Added ${fmt(n)}` : `Withdrew ${fmt(n)}`); onClose();
  }
  return (
    <Modal title={g.name} onClose={onClose}>
      <p className="muted small">Saved so far: {fmt(g.saved_eur)}</p>
      <div className="amount-row"><span className="cur">€</span><input className="amount" inputMode="decimal" autoFocus value={amt} onChange={e => setAmt(e.target.value)} placeholder="0" /></div>
      <div className="row gap">
        <button className="btn grow" disabled={busy} onClick={() => apply(-1)}>Withdraw</button>
        <button className="btn primary grow" disabled={busy} onClick={() => apply(1)}>Add</button>
      </div>
    </Modal>
  );
}
