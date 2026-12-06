import { createClient } from "@supabase/supabase-js";

export const supabase = createClient(
  import.meta.env?.VITE_SUPABASE_URL || "https://placeholder.supabase.co",
  import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY || "placeholder",
);

export type Cur = "EUR" | "PKR";
export type Kind = "expense" | "income" | "refund";
/** Signed spending in EUR: expenses count up, money paid back (refund) counts down. */
export const spend = (t: { kind: Kind; amount_eur: number }) => (t.kind === "expense" ? t.amount_eur : t.kind === "refund" ? -t.amount_eur : 0);
export const isSpend = (t: { kind: Kind }) => t.kind === "expense" || t.kind === "refund";

export interface Profile { id: string; display_name: string | null; saving_pct: number; emergency_months: number; cash_now: number; my_rate: number | null; partner_label: string }
export interface Household { id: string; name: string; invite_code: string; created_by: string }
export interface Member { household_id: string; user_id: string; display_name: string | null }
export interface Tx {
  id: string; user_id: string; household_id: string | null; kind: Kind; amount: number; currency: Cur;
  pkr_per_eur: number; amount_eur: number; category: string; merchant: string | null; note: string | null;
  spent_on: string; recurring_id: string | null; trip_id: string | null;
  for_month: string | null; // a bill paid early/late can count for another month
  covers: string | null;    // one payment for several months, e.g. "2026-09,2026-10,2026-11"
}
export interface Owed {
  id: string; user_id: string; household_id: string | null; from_name: string; amount: number; currency: Cur; category: string;
  recurring_id: string | null; for_tx: string | null; due_from: string; received_tx: string | null;
}
export interface Recurring {
  id: string; user_id: string; household_id: string | null; kind: Kind; name: string; amount: number; currency: Cur;
  category: string; every_months: number; next_due: string; remind_days: number; active: boolean;
  share_back: number; share_with: string | null;
}
export interface Goal {
  id: string; user_id: string; household_id: string | null; kind: "goal" | "emergency"; name: string;
  target_amount: number | null; target_date: string | null; saved_eur: number;
}
export interface Committee {
  id: string; user_id: string; name: string; monthly_amount: number; currency: Cur; members: number;
  member_names: string | null; start_month: string; payout_month: string; due_day: number; goal_id: string | null;
}
export interface Payment { committee_id: string; month: string }
export interface Transfer {
  id: string; user_id: string; household_id: string | null; sent_on: string; eur_sent: number; fee_eur: number;
  pkr_received: number; service: string; note: string | null;
}
/** Real rate of a transfer, fee included: rupees received per euro that left your account. */
export const transferRate = (t: Transfer) => t.pkr_received / (t.eur_sent + t.fee_eur);
/** TapTapSend charges 1 € on transfers under 170 €. */
export const defaultFee = (eur: number) => (eur > 0 && eur < 170 ? 1 : 0);
export interface Category { id: string; user_id: string; household_id: string | null; kind: Kind; name: string; custom: boolean; monthly_budget: number | null }
export interface PlanLine { label: string; amount: number; currency: Cur }
export interface Trip {
  id: string; user_id: string; household_id: string | null; name: string; start_date: string; end_date: string;
  plan: PlanLine[]; from_month_eur: number; from_saving_eur: number; from_cash_eur: number;
}

export const EXPENSE_CATS = [
  "Groceries", "Rent", "Utilities", "Transport", "Eating out", "Shopping", "Subscriptions", "Health",
  "Insurance", "Family / home", "Education", "Travel", "Entertainment", "Gifts", "Other",
];
export const INCOME_CATS = ["Salary", "Freelance", "Gift", "Other income"];
export const PARTNER_SUBS = ["Pocket money", "Mobile package", "Gift", "Food", "Flowers", "Shopping", "Other"];
export const partnerCats = (label: string) => PARTNER_SUBS.map(x => `${label || "Wife"} · ${x}`);
export const isPartnerCat = (c: string, label: string) => c.startsWith(`${label || "Wife"} · `);

