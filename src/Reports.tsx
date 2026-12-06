import { useMemo, useState } from "react";
import { useStore, type Store } from "./App";
import { budget, committeeInfo, currentCycle, cycleKey, cycleRange, goalsInfo, monthlyShare, planRate, tripInfo } from "./calc";
import { Modal } from "./Plans";
import { type Tx, addMonths, bookDate, isSpend, spend, txMonth, dateLabel, firstOfMonth, fmt, isPartnerCat, iso, lastOfMonth, monthKey, monthLabel, parse, today } from "./lib";

type PeriodKey = "this-week" | "last-week" | "this-month" | "last-month" | string; // or "m:YYYY-MM"
interface Period { key: PeriodKey; label: string; start: string; end: string; prevStart: string; prevEnd: string; unit: "week" | "month"; m?: string; pm?: string }

function weekStart(d: string) { const x = parse(d); const dow = (x.getDay() + 6) % 7; x.setDate(x.getDate() - dow); return iso(x); }
const plusDays = (d: string, n: number) => { const x = parse(d); x.setDate(x.getDate() + n); return iso(x); };

function period(key: PeriodKey, st: Store): Period {
  const t = today();
  if (key === "this-week" || key === "last-week") {
    const s = key === "this-week" ? weekStart(t) : plusDays(weekStart(t), -7);
    const e = plusDays(s, 6);
    return { key, label: `${key === "this-week" ? "This week" : "Last week"} (${dateLabel(s)} – ${dateLabel(e)})`, start: s, end: e, prevStart: plusDays(s, -7), prevEnd: plusDays(s, -1), unit: "week" };
  }
  // budget months run salary to salary (see calc.cycleKey)
  const cur = currentCycle(st);
  const m = key === "this-month" ? cur : key === "last-month" ? addMonths(cur + "-01", -1).slice(0, 7) : key.slice(2);
  const pm = addMonths(m + "-01", -1).slice(0, 7);
  const r = cycleRange(st, m), pr = cycleRange(st, pm);
  return { key, label: monthLabel(m + "-01", true) + (r.bySalary ? ` (${dateLabel(r.start)} – ${dateLabel(r.end)})` : ""), start: r.start, end: r.end, prevStart: pr.start, prevEnd: pr.end, unit: "month", m, pm };
}

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const inP = (t: Tx, s: string, e: string) => t.spent_on >= s && t.spent_on <= e;
/** Entries in a period: budget months by salary cycle, weeks by date. */
const inPeriod = (st: Store, p: Period, prev = false) => (t: Tx) => p.unit === "month" ? cycleKey(st, t.spent_on) === (prev ? p.pm : p.m) : inP(t, prev ? p.prevStart : p.start, prev ? p.prevEnd : p.end);
const r0 = (n: number) => Math.round(n);

function analyse(st: Store, p: Period) {
  const tx = st.tx.filter(inPeriod(st, p)).sort((a, b) => a.spent_on.localeCompare(b.spent_on));
  const prev = st.tx.filter(inPeriod(st, p, true));
  const out = tx.filter(isSpend), inc = tx.filter(t => t.kind === "income");
  const spent = sum(out.map(spend)), earned = sum(inc.map(t => t.amount_eur));
  const prevSpent = sum(prev.filter(isSpend).map(spend));
  const group = (rows: Tx[], key: (t: Tx) => string) => {
    const o: Record<string, { eur: number; n: number; pkr: number }> = {};
    for (const t of rows) { const k = key(t); const sg = t.kind === "refund" ? -1 : 1; o[k] ||= { eur: 0, n: 0, pkr: 0 }; o[k].eur += sg * t.amount_eur; if (sg > 0) o[k].n++; if (t.currency === "PKR") o[k].pkr += sg * t.amount; }
    return Object.entries(o).sort((a, b) => b[1].eur - a[1].eur);
  };
  const byCat = group(out, t => t.category);
  const prevByCat = Object.fromEntries(group(prev.filter(isSpend), t => t.category).map(([k, v]) => [k, v.eur]));
  const partner = st.profile.partner_label || "Wife";
  const partnerRows = group(out.filter(t => isPartnerCat(t.category, partner)), t => t.category.split(" · ")[1] || t.category);
  const pkr = out.filter(t => t.currency === "PKR" && t.kind === "expense");
  const committeePaid = st.committees.map(c => ({ c, i: committeeInfo(c, st.payments, planRate(st)), paid: st.payments.filter(pp => pp.committee_id === c.id && pp.month >= firstOfMonth(p.start) && pp.month <= p.end).length }));
  const upcoming = st.recurring.filter(r => r.active && r.kind === "expense" && r.next_due > p.end && r.next_due <= addMonths(p.end, 1)).sort((a, b) => a.next_due.localeCompare(b.next_due));
  const trips = st.trips.filter(t => t.start_date <= p.end && t.end_date >= p.start);
  return { tx, out, inc, spent, earned, prevSpent, byCat, prevByCat, partner, partnerRows, pkr, committeePaid, upcoming, trips, group };
}

