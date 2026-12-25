# How the hub updates itself

Every claim below names the file and line it was read from (`file:line`, as of 24 Dec 2026). If a line has moved, search the file for the name in brackets. A bare `:120` means the same file as the reference before it. The README's "How the hub stays current" table is the short version; this page says who feeds what, and what goes stale when a step stops.

## In one minute

1. A session works on a project, updates that repo's progress notes and pushes.
2. Every 15 minutes the hub's Worker wakes up (`wrangler.jsonc:10` [crons]) and asks GitHub whether anything moved.
3. If something did, it reads the repo list and the few files that changed, and writes them to its database.
4. The page reads that database. Nobody edits DevPulse, with one exception: the order of the list (see "Tiers").

## The timetable

All times are UTC; Singapore is 8 hours ahead.

| When | What runs | Where |
|---|---|---|
| Every 15 minutes | One small question to GitHub: did any repo's name, push date, settings or CI result change? Only then a full read | `src/worker/github.ts:160` [githubTick], `:150` [fingerprint] |
| Every hour | The full read, changed or not, plus the latest blog posts | `src/worker/github.ts:178` [syncGithub], `src/worker/cron.ts:37` [syncPosts] |
| Every 15 minutes | Open each live site once; a site that just failed is tried a second time before it counts as down | `src/worker/cron.ts:33` [runUptime], `src/worker/config.ts:16` |
| 00:00 daily | Read every file again, refresh the contributions calendar, delete history older than 90 days | `src/worker/github.ts:221` [daily], `:314`, `src/worker/cron.ts:38` [pruneChecks], `src/worker/config.ts:30` [RETENTION_DAYS] |
| 00:30 daily | Line counts | `src/worker/cron.ts:28` [syncLoc] |
| Monday 01:00 | Lighthouse scores, up to 30 sites | `src/worker/cron.ts:29` [runPsi], `src/worker/config.ts:14` [MAX_SITES] |

The 00:30 and Monday 01:00 runs do only that one job, because the free plan limits what one run may do (`src/worker/cron.ts:15`).

## What it reads from GitHub

- **Public repos you own, not forks**, newest push first, up to 100 (`src/worker/github.ts:27` [REPOS_QUERY], `src/worker/config.ts:2` [MAX_REPOS]): name, description, website, topics, stars, dates, languages, latest release, licence, CI result and the ten newest commits on the default branch.
- **Four files, by exact name, from the default branch** (`src/worker/github.ts:48` [FILES]): `.devpulse.json`, `README.md`, `docs/next-session.md`, and `docs/prompts/next-session.md` only when a repo has no `docs/next-session.md` (`src/worker/github.ts:54` [wantedFiles]). Files over 8 KB, 32 KB and 32 KB are skipped (`src/worker/lib/github-parse.ts:6`, `src/worker/config.ts:9`). They are read for the 50 most recently pushed repos (`src/worker/config.ts:8` [BLOBS_MAX]).
- **Private repos**: how many there are, their languages, and commit and line totals, all added together. Their files are never read and nothing that names one is stored (`src/worker/github.ts:38` [PRIV_QUERY], `src/worker/lib/github-parse.ts:297` [PrivAgg]).

A branch or an open pull request changes nothing on the hub. Only what is merged to the default branch counts.

## What each repo's files feed

### `docs/next-session.md`, the `## Status` block

Two lines are used, `Status:` and `Updated:` (`src/worker/lib/github-parse.ts:68` [parseStage]). The other lines are never stored.

- `Status:` gives the stage on the list and the board: Next, Planning, Building, In review, Shipped or Paused, or a common synonym such as Done or Parked (`src/worker/lib/github-parse.ts:39` [STAGE_WORDS]). `Scrapped` takes the project off the hub (`:37` [HIDE_STAGES]).
- `Updated:` gives the notes date. Write `2026-12-24`; `24 Dec 2026` works too (`:54` [parseUpdated]).
- The block has to sit near the top: only the first 6 KB of the file is scanned (`:44` [NOTES_SCAN]).

