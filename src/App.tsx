import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  type Category, type Committee, type Goal, type Household, type Owed, type Transfer, type Trip, type Member, type Payment, type Profile, type Recurring, type Tx,
  addMonths, errMsg, pkrPerEur, supabase, today,
} from "./lib";
import type { Data } from "./calc";
import Home from "./Home";
import Plans from "./Plans";
import Insights from "./Insights";
import Settings from "./Settings";
import AddSheet from "./AddSheet";

export interface Store extends Data {
  session: Session; households: Household[]; members: Member[]; owed: Owed[];
  reload: () => Promise<void>; toast: (m: string) => void;
  openAdd: (preset?: Partial<Tx>) => void;
}
const Ctx = createContext<Store | null>(null);
export const useStore = () => useContext(Ctx)!;

type Tab = "home" | "plans" | "insights" | "settings";

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  if (session === undefined) return <div className="center muted">Loading…</div>;
  if (!session) return <Login />;
  return <Main session={session} />;
}

function Login() {
  const [err, setErr] = useState("");
  const configured = !!import.meta.env.VITE_SUPABASE_URL;
  async function go() {
    setErr("");
    const { error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin } });
    if (error) setErr(errMsg(error));
  }
  return (
    <div className="login">
      <img src="/favicon.svg" width={72} height={72} alt="" />
      <h1>kharcha</h1>
      <p className="muted">Spending in € and Rs, committees, savings plans — and what you can actually afford.</p>
      <button className="btn primary big" onClick={go} disabled={!configured}>
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
        Continue with Google
      </button>
      {!configured && <p className="err">App is not connected to its database yet.</p>}
      {err && <p className="err">{err}</p>}
      <p className="muted small" style={{ marginTop: 24 }}>Your data stays in the EU and is never sold. <a href="/privacy">Privacy</a></p>
    </div>
  );
}

function Main({ session }: { session: Session }) {
  const [tab, setTab] = useState<Tab>(() => (location.hash.slice(1) as Tab) || "home");
  const [data, setData] = useState<Omit<Store, "session" | "reload" | "toast" | "openAdd"> | null>(null);
  const [err, setErr] = useState("");
  const [toastMsg, setToastMsg] = useState("");
  const [add, setAdd] = useState<Partial<Tx> | null>(null);

  const toast = useCallback((m: string) => { setToastMsg(m); setTimeout(() => setToastMsg(""), 2600); }, []);

  const reload = useCallback(async () => {
    try {
      const since = addMonths(today(), -37);
      const q = <T,>(p: PromiseLike<{ data: T[] | null; error: { message: string } | null }>) =>
        Promise.resolve(p).then(r => { if (r.error) throw new Error(r.error.message); return r.data || []; });
      const [profiles, households, members, tx, recurring, goals, committees, payments, categories, trips, owed, transfers, rate] = await Promise.all([
        q<Profile>(supabase.from("profiles").select("*").eq("id", session.user.id)),
        q<Household>(supabase.from("households").select("*")),
        q<Member>(supabase.from("household_members").select("*")),
        q<Tx>(supabase.from("transactions").select("*").gte("spent_on", since).order("spent_on", { ascending: false }).order("created_at", { ascending: false }).limit(5000)),
        q<Recurring>(supabase.from("recurring").select("*").order("next_due")),
        q<Goal>(supabase.from("goals").select("*").order("created_at")),
        q<Committee>(supabase.from("committees").select("*").order("start_month")),
        q<Payment>(supabase.from("committee_payments").select("committee_id,month")),
        q<Category>(supabase.from("categories").select("*").order("name")),
        q<Trip>(supabase.from("trips").select("*").order("start_date", { ascending: false })),
        q<Owed>(supabase.from("owed").select("*").is("received_tx", null).order("due_from")),
        q<Transfer>(supabase.from("transfers").select("*").order("sent_on", { ascending: false }).limit(500)),
        pkrPerEur().catch(() => 300),
      ]);
      let profile = profiles[0];
      if (!profile) {
        const name = (session.user.user_metadata?.full_name as string) || session.user.email?.split("@")[0] || null;
        const { data: p, error } = await supabase.from("profiles").upsert({ id: session.user.id, display_name: name }).select().single();
        if (error) throw error;
        profile = p as Profile;
      }
      const num = <T extends object>(rows: T[], keys: (keyof T)[]) =>
        rows.map(r => { const o = { ...r }; for (const k of keys) if (o[k] != null) (o[k] as unknown) = Number(o[k]); return o; });
      setData({
        profile: num([profile], ["saving_pct", "emergency_months", "cash_now", "my_rate"])[0], households, members,
        categories: num(categories, ["monthly_budget"]), trips: num(trips, ["from_month_eur", "from_saving_eur", "from_cash_eur"]),
        tx: num(tx, ["amount", "amount_eur", "pkr_per_eur"]), recurring: num(recurring, ["amount", "share_back"]), owed: num(owed, ["amount"]), transfers: num(transfers, ["eur_sent", "fee_eur", "pkr_received"]),
        goals: num(goals, ["target_amount", "saved_eur"]), committees: num(committees, ["monthly_amount"]), payments, rate,
      });
      setErr("");
    } catch (e) { setErr(errMsg(e)); }
  }, [session]);

  useEffect(() => {
    (async () => {
      const code = localStorage.getItem("pendingJoin");
      if (code) {
        localStorage.removeItem("pendingJoin");
        const { error } = await supabase.rpc("join_household", { code });
        toast(error ? `Couldn't join household: ${error.message}` : "Joined the household");
      }
      await reload();
    })();
  }, [reload, toast]);
  useEffect(() => { location.hash = tab; window.scrollTo(0, 0); }, [tab]);
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === "visible") reload(); };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [reload]);

  if (!data) return <div className="center">{err ? <div className="card"><p className="err">{err}</p><button className="btn" onClick={reload}>Try again</button></div> : <span className="muted">Loading your money…</span>}</div>;

  const store: Store = { ...data, session, reload, toast, openAdd: p => setAdd(p || {}) };
  return (
    <Ctx.Provider value={store}>
      <main className="app">
        {err && <div className="banner err">{err} <button className="link" onClick={reload}>Retry</button></div>}
        {tab === "home" && <Home go={setTab} />}
        {tab === "plans" && <Plans />}
        {tab === "insights" && <Insights />}
        {tab === "settings" && <Settings />}
      </main>
      <nav className="tabs">
        <TabBtn t="home" cur={tab} set={setTab} label="Home" d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />
        <TabBtn t="plans" cur={tab} set={setTab} label="Plans" d="M4 5h16M4 12h16M4 19h10" />
        <button className="fab" aria-label="Add expense" onClick={() => setAdd({})}>+</button>
        <TabBtn t="insights" cur={tab} set={setTab} label="Insights" d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
        <TabBtn t="settings" cur={tab} set={setTab} label="Settings" d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
      </nav>
      {add && <AddSheet preset={add} onClose={() => setAdd(null)} />}
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </Ctx.Provider>
  );
}

function TabBtn({ t, cur, set, label, d }: { t: Tab; cur: Tab; set: (t: Tab) => void; label: string; d: string }) {
  return (
    <button className={"tab" + (t === cur ? " on" : "")} onClick={() => set(t)} aria-current={t === cur}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
      <span>{label}</span>
    </button>
  );
}
