import { useEffect, useState } from "react";
import { useStore } from "./App";
import { catList, errMsg, fmt, supabase } from "./lib";

export default function Settings() {
  const s = useStore();
  const p = s.profile;
  const [f, setF] = useState({ display_name: p.display_name || "", saving_pct: String(p.saving_pct), emergency_months: String(p.emergency_months), cash_now: String(p.cash_now), my_rate: p.my_rate ? String(p.my_rate) : "", partner_label: p.partner_label || "Wife" });
  const [busy, setBusy] = useState(false);
  const up = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });
  async function save() {
    setBusy(true);
    const { error } = await supabase.from("profiles").update({
      display_name: f.display_name.trim() || null,
      saving_pct: Math.min(100, Math.max(0, Number(f.saving_pct) || 0)),
      emergency_months: Math.min(24, Math.max(1, parseInt(f.emergency_months) || 3)),
      cash_now: Number(f.cash_now.replace(",", ".")) || 0,
      my_rate: Number(f.my_rate.replace(",", ".")) > 0 ? Number(f.my_rate.replace(",", ".")) : null,
      partner_label: f.partner_label.trim().slice(0, 20) || "Wife",
    }).eq("id", p.id);
    setBusy(false);
    if (error) return s.toast(errMsg(error));
    await s.reload(); s.toast("Settings saved");
  }
  return (
    <>
      <header className="top"><h1>Settings</h1></header>
      <form className="card form" onSubmit={e => { e.preventDefault(); save(); }}>
        <h3>You</h3>
        <label>Name<input value={f.display_name} onChange={e => up("display_name", e.target.value)} maxLength={40} /></label>
        <div className="grid2">
          <label>Save each month (% of income)<input inputMode="numeric" value={f.saving_pct} onChange={e => up("saving_pct", e.target.value)} /></label>
          <label>Emergency fund (months)<input inputMode="numeric" value={f.emergency_months} onChange={e => up("emergency_months", e.target.value)} /></label>
        </div>
        <label>Free cash right now (€) — used for "Can I afford it?" and trips<input inputMode="decimal" value={f.cash_now} onChange={e => up("cash_now", e.target.value)} /></label>
        <div className="grid2">
          <label>Fallback rate (Rs per 1 €)<input inputMode="decimal" value={f.my_rate} onChange={e => up("my_rate", e.target.value)} placeholder={`market ≈ ${s.rate.toFixed(1)}`} /></label>
          <label>Partner categories label<input value={f.partner_label} onChange={e => up("partner_label", e.target.value)} maxLength={20} /></label>
        </div>
        <p className="muted small">Rupee payments use the real rate of your latest logged transfer (Home → Money sent to Pakistan). This fallback is only used before your first transfer; leave it empty to use the market rate.</p>
        <button className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
      </form>
      <CategoriesCard />
      <HouseholdCard />
      <PushCard />
      <section className="card">
        <h3>Your data</h3>
        <p className="muted small">Signed in as {s.session.user.email}. Stored in Supabase (EU, Frankfurt), only visible to you and household members for shared items.</p>
        <div className="row gap wrap">
          <button className="btn" onClick={() => exportCsv(s.tx)}>Export CSV</button>
          <button className="btn" onClick={() => supabase.auth.signOut()}>Sign out</button>
          <a className="btn" href="/privacy">Privacy</a>
        </div>
      </section>
      <p className="muted small center-text">kharcha v{__APP_VERSION__}</p>
    </>
  );
}