### `.devpulse.json`

Optional. Anything invalid is dropped, never guessed (`src/worker/lib/github-parse.ts:199` [parseShowcase], `:98` [parseDeps]).

| Field | Feeds | Without it |
|---|---|---|
| `showcase.tagline` | The one-line blurb | The GitHub description, else the README's first paragraph (`src/worker/lib/github-parse.ts:256` [readmeLead]) |
| `showcase.image` | The cover picture | The first picture the README shows from its own repo (`src/worker/lib/github-parse.ts:144` [readmeImage]) |
| `showcase.site` | Live link, uptime and Lighthouse, only when GitHub's "Website" field is empty (`src/worker/lib/github-parse.ts:353` [homepage]) | No live link, so no checks |
| `showcase.links` | Up to five extra links | None |
| `showcase.featured` | The Featured tile | Not featured |
| `deps` | Outside services whose status pages are shown with the project | None |

### `README.md`

A plain-text excerpt for the project's page (`src/worker/lib/github-parse.ts:220` [readmeExcerpt]), and the fallback cover.

## Tiers: the one thing kept by hand

The default order of the list comes from the "Showcase tier" and "Tier order" columns (and the groups under *By series* from the "Series" column) in the project tracker, copied into `src/web/tiers.ts:12` [TIERS]. The hub cannot read the tracker, so a tier changed there shows here only after someone edits that file and the hub is deployed. A project with no line sorts after every project that has one (`src/web/tiers.ts:34`).

Projects that must never show are in two lists, `HIDDEN_REPOS` and `HIDDEN_TAGS` (`src/worker/config.ts:37` [HIDDEN_REPOS], `:40` [HIDDEN_TAGS]). Those also need a deploy.

## What a new repo needs

To show up at all: be public, not a fork, not archived, without the `devpulse-ignore` topic (`src/worker/lib/github-parse.ts:28` [isEligible]). It appears within 15 minutes of its first push.

To look finished, all on the default branch:

1. A GitHub description, or `showcase.tagline`.
2. `docs/next-session.md` with the `## Status` block.
3. A real screenshot in `showcase.image` (PNG, JPEG, WebP or GIF, committed in the repo).
4. The live address in GitHub's "Website" field, or `showcase.site`.
5. A line in `src/web/tiers.ts` once the tracker gives it a tier (add its series too, word for word).

Archiving a repo, making it private or giving it the `devpulse-ignore` topic takes it off the hub at the next sync, its page, card and cover included. Renaming one keeps its history, and old links lead to the new name (`src/worker/github.ts:265` [renames], `src/worker/lib/alias.ts:4` [canonicalName]).

`/api/health` names the public projects that miss 1, 2 or 3 and those whose notes are over 14 days older than their newest commit (`src/worker/lib/github-parse.ts:418` [hubGaps], `src/worker/config.ts:43` [STALE_STAGE_DAYS]).

Its `files` list names the files the hub can't use as written, with the reason: a `.devpulse.json` that isn't valid, notes without a readable Status line, or a file that is too big (`src/worker/lib/github-parse.ts:431` [fileProblems]).

## Free plan: limits and headroom

Read from Cloudflare's own pages on 25 Dec 2026; measured with 60 public projects and 34 live sites (Inbox 325). The hub must stay on the free plan.

