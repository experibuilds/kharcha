import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "./App";
import { type Cur, type Kind, type Tx, EXPENSE_CATS, INCOME_CATS, errMsg, fmt, pkrPerEur, supabase, toEur, today } from "./lib";

export default function AddSheet({ preset, onClose }: { preset: Partial<Tx>; onClose: () => void }) {
  const s = useStore();
  const editing = !!preset.id;
  const lastCur = (localStorage.getItem("lastCur") as Cur) || "EUR";
  const [kind, setKind] = useState<Kind>(preset.kind || "expense");
  const [amount, setAmount] = useState(preset.amount ? String(preset.amount) : "");
  const [cur, setCur] = useState<Cur>(preset.currency || lastCur);
  const [cat, setCat] = useState(preset.category || "");
  const [merchant, setMerchant] = useState(preset.merchant || "");
  const [note, setNote] = useState(preset.note || "");
  const [date, setDate] = useState(preset.spent_on || today());
  const [shared, setShared] = useState(preset.id ? !!preset.household_id : localStorage.getItem("lastShared") === "1");
  const [more, setMore] = useState(editing);
  const [rate, setRate] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const amtRef = useRef<HTMLInputElement>(null);
  const household = s.households[0];

  useEffect(() => { amtRef.current?.focus(); }, []);
  useEffect(() => {
    let live = true; setRate(null);
    pkrPerEur(date).then(r => live && setRate(r)).catch(() => live && setRate(s.rate));
    return () => { live = false; };
  }, [date, s.rate]);

  // most-used categories first
  const cats = useMemo(() => {
    const base = kind === "expense" ? EXPENSE_CATS : INCOME_CATS;
    const count: Record<string, number> = {};
    for (const t of s.tx) if (t.kind === kind) count[t.category] = (count[t.category] || 0) + 1;
    return [...base].sort((a, b) => (count[b] || 0) - (count[a] || 0));
  }, [kind, s.tx]);

  const merchants = useMemo(() => [...new Set(s.tx.filter(t => t.merchant && (!cat || t.category === cat)).map(t => t.merchant!))].slice(0, 30), [s.tx, cat]);
  const n = parseFloat(amount.replace(",", "."));
  const valid = n > 0 && !!cat && !!rate;

  async function save() {
    if (!valid || busy) return;
    setBusy(true); setErr("");
    try {
      const row = {
        kind, amount: n, currency: cur, pkr_per_eur: rate!, amount_eur: Math.round(toEur(n, cur, rate!) * 100) / 100,
        category: cat, merchant: merchant.trim() || null, note: note.trim() || null, spent_on: date,
        household_id: shared && household ? household.id : null,
      };
      const { error } = editing
        ? await supabase.from("transactions").update(row).eq("id", preset.id!)
        : await supabase.from("transactions").insert(row);
      if (error) throw error;
      localStorage.setItem("lastCur", cur); localStorage.setItem("lastShared", shared ? "1" : "0");
      await s.reload(); s.toast(editing ? "Updated" : `Saved ${fmt(n, cur)}`); onClose();
    } catch (e) { setErr(errMsg(e)); setBusy(false); }
  }
  async function del() {
    if (!confirmDel()) return;
    setBusy(true);
    const { error } = await supabase.from("transactions").delete().eq("id", preset.id!);
    if (error) { setErr(errMsg(error)); setBusy(false); return; }
    await s.reload(); s.toast("Deleted"); onClose();
  }
  const [armed, setArmed] = useState(false);
  function confirmDel() { if (armed) return true; setArmed(true); setTimeout(() => setArmed(false), 3000); return false; }

  return (
    <div className="sheet-bg" onClick={onClose}>
      <form className="sheet" onClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); save(); }}>
        <div className="sheet-head">
          <div className="seg">
            <button type="button" className={kind === "expense" ? "on" : ""} onClick={() => { setKind("expense"); setCat(""); }}>Expense</button>
            <button type="button" className={kind === "income" ? "on" : ""} onClick={() => { setKind("income"); setCat(""); }}>Income</button>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="amount-row">
          <button type="button" className="cur" onClick={() => setCur(cur === "EUR" ? "PKR" : "EUR")} aria-label="Switch currency">{cur === "EUR" ? "€" : "Rs"}</button>
          <input ref={amtRef} className="amount" inputMode="decimal" placeholder="0" value={amount}
            onChange={e => setAmount(e.target.value.replace(/[^\d.,]/g, ""))} aria-label="Amount" />
        </div>
        <p className="muted small fx-line">
          {rate ? (cur === "PKR" && n > 0 ? `≈ ${fmt(n / rate)} · ` : "") + `1 € = Rs ${rate.toFixed(1)} on ${date === today() ? "today" : date}` : "Getting exchange rate…"}
        </p>

        <div className="chips">
          {cats.map(c => <button type="button" key={c} className={"chip" + (cat === c ? " on" : "")} onClick={() => setCat(c)}>{c}</button>)}
        </div>

        {household && (
          <label className="toggle">
            <input type="checkbox" checked={shared} onChange={e => setShared(e.target.checked)} />
            <span>Shared household ({household.name})</span>
          </label>
        )}

        {!more ? <button type="button" className="link" onClick={() => setMore(true)}>+ shop, date, note</button> : (
          <div className="grid2">
            <label>Shop / merchant
              <input list="merchants" value={merchant} onChange={e => setMerchant(e.target.value)} placeholder="e.g. Lidl" maxLength={60} />
              <datalist id="merchants">{merchants.map(m => <option key={m} value={m} />)}</datalist>
            </label>
            <label>Date<input type="date" value={date} max={today()} onChange={e => setDate(e.target.value || today())} /></label>
            <label className="span2">Note (private, never sent to AI)<input value={note} onChange={e => setNote(e.target.value)} maxLength={200} /></label>
          </div>
        )}

        {err && <p className="err">{err}</p>}
        <div className="row gap">
          {editing && <button type="button" className={"btn " + (armed ? "danger" : "")} onClick={del} disabled={busy}>{armed ? "Tap again to delete" : "Delete"}</button>}
          <button className="btn primary grow" disabled={!valid || busy}>{busy ? "Saving…" : !n ? "Enter amount" : !cat ? "Pick a category" : editing ? "Update" : "Save"}</button>
        </div>
      </form>
    </div>
  );
}
