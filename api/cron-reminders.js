// Daily (Vercel cron) push reminders: bills/rare costs coming due, committee payments, committee payout month.
// POST ?test=1 with a user token sends that user a test push.
import * as webpush from "web-push";
import { bearer, getUser, rest } from "./_lib.js";

const E = process.env;

export default async function handler(req, res) {
  if (!E.VAPID_PRIVATE_KEY || !E.VITE_VAPID_PUBLIC_KEY || !E.CRON_SECRET) return res.status(500).json({ error: "Push not configured" });
  webpush.setVapidDetails(E.VAPID_SUBJECT || "mailto:noreply@kharcha.app", E.VITE_VAPID_PUBLIC_KEY, E.VAPID_PRIVATE_KEY);

  if (req.query.test) {
    const user = await getUser(req);
    if (!user) return res.status(401).json({ error: "Sign in" });
    const subs = await rest(`push_subscriptions?user_id=eq.${user.id}&select=*`, { token: bearer(req) });
    const sent = await sendAll(subs, { title: "kharcha reminders work ✓", body: "You'll get a nudge here when bills or committee payments are due.", tag: "test" });
    return res.status(200).json({ sent });
  }

  if (req.headers.authorization !== `Bearer ${E.CRON_SECRET}`) return res.status(401).json({ error: "Unauthorized" });

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Berlin" }); // YYYY-MM-DD
  const data = await rest("rpc/reminder_data", { method: "POST", body: { p_secret: E.CRON_SECRET } });
  const { subs, members: allMembers, recurring, committees } = data;
  if (!subs.length) return res.status(200).json({ users: 0, sent: 0 });
  const userIds = [...new Set(subs.map(s => s.user_id))];
  const month = today.slice(0, 7) + "-01";
  const paidSet = new Set(data.paid);

  const msgs = new Map(userIds.map(u => [u, []]));
  const days = d => Math.round((Date.parse(d) - Date.parse(today)) / 864e5);
  const money = (a, c) => (c === "EUR" ? "€" : "Rs ") + Number(a).toLocaleString("en-GB", { maximumFractionDigits: 2 });

  for (const r of recurring) {
    const d = days(r.next_due);
    if (!(d === r.remind_days || d === 0 || d === -1 || d === -3)) continue;
    const when = d > 1 ? `in ${d} days` : d === 1 ? "tomorrow" : d === 0 ? "today" : `${-d} day${d === -1 ? "" : "s"} overdue`;
    const text = r.kind === "income" ? `${r.name} (${money(r.amount, r.currency)}) expected ${when}` : `${r.name} ${money(r.amount, r.currency)} due ${when}`;
    const targets = r.household_id ? allMembers.filter(m => m.household_id === r.household_id).map(m => m.user_id) : [r.user_id];
    for (const u of targets) msgs.get(u)?.push(text);
  }
  for (const c of committees) {
    const end = addMonths(c.start_month, c.members - 1);
    if (month < c.start_month.slice(0, 10) || month > end) continue;
    const due = `${today.slice(0, 7)}-${String(c.due_day).padStart(2, "0")}`;
    const d = days(due);
    if (!paidSet.has(c.id) && (d === 3 || d === 0 || d === -2 || d === -5))
      msgs.get(c.user_id)?.push(`Committee "${c.name}": ${money(c.monthly_amount, c.currency)} ${d > 0 ? `due in ${d} days` : d === 0 ? "due today" : `${-d} days late`}`);
    if (c.payout_month.slice(0, 7) === today.slice(0, 7) && d === 0)
      msgs.get(c.user_id)?.push(`🎉 Your "${c.name}" pot (${money(c.monthly_amount * c.members, c.currency)}) is due to you this month`);
  }

  let sent = 0;
  for (const [u, list] of msgs) {
    if (!list.length) continue;
    const payload = { title: list.length === 1 ? "kharcha reminder" : `kharcha · ${list.length} reminders`, body: list.join("\n"), tag: "due-" + today };
    sent += await sendAll(subs.filter(s => s.user_id === u), payload);
  }
  return res.status(200).json({ users: userIds.length, sent });
}

async function sendAll(subs, payload) {
  let n = 0;
  await Promise.all(subs.map(async s => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 86400 });
      n++;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) await rest("rpc/drop_push_sub", { method: "POST", body: { p_secret: E.CRON_SECRET, p_endpoint: s.endpoint } }).catch(() => {});
      else console.error("push failed", e.statusCode, e.body);
    }
  }));
  return n;
}

function addMonths(s, n) { const [y, m] = s.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1)); return t.toISOString().slice(0, 10); }
