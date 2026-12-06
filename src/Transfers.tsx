import { useState } from "react";
import { useStore } from "./App";
import { wallet } from "./calc";
import { type Transfer, dateLabel, defaultFee, errMsg, fmt, supabase, today, transferRate } from "./lib";
import { Modal } from "./Plans";

/** Home card: rupees left from your transfers, the real rate of the latest one, and a button to log a new transfer. */
export function WalletCard() {
  const s = useStore();
  const w = wallet(s);
  const [open, setOpen] = useState<"add" | "list" | null>(null);
  return (
    <section>
      <h3>Money sent to Pakistan</h3>
      <div className="card">
        {w ? <>
          <div className="row between">
            <span><b className={w.left < 0 ? "err" : ""}>{fmt(w.left, "PKR")}</b> <span className="muted small">left to spend</span></span>
            <span className="muted small">rate Rs {w.lastRate.toFixed(2)}</span>
          </div>
          <p className="muted small">Last transfer {dateLabel(w.last.sent_on)}: {fmt(w.last.eur_sent)}{w.last.fee_eur ? ` + ${fmt(w.last.fee_eur)} fee` : ""} → {fmt(w.last.pkr_received, "PKR")}.
            {w.left < 0 ? " You've logged more rupee spending than transfers — add the missing transfer." : " New rupee payments use this rate automatically."}</p>
        </> : <p className="muted small">Log each TapTapSend transfer (€ sent and Rs received, straight from its history). The app works out your real rate, fee included, and uses it for your rupee bills, committees and expenses — no need to remember rates.</p>}
        <div className="row gap">
          <button className="btn small primary" onClick={() => setOpen("add")}>+ Log a transfer</button>
          {w && <button className="btn small" onClick={() => setOpen("list")}>History</button>}
        </div>
      </div>
      {open === "add" && <TransferForm onClose={() => setOpen(null)} />}
      {open === "list" && <TransferList onClose={() => setOpen(null)} />}
    </section>
  );
}

function TransferList({ onClose }: { onClose: () => void }) {
  const s = useStore();
  const [edit, setEdit] = useState<Transfer | null>(null);
  if (edit) return <TransferForm t={edit} onClose={() => setEdit(null)} />;
  return (
    <Modal title="Transfers" onClose={onClose}>
      <div className="list">
        {s.transfers.map(t => (
          <button key={t.id} className="tx" onClick={() => setEdit(t)}>
            <span className="grow"><b>{dateLabel(t.sent_on)} {t.sent_on.slice(0, 4)} · {t.service}</b>
              <small className="muted">{fmt(t.eur_sent)}{t.fee_eur ? ` + ${fmt(t.fee_eur)} fee` : ""} · rate Rs {transferRate(t).toFixed(2)}{t.note ? ` · ${t.note}` : ""}</small></span>
            <span className="amt pos">{fmt(t.pkr_received, "PKR")}</span>
          </button>
        ))}
      </div>
      <p className="muted small">Tap one to edit or delete it.</p>
    </Modal>
  );
}

export function TransferForm({ t, onClose }: { t?: Transfer; onClose: () => void }) {
  const s = useStore();
  const [date, setDate] = useState(t?.sent_on || today());
  const [eur, setEur] = useState(t ? String(t.eur_sent) : "");
  const [pkr, setPkr] = useState(t ? String(t.pkr_received) : "");
  const [fee, setFee] = useState(t ? String(t.fee_eur) : "");
  const [feeTouched, setFeeTouched] = useState(!!t);
  const [service, setService] = useState(t?.service || "TapTapSend");
  const [note, setNote] = useState(t?.note || "");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [armed, setArmed] = useState(false);
  const n = (x: string) => parseFloat(x.replace(",", ".")) || 0;
  const feeVal = feeTouched ? n(fee) : defaultFee(n(eur));
  const rate = n(eur) > 0 && n(pkr) > 0 ? n(pkr) / (n(eur) + feeVal) : 0;

  async function save() {
    if (!(n(eur) > 0) || !(n(pkr) > 0)) { setErr("Enter the euros sent and the rupees received."); return; }
    setBusy(true); setErr("");
    const row = { sent_on: date, eur_sent: n(eur), fee_eur: feeVal, pkr_received: n(pkr), service: service.trim() || "TapTapSend", note: note.trim() || null, household_id: t?.household_id ?? null };
    const { error } = t ? await supabase.from("transfers").update(row).eq("id", t.id) : await supabase.from("transfers").insert(row);
    if (error) { setErr(errMsg(error)); setBusy(false); return; }
    await s.reload(); s.toast(`Transfer saved · rate Rs ${rate.toFixed(2)}`); onClose();
  }
  async function del() {
    if (!armed) { setArmed(true); return; }
    setBusy(true);
    const { error } = await supabase.from("transfers").delete().eq("id", t!.id);
    if (error) { setErr(errMsg(error)); setBusy(false); return; }
    await s.reload(); onClose();
  }
  return (
    <Modal title={t ? "Edit transfer" : "Log a transfer"} onClose={onClose}>
      <form className="form" onSubmit={e => { e.preventDefault(); save(); }}>
        <p className="muted small">Copy the two numbers from the transfer in your TapTapSend history.</p>
        <div className="grid2">
          <label>Euros sent<input inputMode="decimal" value={eur} onChange={e => setEur(e.target.value)} placeholder="e.g. 400" autoFocus={!t} /></label>
          <label>Rupees received<input inputMode="decimal" value={pkr} onChange={e => setPkr(e.target.value)} placeholder={parseFloat(eur) > 0 ? `≈ ${Math.round(parseFloat(eur) * (s.transfers[0] ? s.transfers[0].pkr_received / (s.transfers[0].eur_sent + s.transfers[0].fee_eur) : s.rate)).toLocaleString("en-GB")}` : "from TapTapSend"} /></label>
          <label>Fee (€)<input inputMode="decimal" value={feeTouched ? fee : String(defaultFee(n(eur)))} onChange={e => { setFeeTouched(true); setFee(e.target.value); }} /></label>
          <label>Date<input type="date" value={date} max={today()} onChange={e => setDate(e.target.value || today())} /></label>
          <label>Service<input value={service} onChange={e => setService(e.target.value)} maxLength={30} /></label>
          <label>Note (optional)<input value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. December bills" maxLength={80} /></label>
        </div>
        {rate > 0 && <p className="note">Your real rate: <b>1 € = Rs {rate.toFixed(2)}</b>{feeVal ? ` (fee of ${fmt(feeVal)} included)` : ""}. Rupee payments from {dateLabel(date)} on use this rate until your next transfer.</p>}
        <p className="muted small">A transfer just moves your money — it isn't spending. Spending is counted when you pay bills, committees or log expenses in rupees.</p>
        {err && <p className="err">{err}</p>}
        <div className="row gap">
          {t && <button type="button" className={"btn" + (armed ? " danger" : "")} onClick={del} disabled={busy}>{armed ? "Tap again" : "Delete"}</button>}
          <button className="btn primary grow" disabled={busy}>{busy ? "Saving…" : "Save transfer"}</button>
        </div>
      </form>
    </Modal>
  );
}
