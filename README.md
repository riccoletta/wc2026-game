# WC 2026 Prediction Game

Next.js 14 (App Router, TS) + Supabase (Auth magic link + Postgres + RLS + Realtime) + Tailwind.
Mobile-first dark UI. Deploy on Vercel.

## Games

- **Bucket** (max 60): one team per tier (T1/T2/T3). Linear ranking of how far each
  player's pick advances, scaled 0–20 per tier with tie-averaging.
- **Groups** (max 48): predict 1st/2nd in each of 12 groups. 2 pts exact, 1 pt swapped.
- **Knockout** (max 93): predict winner + exact score for each of 31 matches. Exact score +3, correct goal diff +2, winner only +1. Flat scoring across all rounds.

## Setup

1. `npm install`
2. Create a Supabase project, then in the SQL editor run
   `supabase/migrations/0001_schema.sql` — the whole schema (tables, RLS, helper
   functions) in one idempotent script, safe to re-run on an existing database.
   `supabase/seed/players.sql` is optional and only needed to pre-create players.
3. In Auth → Providers, enable Email (magic link). Set the site URL to your local
   (`http://localhost:3000`) and Vercel domain. Add `/auth/callback` to redirect URLs.
4. Copy `.env.example` to `.env.local` and fill in
   `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
5. In Database → Replication, enable Realtime for `team_progress`, `group_results`,
   `knockout_matches`.
6. `npm run dev`.

## Deploy on Vercel

- Connect the GitHub repo.
- Add the two env vars in the Vercel project settings.
- Push to main.

## Flow

1. Admin creates room → shares 6-char code.
2. Players join, set display name, pick bucket teams + group predictions.
3. Admin locks groups before kickoff.
4. As the tournament progresses, admin enters group results + sets `team_progress`
   for bucket scoring.
5. Before each knockout round, admin enters matches, players predict, admin locks,
   admin enters winners. Standings update live via Realtime.

## Tests

`npm test` (Vitest) covers the scoring rules; `npm run typecheck` for types.

## License

MIT — see [LICENSE](LICENSE).