// All category names for a kind: partner group + defaults + custom ones (no duplicates).
export function catList(kind: Kind, profile: Profile, custom: Category[]) {
  const base = kind === "income" ? INCOME_CATS : [...partnerCats(profile.partner_label), ...EXPENSE_CATS];
  if (kind === "refund") kind = "expense";
  const extra = custom.filter(c => c.kind === kind && c.custom).map(c => c.name);
  return [...new Set([...base, ...extra])];
}

// ---------- dates ----------
export const today = () => iso(new Date());
export function iso(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function parse(s: string) { const [y, m, d] = s.slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d || 1); }
export const monthKey = (s: string) => s.slice(0, 7);
/** The month an entry counts for: its "for month" if set (e.g. December rent paid on 30 Nov), else the day it happened. */
export const txMonth = (t: { spent_on: string; for_month?: string | null }) => (t.for_month || t.spent_on).slice(0, 7);
/** Months a bill entry pays for (a multi-month payment covers several). */
export const coveredMonths = (t: { spent_on: string; for_month?: string | null; covers?: string | null }) => (t.covers ? t.covers.split(",") : [txMonth(t)]);
export const bookDate = (t: { spent_on: string; for_month?: string | null }) => t.for_month && t.for_month.slice(0, 7) !== t.spent_on.slice(0, 7) ? t.for_month : t.spent_on;
export function addMonths(s: string, n: number) {
  const d = parse(s); const day = d.getDate();
  const t = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  t.setDate(Math.min(day, last)); return iso(t);
}
export function monthsBetween(a: string, b: string) { // whole months from a's month to b's month
  const x = parse(a), y = parse(b); return (y.getFullYear() - x.getFullYear()) * 12 + y.getMonth() - x.getMonth();
}
export const firstOfMonth = (s: string) => s.slice(0, 7) + "-01";
export function daysUntil(s: string) { return Math.round((parse(s).getTime() - parse(today()).getTime()) / 864e5); }
export function monthLabel(s: string, long = false) {
  return parse(s).toLocaleDateString("en-GB", { month: long ? "long" : "short", year: long ? "numeric" : "2-digit" });
}
export const lastOfMonth = (s: string) => iso(new Date(parse(s).getFullYear(), parse(s).getMonth() + 1, 0));
export function dateLabel(s: string) { return parse(s).toLocaleDateString("en-GB", { day: "numeric", month: "short" }); }

// ---------- money ----------
/** Euro amounts always show cents (never rounded); rupees show whole numbers unless they have paisa. */
export function fmt(n: number, cur: Cur = "EUR", _digits?: number) {
  const d = cur === "EUR" ? 2 : Number.isInteger(Math.round(n * 100) / 100) ? 0 : 2;
  const s = Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d });
  return (n < 0 ? "−" : "") + (cur === "EUR" ? "€" + s : "Rs " + s);
}
export const toEur = (amount: number, cur: Cur, pkrPerEur: number) => (cur === "EUR" ? amount : amount / pkrPerEur);

// ---------- FX: PKR per 1 EUR on a date (locked into each entry) ----------
const fxMem: Record<string, number> = (() => { try { return JSON.parse(localStorage.getItem("fx") || "{}"); } catch { return {}; } })();
export async function pkrPerEur(date: string = today()): Promise<number> {
  const key = date > today() ? today() : date;
  if (fxMem[key]) return fxMem[key];
  let rate = 0;
  try {
    const r = await fetch(`/api/fx?date=${key}`);
    if (r.ok) rate = (await r.json()).pkr_per_eur;
  } catch { /* fall through */ }
  if (!rate) {
    const tag = key === today() ? "latest" : key;
    const r = await fetch(`https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${tag}/v1/currencies/eur.min.json`);
    if (!r.ok) throw new Error("Exchange rate unavailable");
    rate = (await r.json()).eur.pkr;
  }
  fxMem[key] = rate;
  try { localStorage.setItem("fx", JSON.stringify(fxMem)); } catch { /* private mode */ }
  return rate;
}

export function errMsg(e: unknown) {
  const m = (e as { message?: string })?.message || String(e);
  if (/Failed to fetch|NetworkError/i.test(m)) return "No connection — check your internet and try again.";
  return m;
}
