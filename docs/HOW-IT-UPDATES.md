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
| Every 15 minutes | One small question to GitHub: did any repo's name, push date, settings or CI result change? Only then a full read | `src/worker/github.ts:179` [githubTick], `:169` [fingerprint] |
| Every hour | The full read, changed or not, plus the latest blog posts | `src/worker/github.ts:201` [syncGithub], `src/worker/cron.ts:37` [syncPosts] |
| Every 15 minutes | Open each live site once; a site that just failed is tried a second time before it counts as down | `src/worker/cron.ts:33` [runUptime], `src/worker/config.ts:16` |
| 00:00 daily | Read every file again, refresh the contributions calendar and each repo's commits of the last 30 days ("Top 30d"; when that refresh fails, every hour tries again until yesterday is in), delete history older than 90 days | `src/worker/github.ts:245` [daily], `:363`, `src/worker/cron.ts:38` [pruneChecks], `src/worker/config.ts:30` [RETENTION_DAYS] |
| 00:30 daily | Line counts | `src/worker/cron.ts:28` [syncLoc] |
| Monday 01:00 | Lighthouse scores, up to 30 sites | `src/worker/cron.ts:29` [runPsi], `src/worker/config.ts:14` [MAX_SITES] |

The 00:30 and Monday 01:00 runs do only that one job, because the free plan limits what one run may do (`src/worker/cron.ts:15`).

## What it reads from GitHub

- **Public repos you own, not forks**, newest push first, up to 100 (`src/worker/github.ts:31` [REPOS_QUERY], `src/worker/config.ts:2` [MAX_REPOS]): name, description, website, topics, stars, dates, languages, latest release, licence, CI result and the ten newest commits on the default branch.
- **Four files, by exact name, from the default branch** (`src/worker/github.ts:52` [FILES]): `.devpulse.json`, `README.md`, `docs/next-session.md`, and `docs/prompts/next-session.md` only when a repo has no `docs/next-session.md` (`src/worker/github.ts:58` [wantedFiles]). Files over 8 KB, 32 KB and 32 KB are skipped (`src/worker/lib/github-parse.ts:6`, `src/worker/config.ts:9`). They are read for the 50 most recently pushed repos (`src/worker/config.ts:8` [BLOBS_MAX]).
- **Private repos**: how many there are, their languages, and commit and line totals, all added together. Their files are never read and nothing that names one is stored (`src/worker/github.ts:42` [PRIV_QUERY], `src/worker/lib/github-parse.ts:329` [PrivAgg]).

A branch or an open pull request changes nothing on the hub. Only what is merged to the default branch counts.

## What each repo's files feed

### `docs/next-session.md`, the `## Status` block

Two lines are used, `Status:` and `Updated:` (`src/worker/lib/github-parse.ts:68` [parseStage]). The other lines are never stored.

- `Status:` gives the stage on the list and the board: Next, Planning, Building, In review, Shipped or Paused, or a common synonym such as Done or Parked (`src/worker/lib/github-parse.ts:39` [STAGE_WORDS]). `Scrapped` takes the project off the hub (`:37` [HIDE_STAGES]).
- `Updated:` gives the notes date. Write `2026-12-24`; `24 Dec 2026` works too (`:54` [parseUpdated]).
- The block has to sit near the top: only the first 6 KB of the file is scanned (`:44` [NOTES_SCAN]).

### `.devpulse.json`

Optional. Anything invalid is dropped, never guessed (`src/worker/lib/github-parse.ts:203` [parseShowcase], `:98` [parseDeps]).

| Field | Feeds | Without it |
|---|---|---|
| `showcase.tagline` | The one-line blurb | The GitHub description, else the README's first paragraph (`src/worker/lib/github-parse.ts:286` [readmeLead]) |
| `showcase.image` | The cover picture | The first picture the README shows from its own repo (`src/worker/lib/github-parse.ts:148` [readmeImage]) |
| `showcase.site` | Live link, uptime and Lighthouse, only when GitHub's "Website" field is empty (`src/worker/lib/github-parse.ts:385` [homepage]) | No live link, so no checks |
| `showcase.links` | Up to five extra links | None |
| `showcase.featured` | The Featured tile | Not featured |
| `deps` | Outside services whose status pages are shown with the project | None |

