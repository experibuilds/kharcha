import {
  fmt, type Owed, type Transfer, transferRate, type Category, type Committee, type Goal, type Payment, type Profile, type Recurring, type Trip, type Tx,
  addMonths, coveredMonths, firstOfMonth, isSpend, iso, monthKey, monthsBetween, parse, spend, toEur, today,
} from "./lib";

export interface Data {
  profile: Profile; tx: Tx[]; recurring: Recurring[]; goals: Goal[]; committees: Committee[]; payments: Payment[];
  categories: Category[]; trips: Trip[]; transfers: Transfer[]; owed?: Owed[];
  rate: number; // market PKR per EUR today
}

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
/** Rate used for planned (future) PKR amounts: your own transfer rate if set, else today's market rate. */
export const planRate = (d: Pick<Data, "profile" | "rate" | "transfers">) => {
  const last = [...(d.transfers || [])].sort((a, b) => b.sent_on.localeCompare(a.sent_on))[0];
  return last ? transferRate(last) : d.profile.my_rate || d.rate;
};
/** Rate for a rupee payment on a date: your latest transfer on or before that date (fee included), else your fallback rate. Null = use the market rate. */
export function rateFor(d: Pick<Data, "profile" | "transfers">, date: string): { rate: number; label: string; t?: Transfer } | null {
  const t = [...(d.transfers || [])].filter(x => x.sent_on <= date).sort((a, b) => b.sent_on.localeCompare(a.sent_on) || 0)[0];
  if (t) return { rate: transferRate(t), label: `${t.service} ${t.sent_on.slice(8, 10)}.${t.sent_on.slice(5, 7)}.`, t };
  if (d.profile.my_rate) return { rate: d.profile.my_rate, label: "your fallback rate" };
  return null;
}
/** Rupees left from transfers: received minus rupees spent (entries + committee payments) since the first transfer. */
export function wallet(d: Data) {
  const ts = d.transfers || [];
  if (!ts.length) return null;
  const since = ts.reduce((m, t) => (t.sent_on < m ? t.sent_on : m), ts[0].sent_on);
  const received = sum(ts.map(t => t.pkr_received));
  const spentTx = sum(d.tx.filter(t => t.currency === "PKR" && t.spent_on >= since && (t.kind === "expense" || t.kind === "refund")).map(t => (t.kind === "refund" ? -t.amount : t.amount)));
  // a committee payment counts if its due date is on/after the first transfer (earlier ones were paid with older money)
  const committeePaid = sum(d.payments.map(p => {
    const c = d.committees.find(x => x.id === p.committee_id);
    if (!c || c.currency !== "PKR") return 0;
    const due = p.month.slice(0, 8) + String(c.due_day).padStart(2, "0");
    return due >= since ? c.monthly_amount : 0;
  }));
  const last = [...ts].sort((a, b) => b.sent_on.localeCompare(a.sent_on))[0];
  return { received, spent: spentTx + committeePaid, left: received - spentTx - committeePaid, since, last, lastRate: transferRate(last), eurSent: sum(ts.map(t => t.eur_sent + t.fee_eur)) };
}
/** Your own share of a recurring item: for shared bills (e.g. rent split with flatmates) the paid-back part is removed. */
export const netAmount = (r: Recurring) => (r.kind === "expense" ? Math.max(0, r.amount - (Number(r.share_back) || 0)) : r.amount);
const recEur = (r: Recurring, d: Data) => toEur(netAmount(r), r.currency, planRate(d));

/** Monthly set-aside for a recurring expense: monthly = full; rare = amount / interval; one-time = spread until due. */
export function monthlyShare(r: Recurring, d: Data) {
  const eur = recEur(r, d);
  if (r.every_months === 1) return eur;
  if (r.every_months > 1) return eur / r.every_months;
  const months = monthsBetween(today(), r.next_due) + 1; // one-time
  return months >= 1 ? eur / months : eur;
}
export const isOneTime = (r: Recurring) => r.every_months === 0;

