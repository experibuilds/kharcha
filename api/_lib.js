// Shared server helpers (files starting with _ are not routes on Vercel).
const E = process.env;
export const SB_URL = E.VITE_SUPABASE_URL;
const KEY = E.VITE_SUPABASE_PUBLISHABLE_KEY;

// Verify a Supabase access token; returns the user or null.
export async function getUser(req) {
  const token = bearer(req);
  if (!token || !SB_URL) return null;
  try {
    const r = await fetch(`${SB_URL}/auth/v1/user`, { headers: { Authorization: `Bearer ${token}`, apikey: KEY }, signal: AbortSignal.timeout(5000) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
export const bearer = req => String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");

// PostgREST call with the publishable key; pass a user token to act as that user (RLS applies).
export async function rest(path, { token, method = "GET", body } = {}) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    method, body: body ? JSON.stringify(body) : undefined,
    headers: { apikey: KEY, Authorization: `Bearer ${token || KEY}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`rest ${path.split("?")[0]} ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

// Simple per-instance rate limit.
const hits = new Map();
export function limited(key, limit, windowMs) {
  const now = Date.now();
  const recent = (hits.get(key) || []).filter(t => now - t < windowMs);
  if (recent.length >= limit) return true;
  recent.push(now); hits.set(key, recent);
  return false;
}