function CategoriesCard() {
  const s = useStore();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const cats = catList("expense", s.profile, s.categories);
  const row = (n: string) => s.categories.find(c => c.kind === "expense" && c.name === n);
  async function setBudget(n: string, v: string) {
    const val = v.trim() === "" ? null : Math.max(0, Number(v.replace(",", ".")) || 0);
    const r = row(n);
    if (!r && val == null) return;
    const { error } = r
      ? await supabase.from("categories").update({ monthly_budget: val }).eq("id", r.id)
      : await supabase.from("categories").insert({ kind: "expense", name: n, custom: false, monthly_budget: val });
    if (error) return s.toast(errMsg(error));
    await s.reload(); s.toast(val == null ? `Budget removed for ${n}` : `Budget for ${n}: ${fmt(val, "EUR", 0)}/month`);
  }
  async function add(kind: "expense" | "income") {
    const n = name.trim(); if (!n) return;
    setBusy(true);
    const { error } = await supabase.from("categories").insert({ kind, name: n, custom: true });
    setBusy(false);
    if (error) return s.toast(/duplicate/i.test(error.message) ? "That category already exists" : errMsg(error));
    setName(""); await s.reload(); s.toast(`Added ${n}`);
  }
  async function remove(id: string, n: string) {
    const used = s.tx.filter(t => t.category === n).length;
    if (!confirmRemove(n, used)) return;
    const { error } = await supabase.from("categories").delete().eq("id", id);
    if (error) return s.toast(errMsg(error));
    await s.reload(); s.toast(`Removed ${n}${used ? " (old entries keep it)" : ""}`);
  }
  const [armed, setArmed] = useState<string | null>(null);
  function confirmRemove(n: string, _used: number) { if (armed === n) return true; setArmed(n); setTimeout(() => setArmed(null), 3000); return false; }
  return (
    <section className="card">
      <div className="row between"><h3>Categories & budgets</h3><button className="link" onClick={() => setOpen(!open)}>{open ? "Close" : "Edit"}</button></div>
      <p className="muted small">Add your own categories, and give any category a monthly budget — great for things that happen a random number of times (gifts, food, flowers). Home shows how much and how many times.</p>
      {open && <>
        <div className="row gap"><input value={name} onChange={e => setName(e.target.value)} placeholder="New category, e.g. Wife · Perfume" maxLength={40} />
          <button className="btn primary" onClick={() => add("expense")} disabled={busy || !name.trim()}>Add</button>
          <button className="btn" onClick={() => add("income")} disabled={busy || !name.trim()} title="Add as income category">+ Income</button></div>
        <div className="cat-table">
          {cats.map(n => { const r = row(n); return (
            <div key={n} className="cat-row">
              <span className="grow">{n}</span>
              <input className="budget" inputMode="decimal" defaultValue={r?.monthly_budget ?? ""} placeholder="€ / month" aria-label={`Monthly budget for ${n}`}
                onBlur={e => { if ((e.target.value || null) !== (r?.monthly_budget != null ? String(r.monthly_budget) : null)) setBudget(n, e.target.value); }} />
              {r?.custom ? <button className={"icon-btn" + (armed === n ? " danger-bg" : "")} aria-label={`Remove ${n}`} title={armed === n ? "Tap again to remove" : "Remove"} onClick={() => remove(r.id, n)}>✕</button> : <span className="icon-spacer" />}
            </div>); })}
          {s.categories.filter(c => c.kind === "income" && c.custom).map(c => (
            <div key={c.id} className="cat-row"><span className="grow">{c.name} <span className="muted small">(income)</span></span><span className="icon-spacer" /><button className={"icon-btn" + (armed === c.name ? " danger-bg" : "")} onClick={() => remove(c.id, c.name)} aria-label={`Remove ${c.name}`}>✕</button></div>
          ))}
        </div>
      </>}
    </section>
  );
}