### `README.md`

A plain-text excerpt for the project's page (`src/worker/lib/github-parse.ts:249` [readmeExcerpt]), and the fallback cover.

## Tiers: the one thing kept by hand

The default order of the list comes from the "Showcase tier" and "Tier order" columns (and the groups under *By series* from the "Series" column) in the project tracker, copied into `src/web/tiers.ts:14` [TIERS]. The hub cannot read the tracker, so a tier changed there shows here only after someone edits that file and the hub is deployed. A project with no line sorts after every project that has one (`src/web/tiers.ts:34`).

Projects that must never show are in two lists, `HIDDEN_REPOS` and `HIDDEN_TAGS` (`src/worker/config.ts:37` [HIDDEN_REPOS], `:40` [HIDDEN_TAGS]). Those also need a deploy.

## What a new repo needs

To show up at all: be public, not a fork, not archived, without the `devpulse-ignore` topic (`src/worker/lib/github-parse.ts:28` [isEligible]). It appears within 15 minutes of its first push.

A repo made from `vincentwesley/starters` gets these by itself, with no edit to DevPulse or the tracker (`tests/unit/new-repo.test.ts`):

- Its name, language, commits, release, CI and licence, from GitHub.
- Its stage, because every starter's `docs/next-session.md` has the `## Status` block and the first run fills it.
- Its tagline, from the `.devpulse.json` the first run adds, or else the README's first paragraph. A paragraph still holding a `{{ }}` template slot is skipped, so starter text never shows.
- A place in the list after the tiered projects, until Vin gives it a tier.

To look finished, all on the default branch:

1. A GitHub description, or `showcase.tagline`.
2. `docs/next-session.md` with the `## Status` block.
3. A real screenshot in `showcase.image` (PNG, JPEG, WebP or GIF, committed in the repo).
4. The live address in GitHub's "Website" field, or `showcase.site`.
5. A line in `src/web/tiers.ts` once the tracker gives it a tier (add its series too, word for word).

Archiving a repo, making it private or giving it the `devpulse-ignore` topic takes it off the hub at the next sync, its page, card and cover included. Renaming one keeps its history (also when another project takes its old name), and old links lead to the new name (`src/worker/github.ts:291` [renames], `src/worker/lib/alias.ts:4` [canonicalName]).

`/api/health` names the public projects that miss 1, 2 or 3, those whose notes are over 14 days older than their newest commit, busy repos whose Status block and `.devpulse.json` both stayed the same for 60 days (`maybeStale`; the hub remembers the day it first saw each `.devpulse.json`, in meta `dp_since`, so the list starts filling 60 days after the deploy) and Building projects with no push for 90 days (`idleBuilding`) (`src/worker/lib/github-parse.ts:450` [hubGaps], `src/worker/config.ts:43` [STALE_STAGE_DAYS]).

Its `files` list names the files the hub can't use as written, with the reason: a `.devpulse.json` that isn't valid, notes without a readable Status line, or a file that is too big (`src/worker/lib/github-parse.ts:471` [fileProblems]).

## Before a deploy: the upgrade check

`bash scripts/upgrade-check.sh` (Inbox 328) runs what is live now (master) for three days of cron work on a throwaway local D1, applies this version's migrations twice (the second run must apply nothing), runs a day of this version on the same database, and asks every public address (`/`, `/api/*`, `/p/<name>`, `/badge/<name>.svg`, `/card/<name>.svg`, `/feed.xml`, `/week`). It passes when no project is lost, the GitHub job stays healthy and every address answers. Nothing touches the real database.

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

## Right after a deploy: five things to look at

Open each within 20 minutes of the deploy (the first sync runs on the next quarter hour). Nothing here needs a login.