// ---------- simple, friendly text (for sharing with family) ----------
function simpleText(st: Store, p: Period) {
  const a = analyse(st, p);
  const L: string[] = [];
  L.push(`💰 Our money — ${p.label}`, "");
  L.push(`We spent ${fmt(a.spent, "EUR", 0)}${a.earned ? ` and ${fmt(a.earned, "EUR", 0)} came in` : ""}.`);
  const back = sum(a.out.filter(t => t.kind === "refund").map(t => t.amount_eur));
  if (back > 0) L.push(`(That's after ${fmt(back)} paid back to us, e.g. flatmates' share of the rent.)`);
  if (a.prevSpent > 0) {
    const d = a.spent - a.prevSpent;
    L.push(Math.abs(d) < 5 ? `About the same as last ${p.unit}.` : d < 0 ? `That's ${fmt(-d, "EUR", 0)} less than last ${p.unit} 👍` : `That's ${fmt(d, "EUR", 0)} more than last ${p.unit}.`);
  }
  if (a.byCat.length) {
    L.push("", "Where it went:");
    for (const [k, v] of a.byCat.slice(0, 7)) L.push(`• ${k}: ${fmt(v.eur, "EUR", 0)}${v.n > 1 ? ` (${v.n} times)` : ""}`);
    if (a.byCat.length > 7) L.push(`• Everything else: ${fmt(sum(a.byCat.slice(7).map(([, v]) => v.eur)), "EUR", 0)}`);
  }
  if (a.partnerRows.length) {
    L.push("", `For my ${a.partner.toLowerCase()} ❤️`);
    for (const [k, v] of a.partnerRows) L.push(`• ${k}: ${v.pkr ? `Rs ${r0(v.pkr).toLocaleString("en-GB")} (${fmt(v.eur, "EUR", 0)})` : fmt(v.eur, "EUR", 0)}${v.n > 1 ? `, ${v.n} times` : ""}`);
  }
  if (a.pkr.length) L.push("", `Spent in Pakistan rupees: Rs ${r0(sum(a.pkr.map(t => t.amount))).toLocaleString("en-GB")} (≈ ${fmt(sum(a.pkr.map(t => t.amount_eur)), "EUR", 0)}).`);
  const cps = a.committeePaid.filter(x => x.paid > 0 || (x.i.active && p.unit === "month"));
  if (cps.length) {
    L.push("", "Committees:");
    for (const { c, i, paid } of cps) L.push(`• ${c.name}: ${paid ? `paid ${fmt(c.monthly_amount * paid, c.currency)}` : "not paid yet"} — round ${Math.min(Math.max(i.round, 1), c.members)} of ${c.members}. ${i.received ? "We already got our pot." : `Our pot of ${fmt(i.pot, c.currency)} comes in ${monthLabel(c.payout_month, true)}.`}`);
  }
  const goals = goalsInfo(st).filter(g => g.target > 0);
  if (goals.length) {
    L.push("", "Saving for:");
    for (const g of goals) L.push(`• ${g.g.name}: ${fmt(g.g.saved_eur + g.incoming, "EUR", 0)} of ${fmt(g.target, "EUR", 0)} (${Math.round(g.pct * 100)}%)`);
  }
  for (const t of a.trips) { const i = tripInfo(t, st); L.push("", `✈ ${t.name}: spent ${fmt(i.spent, "EUR", 0)} of the ${fmt(i.funded, "EUR", 0)} we planned.`); }
  if (a.upcoming.length) {
    L.push("", "Coming up:");
    for (const r of a.upcoming.slice(0, 6)) L.push(`• ${dateLabel(r.next_due)}: ${r.name} ${fmt(r.amount, r.currency)}`);
  }
  L.push("", "— from kharcha");
  return L.join("\n");
}

