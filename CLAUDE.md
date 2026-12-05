# kharcha — rules for Claude Code

App: Vite + React SPA in `src/`, serverless routes in `api/` (fx, ai, cron-reminders), Supabase schema in `supabase/`. Hosted on Vercel, repo on GitHub (experibuilds/kharcha).

## Every iteration
1. Make the change. Keep it small and focused.
2. Check: `npm run build` (type-check + build) must pass.
3. Ship: `./ship.sh "<type>: <summary>" [patch|minor|major]`
   - types: feat, fix, style, refactor, docs, chore
   - patch = fixes, minor = features, major = breaking
4. Report the version and the live URL.

## Database changes
Add a new numbered file in `supabase/` (never edit an applied one) and run it in the Supabase SQL editor (project `kharcha`, ref yczdxrswfbeybhynjsqq). Every table needs RLS.

## Never
- Commit secrets or `.env*` files. Keys live only in Vercel env vars.
- Send transaction notes or names to the AI route.
- Push directly if the build fails.
