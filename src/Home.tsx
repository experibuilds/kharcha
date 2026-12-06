import { useState } from "react";
import { useStore, type Store } from "./App";
import { budget, categoryBudgets, committeeInfo, currentCycle, cycleKey, cycleRange, rateFor, tripInfo, wallet } from "./calc";
import { WalletCard } from "./Transfers";
import { type Owed, type Recurring, addMonths, coveredMonths, isSpend, spend, txMonth, dateLabel, daysUntil, errMsg, firstOfMonth, fmt, lastOfMonth, monthKey, monthLabel, pkrPerEur, supabase, toEur, today } from "./lib";

export default function Home({ go }: { go: (t: "plans" | "insights") => void }) {
  const s = useStore();
  const b = budget(s);
  const [filter, setFilter] = useState<"all" | "me" | "shared">("all");
  const [limit, setLimit] = useState(40);
  const cur = b.cur;
  const [month, setMonth] = useState(cur); // budget month label YYYY-MM
  const isThisMonth = month === cur;
  const range = cycleRange(s, month);
  const shift = (k: number) => { setMonth(addMonths(month + "-01", k).slice(0, 7)); setLimit(40); };

  const due = s.recurring.filter(r => r.active && daysUntil(r.next_due) <= Math.max(r.remind_days, 3));
  const committeesDue = s.committees.map(c => ({ c, i: committeeInfo(c, s.payments, s.rate, cur) })).filter(x => x.i.active && !x.i.paidThisMonth);
  const tx = s.tx.filter(t => cycleKey(s, t.spent_on) === month && (filter === "all" || (filter === "me" ? !t.household_id : !!t.household_id)));
  const monthOut = tx.filter(isSpend).reduce((a, t) => a + spend(t), 0);
  const monthIn = tx.filter(t => t.kind === "income").reduce((a, t) => a + t.amount_eur, 0);
  const budgets = categoryBudgets(s);
  const activeTrip = s.trips.find(t => tripInfo(t, s).status !== "done");
  const noSetup = !s.recurring.length && !s.tx.length;

  return (
    <>
      <header className="top">
        <div><p className="muted small">{monthLabel(cur + "-01", true)} budget</p><h1>Hi {s.profile.display_name?.split(" ")[0] || "there"}</h1></div>
      </header>

      {noSetup ? (
        <div className="card hero">
          <h2>Let's set up your month</h2>
          <ol className="steps">
            <li>Add your <b>salary</b> and <b>monthly bills</b> in Plans → Bills</li>
            <li>Add <b>rare costs</b> (yearly insurance…) — they're spread monthly</li>
            <li>Add your <b>committees</b> and <b>goals</b></li>
            <li>Log day-to-day spending with the <b>+</b> button</li>
          </ol>
          <button className="btn primary" onClick={() => go("plans")}>Start in Plans</button>
        </div>
      ) : (
        <div className="card hero" onClick={() => go("insights")} role="button">
          <p className="muted small">Safe to spend · until next salary</p>
          <p className={"big-num" + (b.left < 0 ? " neg" : "")}>{fmt(b.left, "EUR", 0)}</p>
          <p className="muted small">
            {b.left > 0 ? `≈ ${fmt(b.perDay, "EUR", 0)} a day for ${b.daysLeft} days (salary ~${dateLabel(b.nextPay)})` : b.income ? "Over budget this month" : "Add your income in Plans to see this"}
          </p>
          {b.owedBack > 0 && <p className="small expected">→ <b>{fmt(b.leftExpected, "EUR", 0)}</b> once {s.owed.map(o => o.from_name).filter((x, i, a) => a.indexOf(x) === i).join(" & ")} pay{s.owed.length === 1 ? "s" : ""} you back ({fmt(b.owedBack, "EUR", 0)})</p>}
          {!b.salaryIn && b.recIncome > 0 && <p className="small note">Using your expected salary. Log it when it arrives (Plans → salary → Log) — your {monthLabel(cur + "-01", true).split(" ")[0]} budget then starts from that day.</p>}
          <Bar value={b.spentVariable} max={Math.max(b.safeMonth, 1)} />
          <div className="mini-stats">
            <span><b>{fmt(b.income, "EUR", 0)}</b> income</span>
            <span><b>{fmt(b.committed, "EUR", 0)}</b> bills & committees</span>
            <span><b>{fmt(b.plannedSaving, "EUR", 0)}</b> saving</span>
          </div>
        </div>
      )}

      {(wallet(s) || s.tx.some(t => t.currency === "PKR") || s.recurring.some(r => r.currency === "PKR")) && <WalletCard />}

      {s.owed.length > 0 && (
        <section>
          <h3>Owed to you</h3>
          <div className="card list">
            {s.owed.map(o => <OwedRow key={o.id} o={o} />)}
          </div>
        </section>
      )}

      {(due.length > 0 || committeesDue.length > 0) && (
        <section>
          <h3>Due soon</h3>
          <div className="card list">
            {due.map(r => <DueRow key={r.id} r={r} />)}
            {committeesDue.map(({ c, i }) => <CommitteeDue key={c.id} id={c.id} name={c.name} amount={fmt(c.monthly_amount, c.currency)} due={i.dueDate} round={`${i.round}/${c.members}`} />)}
          </div>
        </section>
      )}

      {activeTrip && (() => { const i = tripInfo(activeTrip, s); return (
        <div className="card" role="button" onClick={() => { localStorage.setItem("plansSeg", "trips"); go("plans"); }}>
          <div className="row between"><b>✈ {activeTrip.name}</b><span className="pill">{i.status === "now" ? "On the trip" : `in ${daysUntil(activeTrip.start_date)} days`}</span></div>
          <div className="bar"><div style={{ width: Math.min(100, i.funded ? i.spent / i.funded * 100 : 0) + "%" }} className={i.spent > i.funded ? "warn" : ""} /></div>
          <p className="small"><b>{fmt(i.spent, "EUR", 0)}</b> spent of {fmt(i.funded, "EUR", 0)} trip budget · <b className={i.left < 0 ? "err" : "ok"}>{fmt(i.left, "EUR", 0)} left</b></p>
        </div>); })()}

      {budgets.length > 0 && (
        <section>
          <h3>Budgets this month</h3>
          <div className="card">
            {budgets.slice(0, 6).map(x => (
              <div key={x.c.id} className="budget-row">
                <div className="row between small"><span>{x.c.name} <span className="muted">· {x.count}×</span></span><span className={x.pct > 1 ? "err" : ""}>{fmt(x.spent, "EUR", 0)} / {fmt(x.budget, "EUR", 0)}</span></div>
                <div className="bar thin"><div style={{ width: Math.min(100, x.pct * 100) + "%" }} className={x.pct > 0.9 ? "warn" : ""} /></div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <div className="month-nav">
          <button className="icon-btn" onClick={() => shift(-1)} aria-label="Previous month">‹</button>
          <div className="grow center-text"><b>{monthLabel(month + "-01", true)}{isThisMonth ? " · now" : ""}</b>
            <small className="muted">{range.bySalary ? `${dateLabel(range.start)} – ${dateLabel(range.end)} (salary to salary)` : "calendar month"}</small>
            <small className="muted"> −{fmt(monthOut, "EUR", 0)}{monthIn > 0 ? ` · +${fmt(monthIn, "EUR", 0)}` : ""}</small></div>
          <button className="icon-btn" onClick={() => shift(1)} disabled={isThisMonth} aria-label="Next month">›</button>
        </div>
        <div className="row between">
          <button className="link" onClick={() => s.openAdd({ spent_on: isThisMonth ? today() : (range.end < today() ? range.end : lastOfMonth(month + "-01")) })}>+ Add {isThisMonth ? "entry" : `to ${monthLabel(month + "-01")}`}</button>
          {s.households.length > 0 && (
            <div className="seg small">
              {(["all", "me", "shared"] as const).map(f => <button key={f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>{f === "all" ? "All" : f === "me" ? "Personal" : "Shared"}</button>)}
            </div>
          )}
        </div>
        {tx.length === 0 ? <p className="muted card">{isThisMonth ? <>Nothing logged yet. Tap <b>+</b> to add your first expense.</> : "Nothing logged for this month. Use “+ Add” above to add past entries."}</p> : (
          <div className="card list">
            {tx.slice(0, limit).map((t, idx) => {
              const showDate = idx === 0 || tx[idx - 1].spent_on !== t.spent_on;
              const who = t.user_id !== s.session.user.id ? s.members.find(m => m.user_id === t.user_id)?.display_name?.split(" ")[0] : null;
              return (
                <div key={t.id}>
                  {showDate && <p className="date-sep">{t.spent_on === today() ? "Today" : dateLabel(t.spent_on)}</p>}
                  <button className="tx" onClick={() => s.openAdd(t)}>
                    <span className="cat-dot" aria-hidden>{t.category.slice(0, 1)}</span>
                    <span className="grow">
                      <b>{t.merchant || t.category}</b>
                      <small className="muted">{t.for_month && t.for_month.slice(0, 7) !== t.spent_on.slice(0, 7) ? `for ${monthLabel(t.for_month)} · paid ${dateLabel(t.spent_on)} · ` : ""}{t.merchant ? t.category : ""}{t.household_id ? " · shared" : ""}{t.trip_id ? " · trip" : ""}{who ? ` · ${who}` : ""}</small>
                    </span>
                    <span className={"amt" + (t.kind !== "expense" ? " pos" : "")}>
                      {t.kind !== "expense" ? "+" : "−"}{fmt(t.amount, t.currency)}{t.kind === "refund" && <small className="muted">paid back</small>}
                      {t.currency === "PKR" && <small className="muted">{fmt(t.amount_eur)}</small>}
                    </span>
                  </button>
                </div>
              );
            })}
            {tx.length > limit && <button className="link pad" onClick={() => setLimit(limit + 50)}>Show more</button>}
          </div>
        )}
        {tx.length > 0 && <p className="muted small center-text">Tap any entry to edit or delete it.</p>}
      </section>
    </>
  );
}

function Bar({ value, max }: { value: number; max: number }) {
  const pct = Math.min(100, Math.max(0, (value / max) * 100));
  return <div className="bar" title={`${Math.round(pct)}% of this month's flexible budget used`}><div style={{ width: pct + "%" }} className={pct > 90 ? "warn" : ""} /></div>;
}

function DueRow({ r }: { r: Recurring }) {
  const s = useStore();
  const [busy, setBusy] = useState(false);
  const d = daysUntil(r.next_due);
  async function paid() {
    setBusy(true);
    try {
      await logBillPayment(s, r, r.next_due > today() ? today() : r.next_due, true, r.next_due);
      await s.reload(); s.toast(`${r.name} logged`);
    } catch (e) { s.toast(errMsg(e)); setBusy(false); }
  }
  async function skip() {
    setBusy(true);
    await supabase.from("recurring").update({ next_due: addMonths(r.next_due, r.every_months || 1) }).eq("id", r.id);
    await s.reload(); s.toast(r.every_months === 0 ? "Moved to next month" : "Skipped to next time");
  }
  return (
    <div className="due">
      <span className="grow"><b>{r.name}</b><small className={d < 0 ? "err" : "muted"}>{d < 0 ? `${-d} day${d === -1 ? "" : "s"} overdue` : d === 0 ? "today" : d === 1 ? "tomorrow" : `in ${d} days`} · {fmt(r.amount, r.currency)}</small></span>
      <button className="btn small ghost" onClick={skip} disabled={busy}>{r.every_months === 0 ? "Later" : "Skip"}</button>
      <button className="btn small primary" onClick={paid} disabled={busy}>{r.kind === "income" ? "Received" : "Paid"}</button>
    </div>
  );
}

function CommitteeDue({ id, name, amount, due, round }: { id: string; name: string; amount: string; due: string; round: string }) {
  const s = useStore();
  const [busy, setBusy] = useState(false);
  const d = daysUntil(due);
  async function paid() {
    setBusy(true);
    const { error } = await supabase.from("committee_payments").insert({ committee_id: id, month: currentCycle(s) + "-01" });
    if (error) { s.toast(errMsg(error)); setBusy(false); return; }
    await s.reload(); s.toast(`${name}: paid`);
  }
  return (
    <div className="due">
      <span className="grow"><b>Committee · {name}</b><small className={d < 0 ? "err" : "muted"}>Round {round} · {amount} · {d < 0 ? `${-d} day${d === -1 ? "" : "s"} late` : d === 0 ? "due today" : d === 1 ? "due tomorrow" : `due in ${d} days`}</small></span>
      <button className="btn small primary" onClick={paid} disabled={busy}>Paid</button>
    </div>
  );
}

function OwedRow({ o }: { o: Owed }) {
  const s = useStore();
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);
  async function received() {
    setBusy(true);
    try {
      const rate = (o.currency === "PKR" ? rateFor(s, today())?.rate : null) || await pkrPerEur(today());
      const { data, error } = await supabase.from("transactions").insert({
        kind: "refund", amount: o.amount, currency: o.currency, pkr_per_eur: rate, amount_eur: Math.round(toEur(o.amount, o.currency, rate) * 100) / 100,
        category: o.category, merchant: o.from_name, spent_on: today(), recurring_id: o.recurring_id, household_id: o.household_id,
      }).select("id").single();
      if (error) throw error;
      const { error: e2 } = await supabase.from("owed").update({ received_tx: data.id }).eq("id", o.id);
      if (e2) throw e2;
      await s.reload(); s.toast(`${o.from_name} paid ${fmt(o.amount, o.currency)}`);
    } catch (e) { s.toast(errMsg(e)); setBusy(false); }
  }
  async function forget() {
    if (!armed) { setArmed(true); setTimeout(() => setArmed(false), 3000); return; }
    setBusy(true);
    const { error } = await supabase.from("owed").delete().eq("id", o.id);
    if (error) { s.toast(errMsg(error)); setBusy(false); return; }
    await s.reload();
  }
  const d = -daysUntil(o.due_from);
  return (
    <div className="due">
      <span className="grow"><b>{o.from_name} · {fmt(o.amount, o.currency)}</b><small className="muted">{o.category} · since {dateLabel(o.due_from)}{d > 0 ? ` (${d} day${d > 1 ? "s" : ""})` : ""}</small></span>
      <button className={"btn small ghost" + (armed ? " danger" : "")} onClick={forget} disabled={busy}>{armed ? "Remove?" : "✕"}</button>
      <button className="btn small primary" onClick={received} disabled={busy}>Received</button>
    </div>
  );
}

/** Log a payment (or income) for a recurring bill. advance=true moves the bill to its next due date. */
/**
 * Log a payment (or income) for a recurring bill. advance=true moves the bill to its next due date.
 * months: the months this payment covers (one entry per month); amount: per-month amount (defaults to the bill amount).
 */
export async function logBillPayment(s: Store, r: Recurring, date: string, advance: boolean, forMonth?: string, months?: string[], amount?: number, rateOverride?: number) {
  const rate = rateOverride && rateOverride > 0 ? rateOverride : (r.currency === "PKR" ? rateFor(s, date)?.rate : null) || await pkrPerEur(date);
  const covered = (months && months.length ? months : [forMonth || date]).map(m => m.slice(0, 7)).sort();
  // a bill can be logged only once per month
  const already = new Set(s.tx.filter(t => t.recurring_id === r.id && t.kind === r.kind).flatMap(coveredMonths));
  const dup = covered.filter(m => already.has(m));
  if (dup.length) throw new Error(`${r.name} is already logged for ${dup.map(m => monthLabel(m + "-01", true)).join(", ")}. To change it, edit or delete that entry on Home.`);
  const each = amount ?? r.amount;
  // Several months paid together = ONE entry in the month the money was paid (it left your pocket then),
  // remembering which months it covers. A single month paid early/late can count for that month.
  const multi = covered.length > 1;
  const total = each * covered.length;
  const { data: txRow, error } = await supabase.from("transactions").insert({
    kind: r.kind, amount: total, currency: r.currency, pkr_per_eur: rate, amount_eur: Math.round(toEur(total, r.currency, rate) * 100) / 100,
    category: r.category, merchant: r.name + (multi ? ` (${covered.map(m => monthLabel(m + "-01").split(" ")[0]).join(", ")})` : ""),
    spent_on: date, recurring_id: r.id, household_id: r.household_id,
    for_month: !multi && covered[0] !== date.slice(0, 7) ? covered[0] + "-01" : null,
    covers: multi ? covered.join(",") : null,
  }).select("id").single();
  if (error) throw error;
  const share = (Number(r.share_back) || 0) * (each / r.amount) * covered.length;
  if (r.kind === "expense" && share > 0) {
    const names = (r.share_with || "").split(",").map(x => x.trim()).filter(Boolean);
    const who = names.length ? names : ["Others"];
    const per = Math.round(share / who.length * 100) / 100;
    const rows = who.map((n, i) => ({ from_name: n, amount: i === who.length - 1 ? Math.round((share - per * (who.length - 1)) * 100) / 100 : per,
      currency: r.currency, category: r.category, recurring_id: r.id, for_tx: txRow.id, due_from: date, household_id: r.household_id }));
    const { error: e3 } = await supabase.from("owed").insert(rows);
    if (e3) throw e3;
  }
  if (advance) {
    let next = r.next_due;
    const last = covered[covered.length - 1];
    if (r.every_months > 0) { do { next = addMonths(next, r.every_months); } while (next.slice(0, 7) <= last); }
    const { error: e2 } = await supabase.from("recurring").update(r.every_months === 0 ? { active: false } : { next_due: next }).eq("id", r.id);
    if (e2) throw e2;
  }
}