1. **The list:** https://devpulse.vwesley.workers.dev opens with MossPDF and Editelier at the top (Lead), then DevPulse and MetaLens VGC (Strong). Clearslip is not on it.
2. **The views:** above the list, a List / Board / Timeline switch. Board shows columns by stage; Timeline shows bars on a dated axis. Each one shows projects, not an empty box.
3. **One project page:** open MossPDF from the list. Its page has the one-line description, the stage word, a live-site link and a picture (or a generated tile if it has none).
4. **The hub's own check:** https://devpulse.vwesley.workers.dev/api/health shows `"ok": true`, `"jobs"` > `"github"` with `"ok": true` and `"ageMin"` under 20, `"tokenDaysLeft"` over 14, and `"repos"` > `"capped": false`. `"maybeStale"` and the other `"gaps"` lists may name projects: they are notes, not errors. Each job also shows `"everyMin"`, how often the cron runs it: `"psi"` (Lighthouse) runs once a week, on Mondays at 01:00 UTC, and `"loc"` and `"prune"` once a day, so an age of a few days on `"psi"` is on time (`src/worker/lib/jobs.ts:54` [EVERY_MIN]).
5. **The first sync:** the header says "Updated" a few minutes ago (not hours), and no banner shows above the page (it would say the data is old, or that the GitHub token runs out soon).

If one is off, tell Claude which number, and paste what `/api/health` shows (it holds no secret: counts, names of public repos and job ages only). The table below says where each problem usually comes from.

## Going back to the last good version

What a bad deploy looks like: the page stays empty or loses its look, or `/api/health` shows an error page or `"ok": false` that is still there after 20 minutes. (A build that fails is not one: Cloudflare then keeps the old version up.)

1. Open https://dash.cloudflare.com > Workers & Pages > `devpulse` > Deployments.
2. Find the version that was live before the merge. Press the three dots on the right of it > "Rollback" > confirm. It is live within a minute.
3. Open https://devpulse.vwesley.workers.dev in a private window (Ctrl+Shift+N) and look at the first item of the list above.
4. Tell Claude what you saw. The code on GitHub still holds the merge, so the next merge publishes it again: the fix has to land first.

What it undoes: the hub's pages, its API and what the 15-minute job does. What it doesn't: the database, the secrets and settings in Cloudflare, and anything on GitHub. #43 brings no database update, so the version before it fits the same database; if a later merge does bring one, its pull request says whether the older version still works with it. Cloudflare keeps the 100 newest versions.

If the data itself looks wrong: wait for the next sync first. Projects, commits, languages and CI are read from GitHub again every hour and in full at 08:00 Singapore time, so they repair themselves. Only the uptime and Lighthouse history lives nowhere else. If that was damaged, ask Claude: the free plan can turn the whole database back to any minute of the last 7 days (D1 Time Travel). It overwrites what is there now, so it is never the first thing to try.

Sources: [Workers rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/), [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/).

## Something looks wrong on the hub

Most fixes happen in the project's own repo, not here, and show within 15 minutes of the merge (the next sync). `/api/health` is the hub's own to-do list: https://devpulse.vwesley.workers.dev/api/health (Inbox 332).

