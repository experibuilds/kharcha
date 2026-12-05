# kharcha

Personal & household money tracker for life between € and Rs — monthly bills, rare costs, committees, savings goals, and "can I afford it?".

**Live:** https://getkharcha.vercel.app

- Mixed EUR/PKR: every entry locks the exchange rate of its own date
- Monthly, one-time and rare (yearly) costs — rare ones are spread into a monthly set-aside
- Committees (rotating savings pots): payments, rounds, payout month, payout counted toward a goal
- Savings: goals with target date, fixed saving %, emergency fund (N months of expenses)
- Insights: safe-to-spend, affordability check, category trends, where-to-save tips, optional AI tips (Groq)
- Google sign-in, shared household with your partner, push reminders (installable PWA)

Stack: Vite + React SPA, Supabase (auth + Postgres + RLS), Vercel serverless (`api/`), Web Push via a daily Vercel cron.
Schema: `supabase/0001_init.sql`.
