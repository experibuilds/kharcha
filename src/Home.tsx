import { useState } from "react";
import { useStore } from "./App";
import { budget, committeeInfo } from "./calc";
import { type Recurring, addMonths, dateLabel, daysUntil, errMsg, firstOfMonth, fmt, monthLabel, pkrPerEur, supabase, toEur, today } from "./lib";

export default function Home({ go }: { go: (t: "plans" | "insights") => void }) {
  const s = useStore();
  const b = budget(s);
  const [filter, setFilter] = useState<"all" | "me" | "shared">("all");
  const [limit, setLimit] = useState(30);

  const due = s.recurring.filter(r => r.active && daysUntil(r.next_due) <= Math.max(r.remind_days, 3));
  const committeesDue = s.committees.map(c => ({ c, i: committeeInfo(c, s.payments, s.rate) })).filter(x => x.i.active && !x.i.paidThisMonth);
  const tx = s.tx.filter(t => filter === "all" || (filter === "me" ? !t.household_id : !!t.household_id));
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

      <section>
        <div className="row between">
          <h3>Recent</h3>
          {s.households.length > 0 && (
            <div className="seg small">
              {(["all", "me", "shared"] as const).map(f => <button key={f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>{f === "all" ? "All" : f === "me" ? "Personal" : "Shared"}</button>)}
            </div>
          )}
        </div>
        {tx.length === 0 ? <p className="muted card">Nothing logged yet. Tap <b>+</b> to add your first expense.</p> : (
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
                      <small className="muted">{t.merchant ? t.category : ""}{t.household_id ? " · shared" : ""}{who ? ` · ${who}` : ""}</small>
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
      const rate = await pkrPerEur(date);
      const { error } = await supabase.from("transactions").insert({
        kind: r.kind, amount: r.amount, currency: r.currency, pkr_per_eur: rate, amount_eur: Math.round(toEur(r.amount, r.currency, rate) * 100) / 100,
        category: r.category, merchant: r.name, spent_on: date, recurring_id: r.id, household_id: r.household_id,
      });
      if (error) throw error;
      const { error: e2 } = await supabase.from("recurring").update({ next_due: addMonths(r.next_due, r.every_months) }).eq("id", r.id);
      if (e2) throw e2;
      await s.reload(); s.toast(`${r.name} logged`);
    } catch (e) { s.toast(errMsg(e)); setBusy(false); }
  }
  async function skip() {
    setBusy(true);
    await supabase.from("recurring").update({ next_due: addMonths(r.next_due, r.every_months) }).eq("id", r.id);
    await s.reload(); s.toast("Skipped to next time");
  }
  return (
    <div className="due">
      <span className="grow"><b>{r.name}</b><small className={d < 0 ? "err" : "muted"}>{d < 0 ? `${-d} day${d === -1 ? "" : "s"} overdue` : d === 0 ? "today" : d === 1 ? "tomorrow" : `in ${d} days`} · {fmt(r.amount, r.currency)}</small></span>
      <button className="btn small ghost" onClick={skip} disabled={busy}>Skip</button>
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
