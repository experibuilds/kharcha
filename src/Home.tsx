import { useState } from "react";
import { useStore } from "./App";
import { budget, categoryBudgets, committeeInfo, tripInfo } from "./calc";
import { type Recurring, addMonths, dateLabel, daysUntil, errMsg, firstOfMonth, fmt, lastOfMonth, monthKey, monthLabel, pkrPerEur, supabase, toEur, today } from "./lib";

export default function Home({ go }: { go: (t: "plans" | "insights") => void }) {
  const s = useStore();
  const b = budget(s);
  const [filter, setFilter] = useState<"all" | "me" | "shared">("all");
  const [limit, setLimit] = useState(40);
  const [month, setMonth] = useState(firstOfMonth(today()));
  const isThisMonth = monthKey(month) === monthKey(today());

  const due = s.recurring.filter(r => r.active && daysUntil(r.next_due) <= Math.max(r.remind_days, 3));
  const committeesDue = s.committees.map(c => ({ c, i: committeeInfo(c, s.payments, s.rate) })).filter(x => x.i.active && !x.i.paidThisMonth);
  const tx = s.tx.filter(t => monthKey(t.spent_on) === monthKey(month) && (filter === "all" || (filter === "me" ? !t.household_id : !!t.household_id)));
  const monthOut = tx.filter(t => t.kind === "expense").reduce((a, t) => a + t.amount_eur, 0);
  const monthIn = tx.filter(t => t.kind === "income").reduce((a, t) => a + t.amount_eur, 0);
  const budgets = categoryBudgets(s);
  const activeTrip = s.trips.find(t => tripInfo(t, s).status !== "done");
  const noSetup = !s.recurring.length && !s.tx.length;

  return (
    <>
      <header className="top">
        <div><p className="muted small">{monthLabel(today(), true)}</p><h1>Hi {s.profile.display_name?.split(" ")[0] || "there"}</h1></div>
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
          <p className="muted small">Safe to spend · rest of {monthLabel(today(), true).split(" ")[0]}</p>
          <p className={"big-num" + (b.left < 0 ? " neg" : "")}>{fmt(b.left, "EUR", 0)}</p>
          <p className="muted small">
            {b.left > 0 ? `≈ ${fmt(b.perDay, "EUR", 0)} a day for ${b.daysLeft} days` : b.income ? "Over budget this month" : "Add your income in Plans to see this"}
          </p>
          <Bar value={b.spentVariable} max={Math.max(b.safeMonth, 1)} />
          <div className="mini-stats">
            <span><b>{fmt(b.income, "EUR", 0)}</b> income</span>
            <span><b>{fmt(b.committed, "EUR", 0)}</b> bills & committees</span>
            <span><b>{fmt(b.plannedSaving, "EUR", 0)}</b> saving</span>
          </div>
        </div>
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
          <button className="icon-btn" onClick={() => { setMonth(addMonths(month, -1)); setLimit(40); }} aria-label="Previous month">‹</button>
          <div className="grow center-text"><b>{isThisMonth ? "This month" : monthLabel(month, true)}</b>
            <small className="muted"> −{fmt(monthOut, "EUR", 0)}{monthIn > 0 ? ` · +${fmt(monthIn, "EUR", 0)}` : ""}</small></div>
          <button className="icon-btn" onClick={() => { setMonth(addMonths(month, 1)); setLimit(40); }} disabled={isThisMonth} aria-label="Next month">›</button>
        </div>
        <div className="row between">
          <button className="link" onClick={() => s.openAdd({ spent_on: isThisMonth ? today() : lastOfMonth(month) })}>+ Add {isThisMonth ? "entry" : `to ${monthLabel(month)}`}</button>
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
                      <small className="muted">{t.merchant ? t.category : ""}{t.household_id ? " · shared" : ""}{t.trip_id ? " · trip" : ""}{who ? ` · ${who}` : ""}</small>
                    </span>
                    <span className={"amt" + (t.kind === "income" ? " pos" : "")}>
                      {t.kind === "income" ? "+" : "−"}{fmt(t.amount, t.currency)}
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
      const date = r.next_due > today() ? today() : r.next_due;
      const rate = r.currency === "PKR" && s.profile.my_rate ? s.profile.my_rate : await pkrPerEur(date);
      const { error } = await supabase.from("transactions").insert({
        kind: r.kind, amount: r.amount, currency: r.currency, pkr_per_eur: rate, amount_eur: Math.round(toEur(r.amount, r.currency, rate) * 100) / 100,
        category: r.category, merchant: r.name, spent_on: date, recurring_id: r.id, household_id: r.household_id,
      });
      if (error) throw error;
      const { error: e2 } = await supabase.from("recurring").update(r.every_months === 0 ? { active: false } : { next_due: addMonths(r.next_due, r.every_months) }).eq("id", r.id);
      if (e2) throw e2;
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
    const { error } = await supabase.from("committee_payments").insert({ committee_id: id, month: firstOfMonth(today()) });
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
