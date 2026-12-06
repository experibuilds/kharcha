import { useEffect, useState, type ReactNode } from "react";
import { useStore } from "./App";
import { committeeInfo, currentCycle, cycleKey, goalsInfo, labelOfPayday, isOneTime, monthlyShare, planRate, rateFor } from "./calc";
import Trips from "./Trips";
import { logBillPayment } from "./Home";
import {
  type Committee, type Cur, type Goal, type Kind, type Recurring, addMonths, catList, dateLabel,
  coveredMonths, errMsg, firstOfMonth, fmt, monthLabel, monthsBetween, parse, pkrPerEur, txMonth, supabase, toEur, today,
} from "./lib";

type Seg = "bills" | "committees" | "goals" | "trips";

export default function Plans() {
  const [seg, setSeg] = useState<Seg>(() => (localStorage.getItem("plansSeg") as Seg) || "bills");
  const set = (x: Seg) => { setSeg(x); localStorage.setItem("plansSeg", x); };
  return (
    <>
      <header className="top"><h1>Plans</h1></header>
      <div className="seg wide">
        <button className={seg === "bills" ? "on" : ""} onClick={() => set("bills")}>Bills</button>
        <button className={seg === "committees" ? "on" : ""} onClick={() => set("committees")}>Committee</button>
        <button className={seg === "goals" ? "on" : ""} onClick={() => set("goals")}>Savings</button>
        <button className={seg === "trips" ? "on" : ""} onClick={() => set("trips")}>Trips</button>
      </div>
      {seg === "bills" && <Bills />}
      {seg === "committees" && <Committees />}
      {seg === "goals" && <Goals />}
      {seg === "trips" && <Trips />}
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
    { title: "Rare & one-time costs", hint: "Yearly insurance, car service, a one-time purchase… spread into a monthly set-aside", items: s.recurring.filter(r => r.kind === "expense" && r.every_months !== 1 && !(isOneTime(r) && !r.active)) },
  ];
  const done = s.recurring.filter(r => r.kind === "expense" && isOneTime(r) && !r.active);
  const partner = s.profile.partner_label || "Wife";
  const hasPartnerBills = s.recurring.some(r => r.category.startsWith(partner + " · "));
  return (
    <>
      {groups.map(g => (
        <section key={g.title}>
          <div className="row between">
            <h3>{g.title}</h3>
            <button className="link" onClick={() => setEdit({ kind: g.title === "Income" ? "income" : "expense", every_months: g.title.startsWith("Rare") ? 12 : 1 })}>+ Add</button>
          </div>
          {g.title === "Every month" && !hasPartnerBills && <PartnerSetup />}
          {g.items.length === 0 ? <p className="muted card small">{g.hint}</p> : (
            <div className="card list">
              {g.items.map(r => {
                const eur = toEur(r.amount, r.currency, planRate(s));
                return (
                  <button key={r.id} className={"tx" + (r.active ? "" : " faded")} onClick={() => setEdit(r)}>
                    <span className="grow">
                      <b>{r.name}{r.household_id ? " · shared" : ""}</b>
                      <small className="muted">{r.category} · {isOneTime(r) ? "one-time, due" : "next"} {dateLabel(r.next_due)}{r.every_months > 1 ? ` · every ${r.every_months} months` : ""}{r.active ? "" : isOneTime(r) ? " · paid" : " · paused"}</small>
                    </span>
                    <span className="amt">
                      {fmt(r.amount, r.currency)}
                      {r.share_back > 0 && <small className="muted">your share {fmt(r.amount - r.share_back, r.currency)}</small>}
                      {isOneTime(r) && r.active && r.next_due < today() ? <small className="err">overdue — mark it paid</small> : r.every_months !== 1 && r.active ? <small className="muted">{fmt(monthlyShare(r, s), "EUR", 0)}/mo set aside</small> : r.currency === "PKR" ? <small className="muted">{fmt(eur, "EUR", 0)}</small> : null}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      ))}
      {done.length > 0 && (
        <details className="section">
          <summary className="muted small">Paid one-time costs ({done.length})</summary>
          <div className="card list">
            {done.map(r => (
              <button key={r.id} className="tx faded" onClick={() => setEdit(r)}>
                <span className="grow"><b>{r.name}</b><small className="muted">{r.category} · paid</small></span>
                <span className="amt">{fmt(r.amount, r.currency)}</span>
              </button>
            ))}
          </div>
        </details>
      )}
      {edit && <RecurringForm r={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function RecurringForm({ r, onClose }: { r: Partial<Recurring>; onClose: () => void }) {
  const s = useStore();
  const [f, setF] = useState({
    kind: (r.kind || "expense") as Kind, name: r.name || "", amount: r.amount ? String(r.amount) : "", currency: (r.currency || "EUR") as Cur,
    category: r.category || (r.kind === "income" ? "Salary" : r.every_months && r.every_months > 1 ? "Insurance" : "Rent"),
    every_months: r.every_months ?? 1, next_due: r.next_due || today(), remind_days: r.remind_days ?? 3, active: r.active ?? true,
    shared: !!r.household_id,
    split: (r.share_back || 0) > 0, people: r.share_with || "", each: r.share_back && r.share_with ? String(Math.round(r.share_back / r.share_with.split(",").filter(x => x.trim()).length * 100) / 100) : r.share_back ? String(r.share_back) : "",
  });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [armed, setArmed] = useState(false);
  const up = (k: keyof typeof f, v: unknown) => setF({ ...f, [k]: v });
  const cats = catList(f.kind, s.profile, s.categories);
  const h = s.households[0];

  async function save() {
    const amount = parseFloat(f.amount.replace(",", "."));
    if (!f.name.trim() || !(amount > 0)) { setErr("Name and amount are needed."); return; }
    setBusy(true); setErr("");
    const names = f.people.split(",").map(x => x.trim()).filter(Boolean);
    const each = parseFloat(f.each.replace(",", ".")) || 0;
    const shareBack = f.kind === "expense" && f.split ? Math.round(each * Math.max(1, names.length) * 100) / 100 : 0;
    if (shareBack >= amount) { setErr("What others pay back must be less than the full amount."); return; }
    const row = { kind: f.kind, name: f.name.trim(), amount, currency: f.currency, category: f.category, every_months: f.every_months,
      next_due: f.next_due, remind_days: f.remind_days, active: f.active, household_id: f.shared && h ? h.id : null,
      share_back: shareBack, share_with: shareBack ? names.join(", ") || null : null };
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
        <label>Name<input value={f.name} onChange={e => up("name", e.target.value)} placeholder={f.kind === "income" ? "e.g. Salary" : f.every_months === 1 ? "e.g. Rent, phone, gym" : f.every_months === 0 ? "e.g. New laptop, wedding gift" : "e.g. Car insurance"} autoFocus maxLength={60} /></label>
        <div className="grid2">
          <label>Amount<input inputMode="decimal" value={f.amount} onChange={e => up("amount", e.target.value)} placeholder="0" /></label>
          <label>Currency<select value={f.currency} onChange={e => up("currency", e.target.value)}><option>EUR</option><option>PKR</option></select></label>
          <label>How often<select value={f.every_months} onChange={e => up("every_months", Number(e.target.value))}>
            {f.kind === "expense" && <option value={0}>One time only</option>}
            <option value={1}>Every month</option><option value={2}>Every 2 months</option><option value={3}>Every 3 months</option>
            <option value={6}>Every 6 months</option><option value={12}>Every year</option><option value={24}>Every 2 years</option>
          </select></label>
          <label>{f.kind === "income" ? "Expected next salary (approx.)" : f.every_months === 0 ? "Due on" : "Next due"}<input type="date" value={f.next_due} onChange={e => up("next_due", e.target.value || today())} /></label>
          <label>Category<select value={f.category} onChange={e => up("category", e.target.value)}>{cats.map(c => <option key={c}>{c}</option>)}</select></label>
          <label>Remind me<select value={f.remind_days} onChange={e => up("remind_days", Number(e.target.value))}>
            {[0, 1, 3, 7, 14, 30].map(d => <option key={d} value={d}>{d === 0 ? "On the day" : `${d} day${d > 1 ? "s" : ""} before`}</option>)}
          </select></label>
        </div>
        {f.every_months > 1 && amt > 0 && <p className="note">Set aside <b>{fmt(toEur(amt, f.currency, planRate(s)) / f.every_months, "EUR")}</b> every month so it's ready when due.</p>}
        {f.every_months === 0 && amt > 0 && (() => { const m = Math.max(1, monthsBetween(today(), f.next_due) + 1); return <p className="note">One-time: set aside <b>{fmt(toEur(amt, f.currency, planRate(s)) / m, "EUR")}</b>/month for {m} month{m > 1 ? "s" : ""}. Mark it paid on Home when it's done.</p>; })()}
        {f.kind === "expense" && <label className="toggle"><input type="checkbox" checked={f.split} onChange={e => up("split", e.target.checked)} /><span>Others pay me back part of it (e.g. flatmates)</span></label>}
        {f.kind === "expense" && f.split && (() => {
          const names = f.people.split(",").map(x => x.trim()).filter(Boolean);
          const each = parseFloat(f.each.replace(",", ".")) || 0;
          const back = each * Math.max(1, names.length);
          return <>
            <div className="grid2">
              <label>Who (comma separated)<input value={f.people} onChange={e => up("people", e.target.value)} placeholder="Ali, Jonas" /></label>
              <label>Each pays back<input inputMode="decimal" value={f.each} onChange={e => up("each", e.target.value)} placeholder="263.33" /></label>
            </div>
            {amt > 0 && each > 0 && <p className="note">You pay {fmt(amt, f.currency)}, get back {fmt(back, f.currency)} → <b>your share {fmt(amt - back, f.currency)}</b>. When you mark it paid, each person shows under "Owed to you" until you tick Received.</p>}
          </>;
        })()}
        {h && <label className="toggle"><input type="checkbox" checked={f.shared} onChange={e => up("shared", e.target.checked)} /><span>Shared household</span></label>}
        {r.id && <LogPayment r={r as Recurring} />}
        {r.id && <label className="toggle"><input type="checkbox" checked={f.active} onChange={e => up("active", e.target.checked)} /><span>{f.every_months === 0 ? "Still to pay" : "Active"}</span></label>}
        {err && <p className="err">{err}</p>}
        <div className="row gap">
          {r.id && <button type="button" className={"btn" + (armed ? " danger" : "")} onClick={del} disabled={busy}>{armed ? "Tap again" : "Delete"}</button>}
          <button className="btn primary grow" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Modal>
  );
}

function LogPayment({ r }: { r: Recurring }) {
  const s = useStore();
  const [date, setDate] = useState(today());
  const [sel, setSel] = useState<string[]>([r.kind === "income" ? labelOfPayday(today()) : currentCycle(s)]);
  const [each, setEach] = useState(String(r.amount));
  const [rateTxt, setRateTxt] = useState("");
  const [market, setMarket] = useState<number | null>(null);
  useEffect(() => { if (r.currency !== "PKR") return; let live = true; pkrPerEur(date).then(x => live && setMarket(x)).catch(() => {}); return () => { live = false; }; }, [date, r.currency]);
  const auto = r.currency === "PKR" ? rateFor(s, date) : null;
  const rate = parseFloat(rateTxt.replace(",", ".")) || 0;
  const [busy, setBusy] = useState(false);
  // months to choose from: 6 before the payment date up to 2 after
  const options = Array.from({ length: 9 }, (_, k) => addMonths(cycleKey(s, date) + "-01", k - 6).slice(0, 7));
  const loggedMonths = new Set(s.tx.filter(t => t.recurring_id === r.id && t.kind === r.kind).flatMap(coveredMonths));
  const picked = sel.filter(m => !loggedMonths.has(m));
  // salary: the received date decides the month (28th–2nd → next month), and one salary per pay date
  // salary: the received date decides the month (28th–2nd → next month); one salary per budget month
  const isSalary = r.kind === "income" && r.every_months === 1;
  const oneTime = r.every_months === 0;
  const paidTx = oneTime ? s.tx.find(t => t.recurring_id === r.id && t.kind === r.kind) : undefined;
  const salaryMonth = labelOfPayday(date);
  const salaryName = monthLabel(salaryMonth + "-01", true).split(" ")[0];
  const sameMonth = isSalary ? s.tx.find(t => t.recurring_id === r.id && t.kind === "income" && labelOfPayday(t.spent_on) === salaryMonth) : undefined;
  const incomeProblem = sameMonth ? `${salaryName}'s ${r.name.toLowerCase()} is already logged (received ${dateLabel(sameMonth.spent_on)}). To change it, edit or delete that entry on Home.` : "";
  const n = picked.length;
  const per = parseFloat(each.replace(",", ".")) || 0;
  const toggle = (m: string) => setSel(sel.includes(m) ? sel.filter(x => x !== m) : [...sel, m].sort());
  const names = picked.map(m => monthLabel(m + "-01", true).split(" ")[0]);
  const label = n === 1 ? names[0] : `${n} months`;
  // help text that matches this bill
  const name = r.name;
  const nextLabel = monthLabel(addMonths(cycleKey(s, today()) + "-01", 1), true).split(" ")[0];
  const help = (r.kind === "income"
    ? (isSalary ? `The date decides the month: received on the 28th–2nd counts for the next month (e.g. 29 Nov → December), otherwise the same month. Early or late is no problem.` : `Tick the month this money is for.`)
    : r.every_months === 1
      ? `Paid ${name} for several months at once? Tick them all: one ${fmt(per * 3, r.currency)} entry for 3 months, counted in the budget month you paid it. Paid early (e.g. ${nextLabel}'s ${name} a few days before)? Tick ${nextLabel}.`
      : `Tick the due date this payment is for. It's paid from the money you set aside each month, so it doesn't reduce this month's spending money.`)
    + (r.currency === "PKR" ? " Rupee amounts use the rate of your latest transfer unless you enter another one." : "")
    + (r.share_back > 0 ? ` ${(r.share_with || "Others")} are added to "Owed to you" until you tap Received.` : "")
    + (isSalary ? "" : " ✓ = already logged (edit or delete it on Home).");
  async function log() {
    if (isSalary) {
      if (incomeProblem || !(per > 0)) return;
      setBusy(true);
      try {
        await logBillPayment(s, r, date, r.next_due.slice(0, 7) <= salaryMonth, undefined, [salaryMonth], per);
        await s.reload(); s.toast(`${salaryName} ${r.name.toLowerCase()} logged — your ${salaryName} budget starts ${dateLabel(date)}`);
      } catch (e) { s.toast(errMsg(e)); }
      setBusy(false); return;
    }
    if (oneTime) {
      if (paidTx || !(per > 0)) return;
      setBusy(true);
      try {
        const useRate = r.currency === "PKR" ? (rate > 0 ? rate : auto?.rate || market || undefined) : undefined;
        await logBillPayment(s, r, date, true, undefined, [date.slice(0, 7)], per, useRate);
        await s.reload(); s.toast(`${r.name}: marked paid`);
      } catch (e) { s.toast(errMsg(e)); }
      setBusy(false); return;
    }
    if (!n || !(per > 0)) return;
    setBusy(true);
    try {
      const covered = [...picked].sort();
      const useRate = r.currency === "PKR" ? (rate > 0 ? rate : auto?.rate || market || undefined) : undefined;
      await logBillPayment(s, r, date, r.next_due.slice(0, 7) <= covered[covered.length - 1], undefined, covered, per, useRate);
      await s.reload(); s.toast(`${r.name}: ${names.join(", ")} logged`);
      setSel([]);
    } catch (e) { s.toast(errMsg(e)); }
    setBusy(false);
  }
  return (
    <div className="note">
      <b>{r.kind === "income" ? "Already received" : "Already paid"}?</b>
      <div className="grid2">
        <label>{r.kind === "income" ? "Received on" : "Paid on"}<input type="date" value={date} max={today()} onChange={e => setDate(e.target.value || today())} /></label>
        <label>{r.kind === "income" ? "Amount received" : r.every_months === 1 ? "Amount per month" : "Amount"}<input inputMode="decimal" value={each} onChange={e => setEach(e.target.value)} /></label>
      </div>
      {r.currency === "PKR" && (() => { const eff = rate || auto?.rate || market; return <>
        <p className="small">{eff && per > 0 ? <>≈ <b>{fmt(per * Math.max(1, n) / eff)}</b> at Rs {eff.toFixed(2)} </> : null}
          <span className="muted">({rate ? "your entered rate" : auto ? `from your ${auto.label} transfer` : "market rate — log your TapTapSend transfer on Home to use your real rate"})</span></p>
        <details className="small"><summary className="link">Use a different rate</summary>
          <input inputMode="decimal" value={rateTxt} onChange={e => setRateTxt(e.target.value)} placeholder="Rs per 1 €" />
        </details>
      </>; })()}
      {oneTime ? (
        paidTx ? <p className="small">Paid on <b>{dateLabel(paidTx.spent_on)}</b> — it's on Home under that date. Edit or delete it there.</p>
          : <p className="small">Logs one expense on the date you paid. After that it moves to "Paid one-time costs".</p>
      ) : isSalary ? (
        !incomeProblem && <p className="small">This is your <b>{salaryName}</b> {r.name.toLowerCase()} — your {salaryName} budget starts on {dateLabel(date)}.</p>
      ) : <>
      <p className="small">{r.kind === "income"
        ? <>Which month's {r.name.toLowerCase()} is this?</>
        : r.every_months === 1 ? <>Which month{n > 1 ? "s" : ""} does this payment cover? <span className="muted">(tick several if you paid them together)</span></>
        : <>Which due date does this payment cover?</>}</p>
      <div className="month-grid">
        {options.map(m => (
          <button type="button" key={m} onClick={() => toggle(m)} disabled={loggedMonths.has(m)} className={"mchip" + (sel.includes(m) && !loggedMonths.has(m) ? " on" : "")} title={loggedMonths.has(m) ? "Already logged" : ""}>
            {monthLabel(m + "-01")}{loggedMonths.has(m) ? " ✓" : ""}
          </button>
        ))}
      </div>
      </>}
      <button type="button" className="btn small primary" style={{ marginTop: 10 }} onClick={log} disabled={busy || (!isSalary && !oneTime && !n) || !(per > 0) || !!incomeProblem || !!paidTx}>
        {busy ? "Logging…" : incomeProblem || paidTx ? "Already paid" : oneTime ? "Mark paid" : isSalary ? `Log ${salaryName} ${r.name.toLowerCase()}` : !n ? "Pick a month" : `Log ${label}${n > 1 ? ` · ${fmt(per * n, r.currency)} total` : ""}`}
      </button>
      {incomeProblem && <p className="small err">{incomeProblem}</p>}
      {!oneTime && <p className="muted small">{help}</p>}
    </div>
  );
}

function PartnerSetup() {
  const s = useStore();
  const p = s.profile.partner_label || "Wife";
  const [pocket, setPocket] = useState(""); const [mobile, setMobile] = useState(""); const [cur, setCur] = useState<Cur>("PKR");
  const [treats, setTreats] = useState(""); const [busy, setBusy] = useState(false); const [hide, setHide] = useState(localStorage.getItem("hidePartnerSetup") === "1");
  if (hide) return null;
  async function save() {
    setBusy(true);
    const due = addMonths(firstOfMonth(today()), 1); // 1st of next month; this month's can be logged with +
    const rows = [[`${p} · Pocket money`, pocket], [`${p} · Mobile package`, mobile]].filter(([, a]) => parseFloat(a) > 0)
      .map(([cat, a]) => ({ kind: "expense", name: cat.replace(" · ", " – "), amount: parseFloat(a.replace(",", ".")), currency: cur, category: cat, every_months: 1, next_due: due, remind_days: 3 }));
    const ops: PromiseLike<{ error: { message: string } | null }>[] = [];
    if (rows.length) ops.push(supabase.from("recurring").insert(rows));
    const t = parseFloat(treats.replace(",", "."));
    if (t > 0) ops.push(supabase.from("categories").upsert({ kind: "expense", name: `${p} · Gift`, custom: false, monthly_budget: t, user_id: s.session.user.id }, { onConflict: "user_id,kind,name" }));
    const res = await Promise.all(ops);
    const e = res.find(r => r.error);
    if (e?.error) { s.toast(errMsg(e.error)); setBusy(false); return; }
    await s.reload(); s.toast(`${p} essentials added`);
  }
  return (
    <div className="card partner">
      <div className="row between"><b>💐 {p} essentials</b><button className="link" onClick={() => { localStorage.setItem("hidePartnerSetup", "1"); setHide(true); }}>Hide</button></div>
      <p className="muted small">Fixed every month, plus a monthly budget for the random ones (gifts, food, flowers…) — they can happen 2× or 5× a month, the app counts each and tracks the total against the budget.</p>
      <div className="grid2">
        <label>Pocket money / month<input inputMode="decimal" value={pocket} onChange={e => setPocket(e.target.value)} placeholder="0" /></label>
        <label>Mobile package / month<input inputMode="decimal" value={mobile} onChange={e => setMobile(e.target.value)} placeholder="0" /></label>
        <label>Currency<select value={cur} onChange={e => setCur(e.target.value as Cur)}><option>PKR</option><option>EUR</option></select></label>
        <label>Gifts & treats budget (€/month)<input inputMode="decimal" value={treats} onChange={e => setTreats(e.target.value)} placeholder="e.g. 80" /></label>
      </div>
      <p className="muted small">More budgets (food, flowers…) in Settings → Categories & budgets.</p>
      <button className="btn primary" onClick={save} disabled={busy || !(parseFloat(pocket) > 0 || parseFloat(mobile) > 0 || parseFloat(treats) > 0)}>{busy ? "Adding…" : "Add"}</button>
    </div>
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
        {c.id && <PaymentsGrid c={c as Committee} />}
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

function PaymentsGrid({ c }: { c: Committee }) {
  const s = useStore();
  const [busy, setBusy] = useState(false);
  const paid = new Set(s.payments.filter(p => p.committee_id === c.id).map(p => p.month.slice(0, 7)));
  async function toggle(m: string) {
    if (busy || m.slice(0, 7) > today().slice(0, 7)) return;
    setBusy(true);
    const { error } = paid.has(m.slice(0, 7))
      ? await supabase.from("committee_payments").delete().eq("committee_id", c.id).eq("month", m)
      : await supabase.from("committee_payments").insert({ committee_id: c.id, month: m });
    if (error) s.toast(errMsg(error));
    await s.reload(); setBusy(false);
  }
  return (
    <div>
      <p className="small">Payments — tap a month to mark paid / unpaid:</p>
      <div className="month-grid">
        {Array.from({ length: c.members }, (_, k) => {
          const m = addMonths(c.start_month, k);
          const future = m.slice(0, 7) > today().slice(0, 7);
          return <button type="button" key={m} disabled={future || busy} onClick={() => toggle(m)}
            className={"mchip" + (paid.has(m.slice(0, 7)) ? " on" : "") + (m.slice(0, 7) === c.payout_month.slice(0, 7) ? " payout" : "")}>{monthLabel(m)}</button>;
        })}
      </div>
    </div>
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
