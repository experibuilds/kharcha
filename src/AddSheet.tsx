import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "./App";
import { type Cur, type Kind, type Tx, addMonths, coveredMonths, catList, dateLabel, errMsg, fmt, iso, parse, pkrPerEur, supabase, toEur, today } from "./lib";

type RateMode = "market" | "mine" | "custom" | "both";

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
  const [more, setMore] = useState(editing && !!(preset.merchant || preset.note));
  const [market, setMarket] = useState<number | null>(null);
  const [rateMode, setRateMode] = useState<RateMode>(() => {
    if (editing && preset.pkr_per_eur) return "custom";
    const m = localStorage.getItem("rateMode") as RateMode | null;
    return m === "mine" && !s.profile.my_rate ? "market" : m || (s.profile.my_rate ? "mine" : "market");
  });
  const [customRate, setCustomRate] = useState(preset.pkr_per_eur ? String(Math.round(preset.pkr_per_eur * 100) / 100) : s.profile.my_rate ? String(s.profile.my_rate) : "");
  const [eurPaid, setEurPaid] = useState("");
  const [rateOpen, setRateOpen] = useState(false);
  const [saveMine, setSaveMine] = useState(false);
  const [newCat, setNewCat] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [armed, setArmed] = useState(false);
  const amtRef = useRef<HTMLInputElement>(null);
  const household = s.households[0];

  useEffect(() => { if (!editing) amtRef.current?.focus(); }, [editing]);
  useEffect(() => {
    let live = true; setMarket(null);
    pkrPerEur(date).then(r => live && setMarket(r)).catch(() => live && setMarket(s.rate));
    return () => { live = false; };
  }, [date, s.rate]);

  // trips covering the chosen date
  const trip = useMemo(() => s.trips.find(t => date >= t.start_date && date <= t.end_date) || null, [s.trips, date]);
  const [inTrip, setInTrip] = useState<boolean>(preset.id ? !!preset.trip_id : true);
  const [billId, setBillId] = useState<string>(preset.recurring_id || "");
  const [forM, setForM] = useState<string>((preset.for_month || preset.spent_on || today()).slice(0, 7));
  const firstDate = useRef(true);
  useEffect(() => { if (firstDate.current) { firstDate.current = false; return; } setForM(date.slice(0, 7)); }, [date]);
  const bills = useMemo(() => s.recurring.filter(r => r.kind === kind && r.category === cat), [s.recurring, kind, cat]);

  // most-used categories first
  const cats = useMemo(() => {
    const base = catList(kind, s.profile, s.categories);
    const count: Record<string, number> = {};
    for (const t of s.tx) if (t.kind === kind) count[t.category] = (count[t.category] || 0) + 1;
    const list = [...base].sort((a, b) => (count[b] || 0) - (count[a] || 0));
    if (preset.category && !list.includes(preset.category)) list.unshift(preset.category);
    return list;
  }, [kind, s.tx, s.profile, s.categories, preset.category]);

  // Buttons: categories you have bills for (plus the selected one); everything else in a dropdown.
  const billCats = useMemo(() => new Set(s.recurring.filter(r => r.active && r.kind === (kind === "income" ? "income" : "expense")).map(r => r.category)), [s.recurring, kind]);
  const quick = cats.filter(c => billCats.has(c));
  const moreCats = cats.filter(c => !quick.includes(c));
  const merchants = useMemo(() => [...new Set(s.tx.filter(t => t.merchant && (!cat || t.category === cat)).map(t => t.merchant!))].slice(0, 30), [s.tx, cat]);
  const n = parseFloat(amount.replace(",", "."));
  const num = (x: string) => parseFloat(x.replace(",", "."));

  // effective rate (PKR per 1 EUR)
  const rate: number | null = cur === "EUR" ? market
    : rateMode === "market" ? market
    : rateMode === "mine" ? s.profile.my_rate
    : rateMode === "custom" ? (num(customRate) > 0 ? num(customRate) : null)
    : (n > 0 && num(eurPaid) > 0 ? n / num(eurPaid) : null);
  const valid = n > 0 && !!cat && !!rate;
  const rateLabel = rateMode === "market" ? `market rate ${date === today() ? "today" : dateLabel(date)}` : rateMode === "mine" ? "your rate" : rateMode === "custom" ? "custom rate" : "from the two amounts";

  async function save() {
    if (!valid || busy) return;
    if (kind !== "refund" && billId) {
      const m = forM;
      const dupe = s.tx.find(t => t.id !== preset.id && t.recurring_id === billId && t.kind === kind && coveredMonths(t).includes(m));
      if (dupe) { setErr(`That bill is already logged for ${m}. Edit or delete the existing entry instead.`); return; }
    }
    setBusy(true); setErr("");
    try {
      const eur = cur === "PKR" && rateMode === "both" ? num(eurPaid) : toEur(n, cur, rate!);
      const row = {
        kind, amount: n, currency: cur, pkr_per_eur: Math.round(rate! * 10000) / 10000, amount_eur: Math.round(eur * 100) / 100,
        category: cat, merchant: merchant.trim() || null, note: note.trim() || null, spent_on: date,
        household_id: shared && household ? household.id : null,
        trip_id: trip && inTrip && kind === "expense" ? trip.id : null,
        recurring_id: kind !== "refund" && billId && bills.some(b => b.id === billId) ? billId : null,
        for_month: kind !== "refund" && billId && forM !== date.slice(0, 7) ? forM + "-01" : null,
      };
      const { error } = editing
        ? await supabase.from("transactions").update(row).eq("id", preset.id!)
        : await supabase.from("transactions").insert(row);
      if (error) throw error;
      if (saveMine && cur === "PKR" && rate) await supabase.from("profiles").update({ my_rate: Math.round(rate * 100) / 100 }).eq("id", s.profile.id);
      localStorage.setItem("lastCur", cur); localStorage.setItem("lastShared", shared ? "1" : "0");
      if (cur === "PKR") localStorage.setItem("rateMode", rateMode === "both" || rateMode === "custom" ? (s.profile.my_rate || saveMine ? "mine" : "market") : rateMode);
      await s.reload(); s.toast(editing ? "Updated" : `Saved ${fmt(n, cur)}`); onClose();
    } catch (e) { setErr(errMsg(e)); setBusy(false); }
  }
  async function del() {
    if (!armed) { setArmed(true); setTimeout(() => setArmed(false), 3000); return; }
    setBusy(true);
    await supabase.from("owed").delete().eq("for_tx", preset.id!).is("received_tx", null);
    const bill = s.recurring.find(r => r.id === preset.recurring_id);
    if (bill && bill.share_back > 0) { // older entries (before v1.2.6): remove one set of open "owed" rows for this bill and date
      const people = Math.max(1, (bill.share_with || "").split(",").filter(x => x.trim()).length);
      const rows = s.owed.filter(o => o.recurring_id === bill.id && o.due_from === preset.spent_on && !o.for_tx).slice(0, people);
      if (rows.length) await supabase.from("owed").delete().in("id", rows.map(o => o.id));
    }
    const { error } = await supabase.from("transactions").delete().eq("id", preset.id!);
    if (error) { setErr(errMsg(error)); setBusy(false); return; }
    await s.reload(); s.toast("Deleted"); onClose();
  }
  async function addCategory() {
    const name = (newCat || "").trim().slice(0, 40);
    if (!name) return setNewCat(null);
    if (!cats.includes(name)) {
      const { error } = await supabase.from("categories").insert({ kind: kind === "income" ? "income" : "expense", name, custom: true });
      if (error && !/duplicate/i.test(error.message)) return setErr(errMsg(error));
      await s.reload();
    }
    setCat(name); setNewCat(null);
  }

  const yesterday = iso(new Date(parse(today()).getTime() - 864e5));
  return (
    <div className="sheet-bg" onClick={onClose}>
      <form className="sheet" onClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); save(); }}>
        <div className="sheet-head">
          <div className="seg">
            <button type="button" className={kind === "expense" ? "on" : ""} onClick={() => { setKind("expense"); setCat(""); }}>Expense</button>
            <button type="button" className={kind === "income" ? "on" : ""} onClick={() => { setKind("income"); setCat(""); }}>Income</button>
            <button type="button" className={kind === "refund" ? "on" : ""} onClick={() => { setKind("refund"); setMore(true); }}>Paid back</button>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {editing && <p className="muted small">Editing an entry — change anything, or delete it.</p>}
        {kind === "refund" && <p className="muted small">Money someone paid you back (e.g. a flatmate's rent share). It lowers your spending in the category you pick.</p>}

        <div className="amount-row">
          <button type="button" className="cur" onClick={() => setCur(cur === "EUR" ? "PKR" : "EUR")} aria-label="Switch currency">{cur === "EUR" ? "€" : "Rs"}</button>
          <input ref={amtRef} className="amount" inputMode="decimal" placeholder="0" value={amount}
            onChange={e => setAmount(e.target.value.replace(/[^\d.,]/g, ""))} aria-label="Amount" />
        </div>

        {cur === "PKR" ? (
          <div className="rate-box">
            <button type="button" className="rate-line" onClick={() => setRateOpen(!rateOpen)}>
              {rate ? <>{n > 0 && <b>≈ {fmt(rateMode === "both" ? num(eurPaid) : n / rate)} · </b>}1 € = Rs {rate.toFixed(2)} <span className="muted">({rateLabel})</span></> : <span className="muted">{rateMode === "market" ? "Getting exchange rate…" : "Enter the rate"}</span>}
              <span className="link">{rateOpen ? "Done" : "Change"}</span>
            </button>
            {rateOpen && (
              <div className="rate-panel">
                <div className="seg small wrap">
                  <button type="button" className={rateMode === "market" ? "on" : ""} onClick={() => setRateMode("market")}>Market{market ? ` ${market.toFixed(1)}` : ""}</button>
                  {s.profile.my_rate && <button type="button" className={rateMode === "mine" ? "on" : ""} onClick={() => setRateMode("mine")}>My rate {s.profile.my_rate}</button>}
                  <button type="button" className={rateMode === "custom" ? "on" : ""} onClick={() => setRateMode("custom")}>Custom</button>
                  <button type="button" className={rateMode === "both" ? "on" : ""} onClick={() => setRateMode("both")}>€ + Rs amounts</button>
                </div>
                {rateMode === "custom" && <label>Rs per 1 € (e.g. your TapTapSend rate)<input inputMode="decimal" value={customRate} onChange={e => setCustomRate(e.target.value)} placeholder="310.5" /></label>}
                {rateMode === "both" && <label>Euros this cost you (e.g. what you sent)<input inputMode="decimal" value={eurPaid} onChange={e => setEurPaid(e.target.value)} placeholder="€" /></label>}
                {(rateMode === "custom" || rateMode === "both") && rate && <label className="toggle"><input type="checkbox" checked={saveMine} onChange={e => setSaveMine(e.target.checked)} /><span>Use Rs {rate.toFixed(2)} as my rate from now on</span></label>}
              </div>
            )}
          </div>
        ) : <p className="muted small fx-line">{market ? `1 € = Rs ${market.toFixed(1)} (${date === today() ? "today" : dateLabel(date)})` : " "}</p>}

        <div className="chips">
          {quick.map(c => <button type="button" key={c} className={"chip" + (cat === c ? " on" : "")} onClick={() => setCat(c)}>{c}</button>)}
          {moreCats.length > 0 && (
            <select className={"chip-select" + (cat && !quick.includes(cat) ? " on" : "")} value={cat && !quick.includes(cat) ? cat : ""} onChange={e => setCat(e.target.value)} aria-label="More categories">
              <option value="">{quick.length ? "More categories…" : "Pick a category…"}</option>
              {moreCats.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          )}
          {newCat === null ? <button type="button" className="chip add" onClick={() => setNewCat("")}>+ New</button> : (
            <span className="chip-input">
              <input autoFocus value={newCat} onChange={e => setNewCat(e.target.value)} placeholder="Category name" maxLength={40}
                onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addCategory(); } if (e.key === "Escape") setNewCat(null); }} />
              <button type="button" className="btn small primary" onClick={addCategory}>Add</button>
            </span>
          )}
        </div>

        <div className="date-row">
          <button type="button" className={"chip" + (date === today() ? " on" : "")} onClick={() => setDate(today())}>Today</button>
          <button type="button" className={"chip" + (date === yesterday ? " on" : "")} onClick={() => setDate(yesterday)}>Yesterday</button>
          <input type="date" value={date} max={today()} min={addMonths(today(), -60)} onChange={e => setDate(e.target.value || today())} aria-label="Date" />
        </div>

        {kind !== "refund" && bills.length > 0 && (
          <label className="bill-link">Is this one of your bills?
            <select value={billId} onChange={e => setBillId(e.target.value)}>
              <option value="">No — a normal {kind === "income" ? "income" : "expense"}</option>
              {bills.map(b => <option key={b.id} value={b.id}>Yes — {b.name} ({fmt(b.amount, b.currency)})</option>)}
            </select>
          </label>
        )}
        {kind !== "refund" && billId && (
          <label className="bill-link">Counts for month
            <select value={forM} onChange={e => setForM(e.target.value)}>
              {[...new Set([-1, 0, 1].map(k => addMonths(date.slice(0, 7) + "-01", k).slice(0, 7)).concat(forM))].sort().map(m => <option key={m} value={m}>{m === date.slice(0, 7) ? `${new Date(m + "-01").toLocaleDateString("en-GB", { month: "long" })} (same as date)` : new Date(m + "-01").toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</option>)}
            </select>
          </label>
        )}
        {trip && kind === "expense" && (
          <label className="toggle"><input type="checkbox" checked={inTrip} onChange={e => setInTrip(e.target.checked)} /><span>Part of trip: <b>{trip.name}</b></span></label>
        )}
        {household && (
          <label className="toggle">
            <input type="checkbox" checked={shared} onChange={e => setShared(e.target.checked)} />
            <span>Shared household ({household.name})</span>
          </label>
        )}

        {!more ? <button type="button" className="link" onClick={() => setMore(true)}>+ shop, note</button> : (
          <div className="grid2">
            <label>Shop / merchant
              <input list="merchants" value={merchant} onChange={e => setMerchant(e.target.value)} placeholder={kind === "refund" ? "Who paid you back" : "e.g. Lidl"} maxLength={60} />
              <datalist id="merchants">{merchants.map(m => <option key={m} value={m} />)}</datalist>
            </label>
            <label>Note (private)<input value={note} onChange={e => setNote(e.target.value)} maxLength={200} /></label>
          </div>
        )}

        {err && <p className="err">{err}</p>}
        <div className="row gap">
          {editing && <button type="button" className={"btn " + (armed ? "danger" : "")} onClick={del} disabled={busy}>{armed ? "Tap again to delete" : "Delete"}</button>}
          <button className="btn primary grow" disabled={!valid || busy}>{busy ? "Saving…" : !n ? "Enter amount" : !cat ? "Pick a category" : !rate ? "Enter the rate" : editing ? "Update" : date !== today() ? `Save for ${dateLabel(date)}` : "Save"}</button>
        </div>
      </form>
    </div>
  );
}