// ---------- salary cycles ----------
// A "month" in the budget runs from one salary to the next and is named after the month the salary funds
// (salary on 28th–2nd → next month). Without a logged salary it falls back to the calendar month.
export const addDays = (s: string, n: number) => { const x = parse(s); x.setDate(x.getDate() + n); return iso(x); };
const dayDiff = (a: string, b: string) => Math.round((parse(b).getTime() - parse(a).getTime()) / 864e5);
export function salaryBill(d: Pick<Data, "recurring">) {
  const inc = d.recurring.filter(r => r.kind === "income" && r.active && r.every_months === 1);
  return inc.find(r => r.category === "Salary") || [...inc].sort((a, b) => b.amount - a.amount)[0] || null;
}
const payCache = new WeakMap<object, string[]>();
export function paydays(d: Pick<Data, "recurring" | "tx">): string[] {
  const hit = payCache.get(d.tx); if (hit) return hit;
  const sb = salaryBill(d);
  const list = [...new Set(d.tx.filter(t => t.kind === "income" && ((sb && t.recurring_id === sb.id) || t.category === "Salary")).map(t => t.spent_on))].sort();
  payCache.set(d.tx, list); return list;
}
export const labelOfPayday = (payday: string) => addDays(payday, 5).slice(0, 7);
/** Budget month (YYYY-MM) a date belongs to. */
export function cycleKey(d: Pick<Data, "recurring" | "tx">, date: string): string {
  const ps = paydays(d);
  let p: string | null = null;
  for (const x of ps) { if (x <= date) p = x; else break; }
  if (p && dayDiff(p, date) <= 40) return labelOfPayday(p);
  return date.slice(0, 7);
}
/** Date range of a budget month: from its salary to the day before the next one (or calendar month if no salary logged). */
export function cycleRange(d: Pick<Data, "recurring" | "tx">, label: string): { start: string; end: string; bySalary: boolean } {
  const ps = paydays(d);
  const p = ps.find(x => labelOfPayday(x) === label);
  if (!p) return { start: label + "-01", end: iso(new Date(+label.slice(0, 4), +label.slice(5, 7), 0)), bySalary: false };
  const next = ps.find(x => x > p && labelOfPayday(x) !== label);
  const sb = salaryBill(d);
  const expected = sb && sb.next_due > p && dayDiff(p, sb.next_due) <= 40 ? addDays(sb.next_due, -1) : addDays(addMonths(p, 1), -1);
  return { start: p, end: next ? addDays(next, -1) : expected, bySalary: true };
}
export const currentCycle = (d: Pick<Data, "recurring" | "tx">) => cycleKey(d, today());

// ---------- committees ----------
export function committeeInfo(c: Committee, payments: Payment[], rate: number, month?: string) {
  const end = addMonths(c.start_month, c.members - 1);
  const now = month ? month.slice(0, 7) + "-01" : firstOfMonth(today());
  const round = monthsBetween(c.start_month, now) + 1; // 1-based; <1 not started, >members finished
  const active = round >= 1 && round <= c.members;
  const paidMonths = new Set(payments.filter(p => p.committee_id === c.id).map(p => monthKey(p.month)));
  const paidThisMonth = paidMonths.has(monthKey(now));
  const pot = c.monthly_amount * c.members;
  const monthsToPayout = monthsBetween(now, c.payout_month);
  return {
    end, round, active, paidThisMonth, paidCount: paidMonths.size, pot, paidMonths,
    potEur: toEur(pot, c.currency, rate), monthlyEur: toEur(c.monthly_amount, c.currency, rate),
    monthsToPayout, received: monthsToPayout < 0, dueDate: `${now.slice(0, 7)}-${String(c.due_day).padStart(2, "0")}`,
    finished: round > c.members,
  };
}

// ---------- trips ----------
export function tripInfo(t: Trip, d: Data) {
  const r = planRate(d);
  const planned = sum((t.plan || []).map(l => toEur(Number(l.amount) || 0, l.currency, r)));
  const funded = t.from_month_eur + t.from_saving_eur + t.from_cash_eur;
  const spentTx = d.tx.filter(x => x.trip_id === t.id && isSpend(x));
  const spent = sum(spentTx.map(spend));
  const byLine: Record<string, number> = {};
  for (const x of spentTx) byLine[x.category] = (byLine[x.category] || 0) + spend(x);
  const now = today();
  const status = now < t.start_date ? "upcoming" : now > t.end_date ? "done" : "now";
  return { planned, funded, spent, left: funded - spent, overspend: Math.max(0, spent - funded), status, byLine, count: spentTx.length };
}

// ---------- monthly budget ----------
const isVariable = (t: Tx) => isSpend(t) && !t.recurring_id && !t.trip_id;