function exportCsv(tx: ReturnType<typeof useStore>["tx"]) {
  const head = ["date", "kind", "amount", "currency", "pkr_per_eur", "amount_eur", "category", "merchant", "note", "shared"];
  const esc = (v: unknown) => { const t = v == null ? "" : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const lines = [head.join(","), ...tx.map(t => [t.spent_on, t.kind, t.amount, t.currency, t.pkr_per_eur, t.amount_eur, t.category, t.merchant, t.note, t.household_id ? "yes" : "no"].map(esc).join(","))];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
  a.download = `kharcha-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
}

function HouseholdCard() {
  const s = useStore();
  const h = s.households[0];
  const [name, setName] = useState("Our home"); const [code, setCode] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const [armed, setArmed] = useState(false);
  async function create() {
    setBusy(true); setErr("");
    const { error } = await supabase.from("households").insert({ name: name.trim() || "Household" });
    if (error) { setErr(errMsg(error)); setBusy(false); return; }
    await s.reload(); setBusy(false); s.toast("Household created");
  }
  async function join() {
    setBusy(true); setErr("");
    const { error } = await supabase.rpc("join_household", { code, my_name: s.profile.display_name });
    if (error) { setErr(errMsg(error)); setBusy(false); return; }
    await s.reload(); setBusy(false); s.toast("Joined household");
  }
  async function leave() {
    if (!armed) { setArmed(true); return; }
    const { error } = await supabase.from("household_members").delete().eq("household_id", h.id).eq("user_id", s.session.user.id);
    if (error) return s.toast(errMsg(error));
    await s.reload();
  }
  if (h) {
    const members = s.members.filter(m => m.household_id === h.id);
    const invite = `${location.origin}/?join=${h.invite_code}`;
    return (
      <section className="card">
        <h3>Household · {h.name}</h3>
        <p className="small">Members: {members.map(m => m.display_name || "Member").join(", ")}</p>
        <p className="muted small">Shared expenses, bills and goals are visible to everyone here. Your personal entries and committees stay private.</p>
        {members.length < 2 && <>
          <p className="small">Invite your partner — they sign in with Google, then enter this code in Settings:</p>
          <p className="code">{h.invite_code}</p>
          <button className="btn small" onClick={() => navigator.share ? navigator.share({ title: "Join my kharcha household", text: `Code: ${h.invite_code}`, url: invite }).catch(() => {}) : navigator.clipboard.writeText(invite).then(() => s.toast("Invite link copied"))}>Share invite</button>
        </>}
        <button className={"btn small" + (armed ? " danger" : "")} onClick={leave}>{armed ? "Tap again to leave" : "Leave household"}</button>
      </section>
    );
  }
  return (
    <section className="card form">
      <h3>Shared household</h3>
      <p className="muted small">Share rent, groceries and goals with your partner. Personal entries stay private.</p>
      <div className="row gap"><input value={name} onChange={e => setName(e.target.value)} aria-label="Household name" /><button className="btn primary" onClick={create} disabled={busy}>Create</button></div>
      <div className="row gap"><input value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="Have a code? e.g. 3FA9C21B" aria-label="Invite code" /><button className="btn" onClick={join} disabled={busy || code.length < 6}>Join</button></div>
      {err && <p className="err">{err}</p>}
    </section>
  );
}

const VAPID = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
function b64ToBytes(b: string) { const s = atob((b + "=".repeat((4 - b.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(s, c => c.charCodeAt(0)); }

function PushCard() {
  const s = useStore();
  const [state, setState] = useState<"checking" | "unsupported" | "ios-install" | "off" | "on" | "denied">("checking");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    (async () => {
      const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone;
      const ios = /iPhone|iPad/.test(navigator.userAgent);
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) return setState(ios && !standalone ? "ios-install" : "unsupported");
      if (Notification.permission === "denied") return setState("denied");
      const reg = await navigator.serviceWorker.ready;
      setState((await reg.pushManager.getSubscription()) ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, []);
  async function enable() {
    if (!VAPID) return s.toast("Push isn't configured on the server yet");
    setBusy(true);
    try {
      if ((await Notification.requestPermission()) !== "granted") { setState("denied"); setBusy(false); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID) });
      const j = sub.toJSON();
      const { error } = await supabase.from("push_subscriptions").upsert({ endpoint: j.endpoint, p256dh: j.keys!.p256dh, auth: j.keys!.auth, user_id: s.session.user.id });
      if (error) throw error;
      setState("on"); s.toast("Reminders on");
    } catch (e) { s.toast(errMsg(e)); }
    setBusy(false);
  }
  async function disable() {
    setBusy(true);
    const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription();
    if (sub) { await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint); await sub.unsubscribe(); }
    setState("off"); setBusy(false);
  }
  async function test() {
    const { data } = await supabase.auth.getSession();
    const r = await fetch("/api/cron-reminders?test=1", { method: "POST", headers: { Authorization: `Bearer ${data.session?.access_token}` } });
    s.toast(r.ok ? "Test sent — check your notifications" : "Test failed");
  }
  return (
    <section className="card">
      <h3>Reminders</h3>
      <p className="muted small">A push each morning when a bill, rare cost or committee payment is coming up, and in your committee payout month.</p>
      {state === "ios-install" && <p className="small">On iPhone: tap <b>Share → Add to Home Screen</b>, open kharcha from the home screen, then come back here.</p>}
      {state === "unsupported" && <p className="small">This browser can't receive push notifications. Install the app to your home screen in Chrome or Safari.</p>}
      {state === "denied" && <p className="small err">Notifications are blocked — allow them for this site in your browser/phone settings.</p>}
      {state === "off" && <button className="btn primary" onClick={enable} disabled={busy}>Turn on reminders</button>}
      {state === "on" && <div className="row gap"><span className="pill ok">On for this device</span><button className="btn small" onClick={test}>Send test</button><button className="btn small ghost" onClick={disable} disabled={busy}>Turn off</button></div>}
    </section>
  );
}