// ---------- detailed markdown (for a consultant or an AI) ----------
function detailedMarkdown(st: Store, p: Period, includeNotes: boolean) {
  const a = analyse(st, p);
  const b = budget(st);
  const esc = (v: unknown) => String(v ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
  const table = (head: string[], rows: unknown[][]) => [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map(r => `| ${r.map(esc).join(" | ")} |`)].join("\n");
  const e2 = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
  const M: string[] = [];
  M.push(`# Personal finance data export — ${p.label}`, "");
  M.push("## 1. Metadata", table(["Field", "Value"], [
    ["Period", `${p.start} to ${p.end} (inclusive)`], ["Comparison period", `${p.prevStart} to ${p.prevEnd}`],
    ["Generated", new Date().toISOString()], ["Source", "kharcha (getkharcha.vercel.app)"],
    ["Reporting currency", "EUR. PKR entries are converted with the rate locked on each entry (column pkr_per_eur = PKR per 1 EUR)."],
    ["Household context", "Couple; husband lives in Germany (EUR income), wife and family in Pakistan (PKR expenses). Committees = rotating savings groups (ROSCA)."],
    ["Planning rate", `${e2(planRate(st))} PKR/EUR (${st.transfers.length ? "latest transfer, fee included" : st.profile.my_rate ? "fallback rate" : "market"})`],
    ["Transfers EUR→PKR in period", (() => { const ts = st.transfers.filter(t => t.sent_on >= p.start && t.sent_on <= p.end); return ts.length ? `${ts.length}: €${e2(ts.reduce((a, t) => a + t.eur_sent + t.fee_eur, 0))} → Rs ${r0(ts.reduce((a, t) => a + t.pkr_received, 0))}` : "none"; })()], ["Market rate today", `${e2(st.rate)} PKR/EUR`],
    ["Target saving rate", `${st.profile.saving_pct}% of income`], ["Emergency fund target", `${st.profile.emergency_months} months of expenses`],
    ["Private notes included", includeNotes ? "yes" : "no"],
  ]), "");
  M.push("## 2. Summary", table(["Metric", "EUR"], [
    ["Income (logged)", e2(a.earned)], ["Expenses (logged)", e2(a.spent)], ["Net", e2(a.earned - a.spent)],
    ["Expenses, comparison period", e2(a.prevSpent)], ["Change vs comparison", e2(a.spent - a.prevSpent)],
    ["Savings rate (net / income)", a.earned ? `${Math.round((a.earned - a.spent) / a.earned * 1000) / 10}%` : "n/a"],
    ["Expense entries", a.out.filter(t => t.kind === "expense").length], ["Paid back to you (refunds)", e2(sum(a.out.filter(t => t.kind === "refund").map(t => t.amount_eur)))], ["Entries in PKR", a.pkr.length], ["PKR spent (original)", r0(sum(a.pkr.map(t => t.amount)))],
  ]), "");
  M.push("## 3. Expenses by category", table(["Category", "EUR", "Share", "Count", "PKR (original)", "Comparison EUR", "Change EUR"],
    a.byCat.map(([k, v]) => [k, e2(v.eur), `${a.spent ? Math.round(v.eur / a.spent * 1000) / 10 : 0}%`, v.n, v.pkr ? r0(v.pkr) : "", e2(a.prevByCat[k] || 0), e2(v.eur - (a.prevByCat[k] || 0))])), "");
  if (a.partnerRows.length) M.push(`## 4. ${a.partner}-related spending`, table(["Item", "EUR", "Count", "PKR (original)"], a.partnerRows.map(([k, v]) => [k, e2(v.eur), v.n, v.pkr ? r0(v.pkr) : ""])), "");
  M.push("## 5. Top merchants", table(["Merchant", "EUR", "Count"], a.group(a.out.filter(t => t.merchant), t => t.merchant!).slice(0, 20).map(([k, v]) => [k, e2(v.eur), v.n])), "");
  if (p.unit === "month") {
    const weeks: Record<string, number> = {};
    for (const t of a.out) { const w = weekStart(t.spent_on); weeks[w] = (weeks[w] || 0) + t.amount_eur; }
    M.push("## 6. Expenses by week (week starting Monday)", table(["Week of", "EUR"], Object.entries(weeks).sort().map(([w, v]) => [w, e2(v)])), "");
  }
  M.push("## 7. Recurring commitments (current)", table(["Name", "Type", "Category", "Amount", "Paid back by others", "Currency", "Frequency", "Next due", "Monthly EUR equivalent (own share)", "Active"],
    st.recurring.map(r => [r.name, r.kind, r.category, r.amount, r.share_back ? `${r.share_back} (${r.share_with || "others"})` : "", r.currency, r.every_months === 0 ? "one-time" : r.every_months === 1 ? "monthly" : `every ${r.every_months} months`, r.next_due, e2(r.kind === "expense" ? monthlyShare(r, st) : r.amount / Math.max(1, r.every_months)), r.active])), "");
  M.push("## 8. Committees (ROSCA)", table(["Name", "Monthly", "Currency", "Members", "Start", "End", "Payout month", "Pot", "Pot EUR", "Paid rounds", "Status"],
    st.committees.map(c => { const i = committeeInfo(c, st.payments, planRate(st)); return [c.name, c.monthly_amount, c.currency, c.members, c.start_month.slice(0, 7), i.end.slice(0, 7), c.payout_month.slice(0, 7), i.pot, e2(i.potEur), i.paidCount, i.finished ? "finished" : i.active ? `round ${i.round}` : "not started"]; })), "");
  M.push("## 9. Savings goals", table(["Goal", "Type", "Target EUR", "Saved EUR", "Committee payout counted EUR", "Target date", "Needed per month EUR"],
    goalsInfo(st).map(g => [g.g.name, g.g.kind, e2(g.target), e2(g.g.saved_eur), e2(g.incoming), g.g.target_date || "", e2(g.perMonth)])), "");
  if (st.trips.length) M.push("## 10. Trips", table(["Trip", "From", "To", "Planned EUR", "Budget EUR", "From month EUR", "From saving EUR", "From cash EUR", "Spent EUR"],
    st.trips.map(t => { const i = tripInfo(t, st); return [t.name, t.start_date, t.end_date, e2(i.planned), e2(i.funded), e2(t.from_month_eur), e2(t.from_saving_eur), e2(t.from_cash_eur), e2(i.spent)]; })), "");
  M.push("## 11. Current monthly plan (this calendar month)", table(["Line", "EUR"], [
    ["Expected income", e2(b.income)], ["Monthly bills", e2(b.fixed)], ["Rare/one-time set-aside", e2(b.rareSetAside)], ["Committees", e2(b.committee)],
    ["Planned saving", e2(b.plannedSaving)], ["Saving moved to trips", e2(b.savingCut)], ["Safe to spend", e2(b.safeMonth)], ["Trip budget from this month", e2(b.tripFromMonth)],
    ["Day-to-day spent so far", e2(b.spentVariable)], ["Left", e2(b.left)], ["Avg day-to-day spend (last 3 months)", e2(b.avgVariable)],
  ]), "");
  const head = ["date", "type", "category", "merchant", "amount", "currency", "pkr_per_eur", "amount_eur", "shared", "trip", "from_bill", ...(includeNotes ? ["note"] : [])];
  M.push(`## 12. All entries (${a.tx.length})`, table(head, a.tx.map(t => [t.spent_on + (t.for_month && txMonth(t) !== t.spent_on.slice(0, 7) ? ` (for ${txMonth(t)})` : ""), t.kind, t.category, t.merchant || "", t.amount, t.currency, t.pkr_per_eur, e2(t.amount_eur), t.household_id ? "yes" : "no", st.trips.find(x => x.id === t.trip_id)?.name || "", t.recurring_id ? "yes" : "no", ...(includeNotes ? [t.note || ""] : [])])), "");
  M.push("## 13. Field definitions", "- amount: value in the original currency; amount_eur: EUR value at the entry's locked rate.", "- pkr_per_eur: PKR per 1 EUR used for that entry (market, the user's transfer rate, or derived from what was actually paid).", "- type refund: money paid back to the user (e.g. flatmates' share of rent); it reduces spending in its category.", "- from_bill: entry created by marking a recurring bill as paid. trip: expense belongs to a planned trip (funded separately from the monthly budget).", "- Monthly EUR equivalent: monthly bills in full; rare costs divided by their interval; one-time costs spread over the months until due.");
  return M.join("\n");
}

function download(name: string, text: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export default function Reports() {
  const s = useStore();
  const months = useMemo(() => {
    const cur = currentCycle(s);
    const set = new Set(s.tx.map(t => cycleKey(s, t.spent_on)));
    return [...set].sort().reverse().filter(m => m < addMonths(cur + "-01", -1).slice(0, 7));
  }, [s]);
  const [key, setKey] = useState<PeriodKey>("this-month");
  const [preview, setPreview] = useState<string | null>(null);
  const [notes, setNotes] = useState(false);
  const p = period(key, s);
  const fileBase = `kharcha-${p.start}_${p.end}`;

  return (
    <section className="card">
      <h3>Share or export</h3>
      <label>Period<select value={key} onChange={e => setKey(e.target.value)}>
        <option value="this-week">This week</option><option value="last-week">Last week</option>
        <option value="this-month">This month</option><option value="last-month">Last month</option>
        {months.map(m => <option key={m} value={`m:${m}`}>{monthLabel(m + "-01", true)}</option>)}
      </select></label>
      <div className="row gap wrap">
        <button className="btn primary" onClick={() => setPreview(simpleText(s, p))}>Simple report — for family</button>
        <button className="btn" onClick={() => download(`${fileBase}.md`, detailedMarkdown(s, p, notes), "text/markdown")}>Detailed report (.md)</button>
        <button className="btn" onClick={() => download(`${fileBase}.csv`, csv(s.tx.filter(inPeriod(s, p)), notes), "text/csv")}>Data (.csv)</button>
      </div>
      <label className="toggle"><input type="checkbox" checked={notes} onChange={e => setNotes(e.target.checked)} /><span>Include my private notes in detailed files</span></label>
      <p className="muted small">Simple = plain words, no accounting terms — share on WhatsApp or save as PDF. Detailed = tables and definitions for a consultant or an AI.</p>
      {preview && (
        <Modal title={p.label} onClose={() => setPreview(null)}>
          <pre className="report print-area">{preview}</pre>
          <div className="row gap wrap no-print">
            <button className="btn primary" onClick={() => navigator.share ? navigator.share({ title: `Our money — ${p.label}`, text: preview }).catch(() => {}) : navigator.clipboard.writeText(preview).then(() => s.toast("Copied"))}>Share</button>
            <button className="btn" onClick={() => navigator.clipboard.writeText(preview).then(() => s.toast("Copied — paste it anywhere"))}>Copy</button>
            <button className="btn" onClick={() => window.print()}>Save as PDF</button>
          </div>
        </Modal>
      )}
    </section>
  );
}

function csv(tx: Tx[], notes: boolean) {
  const head = ["date", "kind", "amount", "currency", "pkr_per_eur", "amount_eur", "category", "merchant", "shared", "trip_id", ...(notes ? ["note"] : [])];
  const esc = (v: unknown) => { const t = v == null ? "" : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  return [head.join(","), ...tx.map(t => [t.spent_on, t.kind, t.amount, t.currency, t.pkr_per_eur, t.amount_eur, t.category, t.merchant, t.household_id ? "yes" : "no", t.trip_id, ...(notes ? [t.note] : [])].map(esc).join(","))].join("\n");
}