export function budget(d: Data, opts: { excludeTrip?: string } = {}) {
  const { tx, recurring, committees, payments, profile } = d;
  const cur = currentCycle(d);
  const ck = (t: Tx) => cycleKey(d, t.spent_on);
  const inCur = (t: Tx) => ck(t) === cur;
  const active = recurring.filter(r => r.active);
  const recIncome = sum(active.filter(r => r.kind === "income" && r.every_months > 0).map(r => recEur(r, d) / r.every_months));
  const exp = active.filter(r => r.kind === "expense");

  // monthly bills: what you actually paid this cycle (any month it was for) + what is still to pay for this cycle
  let billsPaid = 0, billsDue = 0;
  for (const r of exp.filter(r => r.every_months === 1)) {
    const mine = tx.filter(t => t.recurring_id === r.id && isSpend(t));
    billsPaid += sum(mine.filter(inCur).map(spend));
    const covered = mine.some(t => t.kind === "expense" && (coveredMonths(t).includes(cur) || (!t.covers && inCur(t))));
    if (!covered) billsDue += monthlyShare(r, d);
  }
  const fixed = billsPaid + billsDue;
  const rareSetAside = sum(exp.filter(r => r.every_months !== 1 && !(isOneTime(r) && r.next_due < firstOfMonth(today()))).map(r => monthlyShare(r, d)));
  const cInfo = committees.map(c => ({ c, i: committeeInfo(c, payments, planRate(d), cur) })).filter(x => x.i.active);
  const committee = sum(cInfo.map(x => x.i.monthlyEur));
  // money flatmates etc. still owe you (you already paid it, you'll get it back)
  // money others still owe you: not counted until you tap Received, shown as "expected"
  const owedBack = sum((d.owed || []).map(o => toEur(o.amount, o.currency, planRate(d))));

  const prev3 = [1, 2, 3].map(i => addMonths(cur + "-01", -i).slice(0, 7));
  const incomeTx = (m: string) => sum(tx.filter(t => t.kind === "income" && ck(t) === m).map(t => t.amount_eur));
  const variableTx = (m: string) => sum(tx.filter(t => isVariable(t) && ck(t) === m).map(spend));
  const histMonths = prev3.filter(m => tx.some(t => ck(t) === m));
  const avgVariable = histMonths.length ? sum(histMonths.map(variableTx)) / histMonths.length : variableTx(cur);

  const incomeThisMonth = incomeTx(cur);
  const salaryIn = incomeThisMonth > 0;
  const income = salaryIn ? incomeThisMonth : recIncome;
  const goalNeed = sum(goalsInfo(d).map(g => g.perMonth));
  const baseSaving = Math.max(income * profile.saving_pct / 100, goalNeed);

  // trips starting in this budget month take money from it and/or its saving
  const monthTrips = d.trips.filter(t => cycleKey(d, t.start_date) === cur && t.id !== opts.excludeTrip);
  const tripFromMonth = sum(monthTrips.map(t => t.from_month_eur));
  const savingCut = Math.min(baseSaving, sum(monthTrips.map(t => t.from_saving_eur)));
  const tripOverspend = sum(monthTrips.map(t => tripInfo(t, d).overspend));
  const plannedSaving = baseSaving - savingCut;

  const committed = fixed + rareSetAside + committee;
  const safeMonth = income - committed - plannedSaving - savingCut;
  const spentVariable = variableTx(cur);
  const left = safeMonth - spentVariable - tripFromMonth - tripOverspend;
  // days until the next salary is expected
  const sb = salaryBill(d);
  const range = cycleRange(d, cur);
  const nextPay = sb && sb.next_due > today() ? sb.next_due : addDays(range.end, 1);
  const daysLeft = Math.max(1, dayDiff(today(), nextPay));
  const spentThisMonth = sum(tx.filter(t => isSpend(t) && inCur(t)).map(spend));
  return {
    cur, range, salaryIn, nextPay, income, recIncome, fixed, billsPaid, billsDue, owedBack, rareSetAside, committee, committed,
    goalNeed, baseSaving, plannedSaving, savingCut, safeMonth, spentVariable, tripFromMonth, tripOverspend, monthTrips,
    left, perDay: left / daysLeft, daysLeft, leftExpected: left + owedBack, avgVariable, spentThisMonth, incomeThisMonth,
  };
}

