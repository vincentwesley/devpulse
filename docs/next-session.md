> Update at the end of any session that changed state. Keep it lean.

## Status
- Status: In review
- Updated: 2026-12-21
- This session: draft PR into the combined hub PR's branch (claude/hub-sitting-2026-12-18, #26), worker, tests and docs only. (1) Stage coverage: `docs/HUB-COVERAGE.md` lists which listed repos give a stage (3 of 21 on 21 Dec) and why the rest don't; `parseStage` now reads two Status blocks (newest wins), `Updated: 18 Dec 2026` dates and "waiting on Vin to merge" lines, and the sync reads `docs/prompts/next-session.md` when a repo has no `docs/next-session.md` (MetaLensVGC). (2) CPU check at 100 public + 20 private repos (see "CPU check" below): `/api/projects` was the only route near the 10 ms limit, so languages and code frequency are now read one row per repo; same response. (3) 26 new worker tests (alert email, heartbeats, token expiry, wipe guard). They found one bug, now fixed: hiding most projects on purpose made every later sync fail, because the wipe guard counted shown projects instead of what GitHub answered. Earlier (18 Dec): the combined PR itself (#13, #20, #22, #23, #24, #25).
- Next step: Vin merges this PR into #26's branch, then the same sitting as before: turn off Cloudflare Git builds (recommended), merge #26, then `git checkout master`, `git pull`, `npm ci`, `npx wrangler deploy` (no migration). After the next hourly sync, MetaLensVGC shows "Shipped" on the hub.
- Waiting on Vin: merging this PR, then #26; Git builds choice; closing #8 to #12 (already in master via #14) and the five PRs folded into #26; Dependabot #17 needs a recreate after #20's vite bump; email alerts (Email Routing + ALERT_TO); token renewal; optional PORTFOLIO_RSS_URL; GitHub "About" descriptions for repos in `gaps.noBlurb`.

Continue work on **DevPulse**, the public project hub, now at https://devpulse.vwesley.workers.dev (owner renamed the account workers.dev subdomain from vincentwesleybiz to vwesley on 2026-10-24; the old host is gone; the vin-context MCP connector or other Workers may still point at the old host; Atom entry ids intentionally keep the `tag:devpulse.vincentwesleybiz.workers.dev` prefix). Round 3 (Ledger + bento redesign, freshness backend) and round 4 (perf, tap targets, Trusted Types, LOC retry, print styles, cleanup) are DEPLOYED, current version f34716a3 (rollbacks: cbeac656, 29f505ca). Repo is PUBLIC. Migrations 0001-0007 applied remotely (0007 dropped the unused `ci` table). Live smoke 2026-10-26: axe 0 violations (both themes, 390 + 1280), no overflow/console/CSP errors, 429 limiter, offline, deep links, palette all pass; Lighthouse mobile perf 98 / a11y 100 / BP 100 / SEO 100, CLS 0, LCP 2.3 s; initial JS 31 KB gz (lazy palette/detail/motion chunks). 162 unit + 114 e2e green. CSP: `style-src 'self'` (no unsafe-inline), inline theme script allowed by a build-time sha256 in `script-src`, Trusted Types enforced (one `devpulse` policy for `/sw.js`). Only do what the owner asks.

## Before anything
1. Work in the repo root. Read `docs/PLAN.md`.
2. Repo is already public (owner OK 2026-10-24). Never change visibility again without an OK; one push per milestone only.

## State after the token (2026-10-24, verified)
New fine-grained `GITHUB_TOKEN` (read-only: Metadata, Contents, Commit statuses, Actions; there is no "Checks" permission) works: 21:00 SGT sync gave 29 repos, `approx: true`, `ciState` populated for repos with Actions runs, no private repo names in any output (scanned api/projects, stats, languages, commits, heatmap, status, posts, feed, cards, badges). `INGEST_TOKEN` deleted and "include private contributions" enabled by the owner (heatmap picks it up at the 00:00 UTC refresh).
Lines changed: GitHub `/stats/code_frequency` answers 202 on first request, so the 00:30 UTC job alone left every repo empty. The 15-minute retry (`retryLoc` in `loc.ts`, up to 4 repos per slot, once per 10 min) fixed it: all 9 repos were filled by 2026-10-26 16:17 SGT (stats total about 202K lines changed, approximate). A new repo, or one pushed recently, can stay empty for a few hours while GitHub computes its stats; if one stays null for a day, check its `/stats/code_frequency` status with `gh api`. Heatmap should include private contributions after 00:00 UTC. access-ease CI shows FAILURE (other repos are hands-off unless the owner asks). Posts stay hidden until `PORTFOLIO_RSS_URL` is set. Optional showcase blocks go in repos' `.devpulse.json` (owner commits them).

## How to work here
- Orchestrator rule: dispatch builders, don't write code inline. House rules in `../CLAUDE.md`.
- Node 24. The Bash tool breaks on `cd` (fnm); use PowerShell with `fnm env --use-on-cd --shell power-shell | Out-String | Invoke-Expression; fnm use 24`.
- Commands: see CLAUDE.md. Headless e2e only; no visible browser.
- GitHub token only as a Worker secret. Real data only; fixtures in tests only. Free tiers only. No Actions minutes: verify locally, deploy with `npx wrangler deploy` (**migrate remote BEFORE deploy**: `npm run db:migrate:remote`).

## Current state
Worker: GraphQL sync (`github.ts`, up to 100 public repos from the 150 most recently pushed), cron (`cron.ts`: uptime 15 min; hourly sync + RSS + statuspages; 00:00 prune; 00:30 LOC `loc.ts`; Mon 01:00 PageSpeed `psi.ts`). Routes: projects/github/posts/stats, `/api/status` (90d strips + incidents), `/feed.xml` (Atom), `/badge/:name.svg`, `/card/:name.svg` (unknown names are `no-store`). Per-IP rate limit via binding `RL` (60 req/10s). Migrations 0001-0005 (0003 = rollup tables, 0004 = backfill from `checks`, idempotent, 0005 = showcase columns); all applied remotely. Frontend: hero counters, languages bar, hub cards with sort/filter + detail dialog, status section, activity feed, heatmap, command palette, service worker (`src/web/sw.js`, network-first API + offline banner), motion. (older description; the round-3 layout replaced the cards/tab strip with a ledger table + bento tiles, see index.html and src/web/ledger.css, bento.css, feed.css, shell.css).
Showcase: `/p/<name>` (project page, per-project OG tags injected by `routes/page.ts`, trailing `/` tolerated, HEAD ok), `/img/<name>` (cover proxy from the repo, <=2 MB, never svg; exempt from the rate limit; `/api/projects` emits `cover` as `/img/<name>?v=<hash of cover_path+pushed_at>` to bust browser/SW caches, edge cache keys on pathname). Fields come from `.devpulse.json` (`tagline`, `featured`, `image`, `links`; parser `parseShowcase` in `lib/github-parse.ts`) plus a README excerpt (control/bidi chars stripped).
Posts stay empty (hidden) until `PORTFOLIO_RSS_URL` is set.
Hidden projects (2026-12-14, branch claude/hide-scrapped-projects): `HIDDEN_REPOS` in `config.ts` lists scrapped projects the hub never shows (DueReminder, Paddyfield, Synthwave Drive; matched on the repo name, any case). `isEligible` drops them from the public list and the private totals; the next sync removes their rows. Their repos and data are untouched. Same effect as the `devpulse-ignore` topic without editing those repos. Since 2026-12-15 the same rule also hides the owner's GitHub profile README repo (`vincentwesley/vincentwesley`, any repo named like its owner): it's a profile page, not a project, and it links back to the hub.

Freshness (round 3, migration 0006, deployed): 15-min GraphQL change check with fingerprint in `meta`, hourly safety-net sync, wipe guard, rename re-key by `repo_id` + `repo_alias` with 301s, 7-day orphan grace, `jobs` heartbeats (error codes only), token expiry from `GitHub-Authentication-Token-Expiration`, `/api/health` + `stats.health`, email alerts (`alerts.ts`, binding `ALERT`). Slot budget (tests/unit/budget.test.ts): worst slot 49 fetches (hourly: 31 uptime + 3 pages + 1 notes + 1 heatmap + 4 LOC retry + 1 posts + 8 statuspages), change-check slot adds 1 check, 00:30 LOC 46, Mon 01:00 PSI 30; LOC/PSI slots skip the check.

## Deploy order
1. **Migrate remote BEFORE deploying**: `npm run db:migrate:remote` (new code reads `uptime_summary`/`daily_uptime`/`incidents`, the 0005 showcase columns and the 0006 `jobs`/`meta`/`repo_alias`/`repo_id`). Back up D1 first (`wrangler d1 export`).
2. `ratelimits` `namespace_id` "1001" in `wrangler.jsonc` must be unused on the Cloudflare account; change it if another Worker owns it.
3. `npx wrangler deploy`. Rollback: previous version id above.

## Needs the owner (do last)
1. DONE 2026-10-24: new `GITHUB_TOKEN`, private contributions setting, `INGEST_TOKEN` deleted.
2. Alerts: Cloudflare dashboard > Email > Email Routing for `vwesley.dev`: enable, add your address as a destination, click the verification link. Then `npx wrangler secret put ALERT_TO` (that address). `ALERT_FROM` var is `alerts@vwesley.dev` (change in `wrangler.jsonc` if the domain differs). Without them alerts stay off.
3. Regenerate the GitHub token before it expires (banner and email appear at 14 days left).
4. Optional: `PSI_KEY` secret, `PORTFOLIO_RSS_URL`, repo "Website" fields for uptime, `.devpulse.json` showcase/deps.

## Hub content sources (2026-12-16)
Project list = public non-fork non-archived repos minus `devpulse-ignore`, `HIDDEN_REPOS` (config.ts; for repos we won't touch, e.g. duereminder) and repos whose notes say `Status: Scrapped`. Stage = notes `## Status` block (`parseStage` in lib/github-parse.ts: stage word + date only, first 6 KB, nothing else stored; private repos only for Scrapped). Notes are read from `docs/next-session.md`, or `docs/prompts/next-session.md` when the first is missing (since 2026-12-21; that one is asked only in the files call, with its size). Real formats seen across all branches, and coverage per repo: `docs/HUB-COVERAGE.md`. Blurb = `.devpulse.json` tagline, else GitHub description. `/api/health` `gaps.noBlurb` / `gaps.noStage` / `gaps.staleStage` (public names, max 30 each) are the to-do list for filling a thin entry; staleStage (2026-12-18) = notes `Updated` more than `STALE_STAGE_DAYS` (14, config.ts) before the newest default-branch commit. Why so many repos had no stage on 18 Dec: their default-branch notes have no `## Status` block yet (many repos have no docs/next-session.md on the default branch at all); stages appear as each repo's next merged session adds the block. Scrapped repos the hub must not list go in `HIDDEN_REPOS` (sg-rail, access-ease, gfx-kit added 2026-12-18). The LOC job's private list (loc.ts) does not read notes, so a private repo marked Scrapped still counts in private LOC totals (aggregate only).

## CPU check (2026-12-21)
Free plan: 10 ms CPU per request. Seed: 100 public + 20 private repos with every field at its cap (`tests/bench/seed.ts`: 10 deps, 20 topics, 1,200-character README excerpt, 10 languages, 26 code-frequency weeks, 48 latency points each). Run with `npm run build && npx vitest run --config tests/bench/vitest.config.ts` (not part of `npm test`). It replays recorded D1 answers, so only the Worker's own JS is timed (D1 time is not CPU time, but parsing its answer is).
- Before (code of #26): `/api/projects` median 4.7 ms, p95 6.9 ms (warm, Node); first request in a fresh process about 11 ms. Response 527 KB.
- After (this branch): `/api/projects` median 4.2 ms, p95 5.7 ms; first request about 9 ms. Its D1 read for languages + code frequency went from about 290 KB to 90 KB (`json_group_array`, one row per repo).
- `/api/stats` median 0.17 ms, `/p/<name>` median 0.07 ms (both well clear, unchanged).
- Local `wrangler dev` with the same rows in local D1, empty cache, fresh isolate (time outside D1, cache and fetch spans, whole ms): `/api/projects` 8 to 10 ms before, 7 to 9 ms after; `/api/stats` 3 to 7 ms; `/p/<name>` about 2 ms.
- Today's 21 listed repos: first request about 2.4 ms, so nothing is at risk now. If the hub grows toward 100 repos with full data, the next lever is a prebuilt `/api/projects` body (built where its inputs change, stored as one string), which would also need the cron's own CPU checked.
- Not measured: the hourly sync's own CPU at 100 repos (cron runs have the same 10 ms limit on the free plan).

## Known gaps / ideas
1. Public repos beyond 100 (or beyond the 150 most recently pushed repos, private included) are dropped; `/api/health` `repos.capped` turns true when that happens. LOC covers 45 repos/day with rotation.
2. Deps status empty until a repo has `.devpulse.json`.
3. The unused `ci` table can be dropped in a later migration.
4. No screenshots taken for the new UI (needs owner OK for visual checks).

Report outcomes tersely.



- 2026-11-16: Vin's Atelier draggable logo + sign-off + Logo radios in the credits section (branch vin-atelier-brand, unpushed); pre-paint is external public/logo-init.js so the inline theme script hash is unchanged.
- 2026-11-17 hygiene sweep: qa-output/ gitignored.
- 2026-11-17: logo spec waits for the --logo-x transition before measuring (15s polls).

- 2026-11-18: kit sync (tokens.css, credits.css re-copied per UPGRADING.md); soft fills (heatmap, uptime/lang bars) moved to --border-soft in project CSS; tokens-app.css still overrides --s1..6 (px) and --font-mono.
- 2026-12-12: uptime re-check before down (claude/uptime-recheck, PR). New-failure sites (no open incident) get one more fetch after 3 s, up to 3 per 15-min slot and 1 per hourly slot; sites already down aren't re-checked. Unit 169 pass; e2e not run (no browser in the cloud session; this change has no UI).
- 2026-12-13: MAX_REPOS 50 -> 100 (claude/more-repos, PR). The sync writes all repos in one D1 batch, so the D1 query count is unchanged; GraphQL pages stay at 3 x 50, so no new fetches. Sync stores meta('repo_cap') = {shown, eligible, truncated}; `/api/health` returns it as `repos` (null before the first sync). Budget test now feeds 130 public + 20 private repos. Unit tests, typecheck and build pass; e2e not run (no browser in the cloud session; no UI change). Not proven live: a 100-repo D1 batch (about 400 statements); if a sync ever fails after the deploy, check the github job in `/api/health` and roll back.
- 2026-12-18: /img/* now counts against the per-IP limiter (RL) on edge-cache misses only (claude/sync-img-rate-limit, PR); cached covers stay free. From the 15 Dec security review (low). Unit 193 pass.
- 2026-12-21: stage formats + second notes path, coverage doc, CPU check (tests/bench) and lighter /api/projects read, worker tests (alerts, jobs, wipe guard), wipe guard counts GitHub's answer (branch claude/hub-coverage-cpu-tests, draft PR into #26's branch). Unit tests, typecheck and build pass; e2e not run (no UI change).
