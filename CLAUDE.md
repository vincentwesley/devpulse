# DevPulse

Public read-only dashboard of the health of vincentwesley's deployed projects: commits/heatmap, CI, uptime, weekly Lighthouse, dependency status, latest blog posts.

## Stack
One Cloudflare Worker (Workers Static Assets + `scheduled()` cron + `/api/*`), D1 storage, Vite + TypeScript frontend (plain DOM, D3 for charts only). Vitest, Playwright, axe.

## Rules
- Follows `../CLAUDE.md` house rules (orchestrator mode, dark default, `_house` kit, credits card at the bottom).
- GitHub token lives only in the Worker secret; the browser never sees a token.
- Real data only: no placeholder data in shipped features; fixtures in tests only. Empty state = "no data yet".
- Free tiers only.

## Commands
`npm run dev|build|typecheck|test|test:e2e|db:migrate:local`, `npx wrangler dev --test-scheduled`, `npx wrangler deploy` (needs login + D1 id).

## Docs
Read `docs/PLAN.md` (architecture, milestones) and `docs/next-session.md` (handoff) first.

## Progress notes (every session)

Before a session ends, update `docs/next-session.md`. Both of Vin's Claude accounts start from it, and his project tracker is synced from it each day. Keep a `## Status` section at the top of that file with these five lines, current and short:

- Status: one of Next, Planning, Building, In review, Shipped, Paused
- Updated: the date (YYYY-MM-DD)
- This session: what changed
- Next step: the single next thing to do
- Waiting on Vin: anything only Vin can do, or "nothing"

Commit it with the session's work. Skip this only when the session changed nothing.