// ---------- goals ----------
export function goalsInfo(d: Data) {
  const { goals, committees, payments } = d;
  const rate = planRate(d);
  return goals.map(g => {
    let target = g.target_amount || 0;
    if (g.kind === "emergency") target = emergencyTarget(d);
    const linked = committees.filter(c => c.goal_id === g.id).map(c => ({ c, i: committeeInfo(c, payments, rate) }));
    const incoming = sum(linked.filter(({ c, i }) => !i.received && (!g.target_date || c.payout_month <= g.target_date)).map(x => x.i.potEur));
    const remaining = Math.max(0, target - g.saved_eur - incoming);
    const months = g.target_date ? Math.max(1, monthsBetween(today(), g.target_date)) : g.kind === "emergency" ? 12 : 0;
    const perMonth = months ? remaining / months : 0;
    return { g, target, incoming, remaining, months, perMonth, pct: target ? Math.min(1, (g.saved_eur + incoming) / target) : 0, linked };
  });
}

export function emergencyTarget(d: Data) {
  const exp = d.recurring.filter(r => r.active && r.kind === "expense");
  const fixed = sum(exp.filter(r => r.every_months === 1).map(r => monthlyShare(r, d)));
  const rare = sum(exp.filter(r => r.every_months > 1).map(r => monthlyShare(r, d)));
  const cur = currentCycle(d);
  const months = [1, 2, 3].map(i => addMonths(cur + "-01", -i).slice(0, 7)).filter(m => d.tx.some(t => cycleKey(d, t.spent_on) === m));
  const v = (m: string) => sum(d.tx.filter(t => isVariable(t) && cycleKey(d, t.spent_on) === m).map(spend));
  const avgVariable = months.length ? sum(months.map(v)) / months.length : v(cur);
  return d.profile.emergency_months * (fixed + rare + avgVariable);
}

/** Free cash minus what upcoming/ongoing trips have already claimed from it. */
export function freeCash(d: Data, excludeTrip?: string) {
  const claimed = sum(d.trips.filter(t => t.id !== excludeTrip && t.end_date >= today()).map(t => t.from_cash_eur));
  return Math.max(0, d.profile.cash_now - claimed);
}

// ---------- "Can I afford X?" ----------
export function afford(d: Data, priceEur: number, by: string) {
  const b = budget(d);
  const months = Math.max(0, monthsBetween(today(), by));
  const surplus = b.income - b.committed - b.avgVariable;
  const thisMonthFree = Math.max(0, b.left);
  const afterSaving = freeCash(d) + thisMonthFree + Math.max(0, surplus - b.baseSaving) * months;
  const withSavingsCut = afterSaving + b.baseSaving * months;
  let verdict: "yes" | "tight" | "no"; let detail: string;
  if (priceEur <= afterSaving * 0.8) {
    verdict = "yes"; detail = "Fits without touching your savings plan.";
  } else if (priceEur <= afterSaving) {
    verdict = "tight"; detail = "Fits, but leaves almost no buffer by then.";
  } else if (priceEur <= withSavingsCut) {
    const delay = b.baseSaving > 0 ? Math.ceil((priceEur - afterSaving) / b.baseSaving) : 0;
    verdict = "tight"; detail = `Only by cutting savings — delays your goals by about ${delay} month${delay === 1 ? "" : "s"}.`;
  } else {
    const free = surplus - b.baseSaving;
    const need = priceEur - afterSaving;
    const n = free > 0 ? Math.ceil(need / free) : 0;
    detail = free > 0 ? `Short by ${fmt(need)}. At your current pace you could afford it in ~${n} more month${n === 1 ? "" : "s"}.`
      : `Short by ${fmt(need)}, and nothing is left over each month after commitments and savings.`;
    verdict = "no";
  }
  return { verdict, detail, available: afterSaving, months, surplus, b };
}

/** How much a trip can take without hurting savings, given the month it starts. */
export function tripCapacity(d: Data, startDate: string, excludeTrip?: string) {
  const b = budget(d, { excludeTrip });
  const months = Math.max(0, monthsBetween(today(), startDate));
  const monthly = Math.max(0, b.income - b.committed - b.avgVariable - b.baseSaving);
  const fromMonth = Math.max(0, b.left + monthly * months);
  return { b, months, fromMonth, saving: b.baseSaving, cash: freeCash(d, excludeTrip) };
}

// ---------- category budgets ----------
export function categoryBudgets(d: Data, month = currentCycle(d)) {
  return d.categories.filter(c => c.kind === "expense" && c.monthly_budget != null && c.monthly_budget > 0).map(c => {
    const txs = d.tx.filter(t => isSpend(t) && t.category === c.name && cycleKey(d, t.spent_on) === month);
    const spent = sum(txs.map(spend));
    return { c, spent, count: txs.filter(t => t.kind === "expense").length, budget: c.monthly_budget!, pct: spent / c.monthly_budget! };
  }).sort((a, b) => b.pct - a.pct);
}