| What you see | Where to look | The fix |
|---|---|---|
| A project is missing | Is the repo public, not a fork, not archived, without the `devpulse-ignore` topic? Not on `HIDDEN_REPOS` (`src/worker/config.ts:37` [HIDDEN_REPOS]) and its notes don't say Scrapped? `repos` in `/api/health` says whether the 100-repo cap was reached (`src/worker/config.ts:2` [MAX_REPOS]) | Make the repo public, or take it off the hidden list here and deploy. It shows at the next sync |
| An old picture | The repo's `.devpulse.json` `showcase.image`, or the first picture its README shows (README, "Project showcase") | Point `showcase.image` at the new screenshot on the default branch. The picture's address changes with each push (`src/worker/routes/projects.ts:63` [cover]), so the 24-hour cache never holds the old one past the next sync |
| The wrong stage, or none | The `## Status` block in the repo's `docs/next-session.md` on the default branch; `gaps.noStage`, `gaps.staleStage` and `files` in `/api/health` | Fix the Status line there (one of Next, Planning, Building, In review, Shipped, Paused). A stage in an unmerged pull request doesn't count until it merges |
| A site shown as down | Open the site yourself. The address comes from the repo's GitHub "Website" field, else `showcase.site`; `/api/status` has the last checks | If the site is fine, check that address is the live one. For DevPulse itself, `SELF_URL` in `wrangler.jsonc` must match its own address (README, "Freshness and alerts") |
| "busy right now, try again in a moment" | The hub allows 60 requests per 10 seconds per visitor (`wrangler.jsonc`, `ratelimits`; README, "Rate limiting and headers"); the page says this after a 429 answer (`src/web/api.ts:41` [BUSY]) | Wait a minute and reload. Nothing is broken |
| "GitHub token expires in N days" or "has expired" | `tokenExpires` in `/api/health`; the banner shows from 14 days before (`src/web/shell.ts:61` [tokenDaysLeft]) | Make a new fine-grained token and store it with `npx wrangler secret put GITHUB_TOKEN` (README, "Secrets and network calls"). The banner clears at the next sync |
| "Last updated N hours ago" | `jobs` in `/api/health`: which job stopped and its error code | `auth` = token, `rate` = GitHub's limit (it clears by itself), anything else = see "What goes stale if a step stops" below |

## What goes stale if a step stops

| If this stops | What you see | How you find out |
|---|---|---|
| A repo file is broken | The hub quietly shows less for that project | `files` in `/api/health` |
| A session forgets the Status block | That project keeps its old stage and notes date; commits, CI and dates still move | `gaps.staleStage` in `/api/health` after 14 days |
| The work stays in an unmerged pull request | The hub shows the project as it is on the default branch | Nothing warns you |
| Tiers change in the tracker only | The order of the list stays the old one | Nothing warns you |
| The GitHub token expires | Everything from GitHub stays at its last good copy; uptime keeps running | `tokenExpires` in `/api/health` names the day; a banner and one email from 14 days before (`src/worker/lib/jobs.ts:58` [TOKEN_WARN_DAYS], `src/worker/alerts.ts:33` [TOKEN_WARN_DAYS]) |
| GitHub is down, or a full read fails | The last good copy stays. Nothing is deleted on a failed or half-empty answer (`src/worker/github.ts:288` [answered]) | A "Last updated" banner after 3 hours, and one email (`src/worker/lib/jobs.ts:58` [GITHUB_STALE_S]) |
| Only the file read fails | Stage, blurb, cover and links stay as they were; the rest updates, and the files are asked for again 15 minutes later (`src/worker/github.ts:249` [fetchFiles]) | Only the Worker's log |
| Uptime checks stop | Up or down and the 30-day figure freeze | The same banner and email, after 45 minutes (`src/worker/lib/jobs.ts:58` [UPTIME_STALE_S]) |
| Lighthouse calls fail | Old scores stay, or none show | `jobs.psi` in `/api/health` (`src/worker/psi.ts`) |
| The blog feed fails | The old posts stay (`src/worker/posts.ts:11` [JobError]) | `jobs.posts` in `/api/health` |
| The database doesn't answer | The hub still opens, says what couldn't load and offers Try again; a browser that has been here before shows its saved copy with a note (`src/worker/api.ts` [failure], `src/web/sw.js`) | `/api/health` shows an error instead of `"ok"` |
| The cron stops altogether | Everything freezes | The banner still appears, because the page's health check works the ages out itself (`src/worker/lib/jobs.ts:73` [computeHealth]). No email: the cron sends those |
| A merge to this repo is not deployed | The hub runs the old code | Nothing warns you. Cloudflare's Builds page for the Worker shows a failed build; without Git builds, deploys are by hand (README, "Deploy"), database update first |

Emails need the `ALERT_TO` secret; without it they are silently off (`src/worker/alerts.ts:21` [ALERT_TO]).