| Limit (Workers Free) | Source | Measured | Headroom |
|---|---|---|---|
| 50 subrequests (fetches) per run | [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) | worst slot of a whole week 50, with 130 public repos and every site failing (`tests/unit/budget.test.ts`, part of `npm test`) | none in that worst case; the test fails if any slot needs 51 |
| 1,000 D1 queries per run | [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) | worst slot 25 (`budget.test.ts` holds it under 50) | about 40 times |
| 100,000 D1 rows written a day, enforced since 1 Sep 2026: over it, every query fails until 00:00 UTC | [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [changelog](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/) | full sync with nothing new 0 rows (was 2,885: every project, language and kept commit was written again each time); one repo pushed 8; an uptime slot of 30 sites 210. A day: about 20,000 for uptime plus about 8 per push | about 5 times on a quiet day, still about 3 times with 1,000 pushes |
| 5,000,000 D1 rows read a day | [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) | full sync about 8,300, uptime slot 273: at most about 830,000 a day even if every slot ran a full sync | about 6 times |
| 10 ms CPU per cron run | [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) | Node, warm median: full sync 19 ms with every file read, 8 ms when no file changed, change check 0.4 ms, uptime 1 ms (`tests/bench/cron-cpu.check.ts`, `BENCH_PUBLIC=60`). Cloudflare's own numbers on 22-23 Dec with 25 projects: full syncs 30-75 ms, no run stopped | over, as it already is today. Cloudflare allows short overruns; see "If it ever stops" |
| 5 cron triggers per account | [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) | 1 (`wrangler.jsonc`) | 4 |
| 100,000 requests a day | [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) | 96 cron runs plus page views; answers are cached at the edge for 5 minutes | plenty for a personal hub |

More live sites than one run may check (30): each slot checks the 30 checked longest ago, so every site takes its turn (34 sites: each one at least every 30 minutes), and Lighthouse measures the 30 measured longest ago each Monday (`src/worker/uptime.ts` [pickSites], `src/worker/psi.ts` [runPsi]). Before 25 Dec the 30 most recently pushed were checked and the rest never were.

Rows written: `npx vitest run --config tests/bench/vitest.config.ts tests/bench/d1-writes.check.ts` (Node 24) runs a day's work on a throwaway local D1 with every migration and prints D1's own row counts.

**If it ever stops:** the CPU limit is the one at risk. Cloudflare's dashboard (Workers, devpulse, Metrics) shows "Exceeded CPU" when a run is cut; the hub then keeps its last good data and `/api/health` says the job is late. The fix is splitting the full sync across two runs, not a paid plan.

## What goes stale if a step stops

| If this stops | What you see | How you find out |
|---|---|---|
| A repo file is broken | The hub quietly shows less for that project | `files` in `/api/health` |
| A session forgets the Status block | That project keeps its old stage and notes date; commits, CI and dates still move | `gaps.staleStage` in `/api/health` after 14 days |
| The work stays in an unmerged pull request | The hub shows the project as it is on the default branch | Nothing warns you |
| Tiers change in the tracker only | The order of the list stays the old one | Nothing warns you |
| The GitHub token expires | Everything from GitHub stays at its last good copy; uptime keeps running | `tokenExpires` in `/api/health` names the day; a banner and one email from 14 days before (`src/worker/lib/jobs.ts:54` [TOKEN_WARN_DAYS], `src/worker/alerts.ts:33`) |
| GitHub is down, or a full read fails | The last good copy stays. Nothing is deleted on a failed or half-empty answer (`src/worker/github.ts:262`) | A "Last updated" banner after 3 hours, and one email (`src/worker/lib/jobs.ts:54` [GITHUB_STALE_S]) |
| Only the file read fails | Stage, blurb, cover and links stay as they were; the rest updates (`src/worker/github.ts:225`) | Only the Worker's log |
| Uptime checks stop | Up or down and the 30-day figure freeze | The same banner and email, after 45 minutes (`src/worker/lib/jobs.ts:54` [UPTIME_STALE_S]) |
| Lighthouse calls fail | Old scores stay, or none show | `jobs.psi` in `/api/health` (`src/worker/psi.ts`) |
| The blog feed fails | The old posts stay (`src/worker/posts.ts:11` [JobError]) | `jobs.posts` in `/api/health` |
| The cron stops altogether | Everything freezes | The banner still appears, because the page's health check works the ages out itself (`src/worker/lib/jobs.ts:69` [computeHealth]). No email: the cron sends those |
| A merge to this repo is not deployed | The hub runs the old code | Nothing warns you. Deploys are by hand (README, "Deploy"), database update first |

Emails need the `ALERT_TO` secret; without it they are silently off (`src/worker/alerts.ts:21`).