// ---------- insights: where can I save ----------
export function insights(d: Data) {
  const { tx, recurring } = d;
  const thisM = currentCycle(d);
  const months6 = [5, 4, 3, 2, 1, 0].map(i => addMonths(thisM + "-01", -i).slice(0, 7));
  const exp = tx.filter(isSpend);
  const trend = months6.map(m => ({ m, total: sum(exp.filter(t => cycleKey(d, t.spent_on) === m).map(spend)) }));

  const byCat = (m: string) => {
    const o: Record<string, number> = {};
    for (const t of exp) if (cycleKey(d, t.spent_on) === m && !t.trip_id) o[t.category] = (o[t.category] || 0) + spend(t);
    return o;
  };
  const cur = byCat(thisM);
  const prev = [1, 2, 3].map(i => byCat(months6[5 - i]));
  const prevMonthsWithData = prev.filter(p => Object.keys(p).length).length || 1;
  const cats = [...new Set([...Object.keys(cur), ...prev.flatMap(Object.keys)])];
  const rows = cats.map(c => ({ cat: c, now: cur[c] || 0, avg: sum(prev.map(p => p[c] || 0)) / prevMonthsWithData }))
    .sort((a, b) => b.now - a.now || b.avg - a.avg);

  const b = budget(d);
  const tips: { title: string; detail: string; save?: number }[] = [];
  const now = parse(today()); const dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const progress = now.getDate() / dim;
  for (const r of rows) {
    if (r.avg > 20 && r.now > r.avg * 1.2 && r.now - r.avg > 15)
      tips.push({ title: `${r.cat} is up`, detail: `${fmt(r.now)} this month vs ${fmt(r.avg)} average — ${Math.round((r.now / r.avg - 1) * 100)}% higher.`, save: r.now - r.avg });
    else if (progress >= 0.33 && progress < 0.9 && r.avg > 30 && r.now / progress > r.avg * 1.25 && r.now > 20)
      tips.push({ title: `${r.cat} is on pace to overshoot`, detail: `At this pace you'll spend ~${fmt(r.now / progress)} (avg ${fmt(r.avg)}).` });
  }
  for (const cb of categoryBudgets(d)) if (cb.pct > 1)
    tips.push({ title: `${cb.c.name} over budget`, detail: `${fmt(cb.spent)} spent (${cb.count}×) of a ${fmt(cb.budget)} monthly budget.` });
  const subs = recurring.filter(r => r.active && r.kind === "expense" && r.category === "Subscriptions");
  if (subs.length) {
    const total = sum(subs.map(r => monthlyShare(r, d)));
    tips.push({ title: `${subs.length} subscription${subs.length > 1 ? "s" : ""}: ${fmt(total)}/month`, detail: "Cancel any you haven't used in the last month: " + subs.map(s => s.name).join(", ") + "." });
  }
  const eatOut = (cur["Eating out"] || 0), groceries = cur["Groceries"] || 0;
  if (eatOut > 60 && eatOut > groceries * 0.6)
    tips.push({ title: "Eating out vs groceries", detail: `Eating out (${fmt(eatOut)}) is ${Math.round(eatOut / Math.max(groceries, 1) * 100)}% of groceries. Cooking 2 more meals a week typically saves 40–80 €/month.`, save: eatOut * 0.3 });
  if (b.income > 0 && b.committee / b.income > 0.25)
    tips.push({ title: "Committees are a big share", detail: `Committees take ${Math.round(b.committee / b.income * 100)}% of income. Avoid joining another until one finishes.` });
  if (b.income > 0 && b.fixed / b.income > 0.5)
    tips.push({ title: "Fixed costs above 50% of income", detail: `Monthly bills are ${Math.round(b.fixed / b.income * 100)}% of income — rent, insurance and contracts are where the big savings are.` });
  if (b.income > 0 && b.safeMonth < 0)
    tips.push({ title: "Plan doesn't add up", detail: `Commitments + savings exceed income by ${fmt(-b.safeMonth)}/month. Lower the saving %, stretch a goal date, or cut a bill.` });
  const savingRate = b.incomeThisMonth > 0 ? (b.incomeThisMonth - b.spentThisMonth) / b.incomeThisMonth : null;
  return { trend, rows, tips, savingRate, b };
}
