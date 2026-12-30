# DevPulse

Public, read-only dashboard for the health of vincentwesley's deployed projects: commits and heatmap, CI, uptime, languages, lines-of-code estimate, weekly Lighthouse scores and latest blog posts. Runs on Cloudflare Workers + D1. Live data only: projects are discovered from GitHub and nothing is mocked outside tests.

**Live:** https://devpulse.vwesley.workers.dev · **Stage:** in use, and still growing

## Screens

![DevPulse demo: the hub, filtering the project list, opening a project and finding another with the command palette](docs/screens/readme/demo.gif)

| Hub, desktop | Project, desktop |
|---|---|
| ![The hub at 1280 px: featured project, pulse, totals, languages and contributions](docs/screens/readme/hub-1280-dark.png) | ![The project list with a project open in the side pane](docs/screens/readme/project-1280-dark.png) |

| Hub, phone | Project page, phone |
|---|---|
| <img src="docs/screens/readme/hub-375-dark.png" alt="The hub on a 375 px phone" width="300"> | <img src="docs/screens/readme/project-375-dark.png" alt="A project page on a 375 px phone" width="300"> |

Sample data: these pictures use the test fixtures (`tests/e2e/fixtures/`), not the live site, so the projects and numbers are made up.

## Run
```
npm ci
npm run db:migrate:local
cp .dev.vars.example .dev.vars   # fill in values
npm run dev                       # frontend; use `npx wrangler dev` for the Worker
npm run typecheck && npm test && npm run build
```

## Deploy
**Migrate remote BEFORE deploy**: `npm run db:migrate:remote`, then `npx wrangler deploy`. New code reads columns/tables that only exist after the migration (e.g. 0005 showcase columns, 0008 stage columns); deploying first breaks `/api/projects`.

`npx wrangler deploy` runs `npm run build` first (the `build` command in `wrangler.jsonc`), so `dist/` is always fresh; there's no separate build step to remember. Deploys are by hand until Cloudflare's Git builds are connected (Workers & Pages > devpulse > Settings > Builds > Connect: branch `master`, build command empty, deploy command `npx wrangler deploy`); from then on every merge into `master` deploys by itself. A Git build never runs a migration, so a pull request with a new file in `migrations/` says so on its first line, and that migration runs before the merge. Going back after a bad deploy: [docs/HOW-IT-UPDATES.md](docs/HOW-IT-UPDATES.md#going-back-to-the-last-good-version).

## Secrets and network calls
Worker secrets (never committed; see `.dev.vars.example`):
- `GITHUB_TOKEN`: fine-grained token, **All repositories** (needed for private aggregates), read-only: Metadata, Contents, Commit statuses, Actions (Contents feeds `.devpulse.json`/README, Commit statuses feeds `ci_state`; there is no "Checks" permission). The site shows a banner when the token is within 14 days of expiry (read from the `GitHub-Authentication-Token-Expiration` response header). Public repos are listed by name; with access to private repos they contribute **aggregates only** (language bytes, commit and line counts), never a name, URL or message.
- `PSI_KEY` (optional, recommended): Google API key for PageSpeed Insights. Without one Google allows only a small shared quota; up to 23 Dec 2026 no Lighthouse score had ever been stored (every weekly call failed, most likely on that quota), and the weekly `psi` job now reports such failures in `/api/health` (`err`: `rate` for a quota answer). The call asks Google for the four scores only (`fields=lighthouseResult/categories/*/score`), not the whole report, which is around a megabyte per site and would cost the cron far more than its 10 ms of CPU to parse.
- `ALERT_TO` (optional): the address that receives alert emails; it must be a verified destination in Cloudflare Email Routing. Var `ALERT_FROM` (`wrangler.jsonc`, `alerts@vwesley.dev`) must be on that Email Routing domain. The `send_email` binding `ALERT` has no destination in the config, so no address is committed. Setup: Cloudflare dashboard > Email > Email Routing for the domain > enable, add your address as a destination and verify it, then `npx wrangler secret put ALERT_TO`. Missing binding or secret = alerts silently off.

Outbound calls (Worker only, never the browser): `api.github.com` (GraphQL sync, `stats/code_frequency`), `www.googleapis.com` (PageSpeed Insights, weekly Lighthouse scores), each monitored site and status page (uptime), and the optional blog RSS feed.

## How the hub stays current (no hand edits)
Everything on the hub comes from places the work already updates, so nobody edits DevPulse to keep it current. [docs/HOW-IT-UPDATES.md](docs/HOW-IT-UPDATES.md) has the full picture: the timetable, what each file feeds, and what goes stale if a step stops. In short:

| What you see | Where it comes from | How it changes |
|---|---|---|
| Which projects show | Every public, non-fork, non-archived repo | New repo appears at the next sync; archive it, add the `devpulse-ignore` topic, or write `Status: Scrapped` in its notes to take it off |
| Stage (Building, Shipped, ...) and "notes" date | The `## Status` block at the top of the repo's `docs/next-session.md` (`- Status:` and `- Updated:` lines) | Every Claude session updates that block before it ends (repo `CLAUDE.md`, "Progress notes"); the push triggers a sync |
| One-line blurb | `.devpulse.json` `showcase.tagline`, else the GitHub repo description, else the README's first paragraph (one line, 200 characters at most) | Edit either |
| Cover picture | `.devpulse.json` `showcase.image`, else the first picture the README shows from the repo itself (a still one before a GIF), else a drawn one: the name on its languages' colours over its last weeks of work (`src/web/art.ts`) | Edit either |
| Live link, uptime, Lighthouse | The repo's GitHub "Website" field (https), else `.devpulse.json` `showcase.site` | Edit either (a session can add `showcase.site` itself; the Website field is a repo setting) |
| Commits, CI, release, languages, README excerpt | GitHub | Every push |

The stage reader keeps only a known stage word (Next, Planning, Building, In review, Shipped, Paused, plus synonyms like Done or Parked) and a real `YYYY-MM-DD` date. The other lines of the block (what changed, next step, what waits on the owner) are never read into the database or shown. Notes are read for public repos only; a private repo's notes are never fetched (to take a private repo out of the private totals, archive it or give it the `devpulse-ignore` topic). A missing or unrecognised block shows no stage (no placeholder).

`/api/health` lists, by name, public projects that still have no blurb (`gaps.noBlurb`), no stage (`gaps.noStage`), a stage older than their code (`gaps.staleStage`) or no cover picture (`gaps.noCover`), a busy repo (5 or more commits in 60 days) whose Status block and `.devpulse.json` haven't changed in those 60 days (`gaps.maybeStale`), and a Building project with no push for 90 days (`gaps.idleBuilding`), so a session can fix the gap at its source. Visitors see none of this. Its `files` list names each public repo with a file the hub can't use as written, and why: a `.devpulse.json` that isn't valid JSON or has a field the hub drops, notes with no Status line the hub can read, or a file over its size limit.

A change shows within 15 minutes: any push or repo setting change moves the change-check fingerprint and runs a full sync; the hourly sync is the safety net. The repo list asks GitHub for public repos only, with each file's size and git id (`.devpulse.json`, `README.md`, `docs/next-session.md`), in pages of 35 repos; private repos come from one separate list of up to 100 that asks only for their languages and commit count (a longer private list keeps the previous private totals). The public list retries a page once per sync if GitHub answers 502, 503 or 504 (its own timeout). The text of those files is read in one separate GraphQL call for up to 50 public repos (newest push first), and only for files within their size limits (8 KB, 32 KB, 32 KB) whose git id changed since the last read: an unchanged file keeps its last result (stored in `meta` 'files' with its id), so a push to one repo reads only that repo's changed files. The daily 00:00 UTC sync reads every file again, and so does the first sync after a change to the parsing rules (`FILES_PARSE` in `src/worker/github.ts`). The free plan gives a cron run 10 ms of CPU, and reading every README on every sync was most of a full sync's. Asking for every file's text inside the repo list made the query too slow for GitHub, and every sync failed. If the files call fails, the sync still finishes: each project keeps its stored stage, tagline, links, deps and README excerpt, and projects remembered as Scrapped stay hidden. The log line (`wrangler tail`) then reads `repo files sync failed: http (graphql 502), keeping stored project data` or similar, and a failed sync logs `cron github failed: <code> (<detail>)` with the HTTP status or `graphql timeout`, never a token or repo name. `/api/health` shows each job's last error code (`err`).

## Freshness and alerts
Cron every 15 min. Each non-hourly slot runs one small GraphQL change check (id, names, pushedAt, updatedAt, visibility, archived, CI state; stored as a SHA-256 in `meta`) and does a full sync only when it changed; the hourly slot always syncs. A sync that returns 0 repos, or fewer than half of the stored count, is refused (logged as a failed job, nothing deleted). A repo renamed on GitHub is matched by its permanent id: every table is re-keyed in one batch, the old name is kept in `repo_alias`, and `/badge`, `/card`, `/p`, `/img` 301 to the canonical name (lookups are case-insensitive). History of repos that really left is deleted by the daily prune after 7 days. Uptime runs after the GitHub step in the same slot, so it never records under an old name. The hub checks its own uptime through its static-assets binding when a site's host is the `SELF_URL` var (`wrangler.jsonc`): Cloudflare refuses a Worker's fetch of its own workers.dev address (error 1042, HTTP 404), which showed DevPulse as down from 14 Dec 2026 until this fix is deployed. Change `SELF_URL` with the domain. The redirects are `no-store` so case variants cannot grow the edge cache.

Lines of code: the 00:30 UTC job asks GitHub for `stats/code_frequency`; GitHub computes that lazily and answers 202 on the first request, and again after pushes while it recomputes. Every hourly and 15-minute slot then retries up to 4 repos that have no data yet or whose daily answer was a 202 (marked `loc_stale:<repo>` in `meta`, cleared on the next real answer, so an active repo never keeps an old count; never-counted first, each at most once per 10 minutes, tracked in `meta`), and the private aggregate once all public repos are done (only when there are at most 3 private repos; it is stored only when every private repo answered). Those retries stay within the 50-subrequest slot cap (tests/unit/budget.test.ts).
Each job writes a heartbeat to `jobs` (an error code `auth|rate|http|parse|budget|unknown`, never a message). `/api/health` (never cached) returns job ages (only for jobs the cron runs; the daily prune deletes heartbeat rows of any other job, such as an older deploy's), a `stale` flag, `tokenDaysLeft` and `tokenExpires` (the day the GitHub token runs out, never anything of the token); `/api/stats` carries the same as `health`. One email is sent when GitHub sync has failed for over 3 h, uptime checks are older than 45 min, or the token has 14 days left (deduped by `jobs.alerted_at`), and one when it clears. Bodies contain only a time or a count, never repo names.

## Public routes
Everything the hub shows can be read by anyone, without a key. All routes are GET, take no parameters (a query string is ignored) and are kept at Cloudflare's edge for the time in the last column. `:name` is a project's name on the hub; an unknown one gives a grey "unknown" picture with status 404. `tests/unit/public-routes.test.ts` asks each route in this table and fails when an answer, its type or its cache time stops matching.

| Address | What it returns | Type | Kept for |
|---|---|---|---|
| `/api/projects` | a list, one per public project: `name`, `repo`, `url`, `stage`, `tagline`, `description`, `topics`, `up`, `uptime30d`, `ciState`, `lighthouse`, `languages`, `release`, `pushedAt`, `links` and more | JSON | 5 min |
| `/api/status` | `sites` (each with `up`, `uptime90d` and its last 90 `days`) and `incidents` (the 30 newest, `end` is null while a site is down) | JSON | 5 min |
| `/api/stats` | `totals` (repos, commits, lines), `mostActive30d`, streaks, `syncedAt`, `approx` and `health` | JSON | 1 min |
| `/api/languages` | `all`: bytes and share per language | JSON | 5 min |
| `/api/heatmap` | `days`: commits per day for the last year | JSON | 5 min |
| `/api/commits` | a list of the newest commits, at most five per public repo, first line of the message only | JSON | 5 min |
| `/api/posts` | a list of the newest blog posts: `title`, `url`, `published` | JSON | 5 min |
| `/api/health` | `ok` and how old each background job's last good run is | JSON | not kept |
| `/feed.xml` | the 50 newest commits, releases and posts | Atom feed | 5 min |
| `/badge/:name.svg` | a small README badge: stage, CI when it fails, uptime | SVG | 5 min |
| `/card/:name.svg` | a 495 x 120 project card: tagline, languages, stars, uptime | SVG | 5 min |
| `/` | the hub; with JavaScript off, it lists every project with its stage, line and links | HTML | 5 min |
| `/p/:name` | the project's page; with JavaScript off, that project's line and links | HTML | 5 min |
| `/week` | the "This week" page | HTML | 5 min |
| `/year` | the year in code: numbers, months, busiest weeks, projects started, a picture to share | HTML | 5 min |

Private repos are only ever part of the rounded totals (`approx: true`). More than 60 requests in 10 seconds from one address get a 429 with `Retry-After`. The three pages (`/`, `/p/:name`, `/week`) are kept 5 minutes at the edge only: the browser asks again on every visit, and a new deploy never gets a page kept by the old one.

When the database or the Worker's own code fails, the pages still open (the built page without the saved project list, status 503, not kept), a badge or card is a grey "unavailable" picture, and the JSON routes answer `{"error":...}`; nothing shows a stack trace or a cause.

Project pages: `/p/:name` serves the app shell with per-project title, description, canonical, Open Graph and Twitter tags (values from D1, HTML-escaped; unknown names get the shell with status 404, `no-store`). `/img/:name` serves a project's declared cover image (see below).

## Layout and keyboard
Header: verdict pill (click "N need attention" to filter the ledger to Failing), updated-ago, command palette and theme buttons; a slim banner appears when data is stale, in plain words ("Last updated 4 hours ago. GitHub isn't answering right now, so this is the newest data the hub has."), or the GitHub token is near expiry (`/api/health`). If a refresh fails after a good load, the page keeps what it had and says how old it is, with a Try now button; when the server fails and the service worker answers from its saved copy, a one-line note says so. No answer is waited for longer than 15 seconds: after 6 the page says the hub is slow, then what didn't load says so with a Try again button, and an answer in the wrong shape counts as failed, never as "no data yet". If a part of the page itself can't load (often because the hub was just updated), a Reload page button takes its place. Then a bento strip (Pulse, Featured, Contributions, Totals, Languages), the **project ledger** (search, status chips, language filter, sortable columns; by default projects follow Vin's showcase tiers from his tracker, kept in `src/web/tiers.ts`; a Sort select replaces the headers on phones; a List / Gallery / Board / Timeline switch (kept in the link as `?view=gallery`, `?view=board` or `?view=timeline`, also in the command palette) shows the same filtered list as a gallery of large cards (cover, one line, Live and Repo buttons), as a board with one column per stage, or as a timeline with one bar per project from the day its repo was created to its last push, its latest release marked and a line for today; **By series** (`?group=series`) puts related projects together under a heading in all four, from the tracker's Series column in the same `tiers.ts`; **Highlights** (`?highlights=1`, beside All) keeps only the Lead and Strong projects from the same file, on top of the other filters; the tier names themselves never show on the hub; the Activity and Uptime columns hide while nobody has data; from your second visit a line above it says what changed since your last visit, marks those rows "new" and can show only them), a sticky detail pane on desktop or a full `/p/<name>` page on phones (with a Share button: the share sheet on phones, copy link elsewhere, and Previous / Next project links at the end that follow the list's current order), then Activity (recent commits by day with each project's latest release among them; a project's name opens it on the hub, and a select narrows the list to one project or one series), Uptime, Latest posts and the credits card. Dark by default, light via the toggle. `/week` (**This week** in the header, on phones a link beside the Projects heading; also in the palette) lists what changed in the last seven days: pushes, releases, stage changes and outages, one block per project. Print gives a light status report (no controls, banner, pane or credits art).
Keyboard: `/` or Ctrl/Cmd+K command palette (projects, sections, theme, *Show keyboard shortcuts*, *Copy feed URL*, *Copy status summary*, *Show projects as a list / gallery of pictures / board by stage / timeline*; Up/Down move, Enter runs), `?` shortcut help, `j`/`k` move through the ledger, `f` focuses its search, `v` shows it as a list, gallery, board or timeline in turn, Enter opens, the arrow keys and Home/End move through a chart (contribution days, weekdays, weekly activity, uptime bars) and the overview tiles, Esc closes the palette, the pane or the project page. Tap targets are at least 44px on phones.
Alert emails: see *Secrets* above (`ALERT_TO` + Email Routing); `/api/health` shows the job ages behind them.

## Project showcase (`.devpulse.json`)
A public repo can add an optional `showcase` block next to `deps` in its root `.devpulse.json` (8 KB max). Invalid fields are dropped silently; nothing is coerced.
```json
{
  "deps": ["https://www.githubstatus.com"],
  "showcase": {
    "featured": true,
    "tagline": "One line, 140 characters max.",
    "image": "docs/cover.png",
    "site": "https://example.pages.dev",
    "links": [{ "label": "Live demo", "url": "https://example.com" }]
  }
}
```
- `tagline`: string, 1-140 chars. `featured`: boolean. `links`: up to 5 of `{label (<=30 chars), url (https, no credentials)}`.
- `site`: the live site (https, no credentials, 300 chars max). Used only when the repo's GitHub "Website" field is empty or not https; it then becomes the project's link and is checked for uptime and Lighthouse like a Website field. If the files call fails, the stored site is kept.
- `image`: repo-relative path, `^[A-Za-z0-9._/-]{1,200}\.(png|jpe?g|webp|gif)$`, no `..`, no leading `/`. SVG is never served. With no `image`, the cover is the first picture the README shows from its own repo (markdown `![...](path)` or `<img src="path">`, outside code blocks and comments; badges and other sites skipped; PNG, JPEG or WebP before a GIF), under the same path rules.
- `/img/:name` fetches `raw.githubusercontent.com/<GITHUB_OWNER>/<repo>/HEAD/<image>` (owner and repo from the sync, never from the request), no redirects, 10 s timeout, image/png|jpeg|webp|gif only, 2 MB cap, served same-origin with `nosniff`, edge-cached 24 h. Any failure is a `no-store` 404. A cover stays at the edge for 24 hours, but is served from there only while the project is on the hub and has a cover, so a repo made private or archived stops showing its picture at the next sync.
- Privacy: the sync also reads `README.md` and stores a plain-text excerpt (<=1200 chars: first paragraphs and up to 6 bullets; badges, images, HTML and code stripped) for **public repos only**. Private repos' README, showcase and images are never stored or served.

Since your last visit: the hub keeps one value in this browser's localStorage (`devpulse-visit`: the time of your last visit and the one before it). It is never sent anywhere; a visit ends after 30 quiet minutes, so a refresh keeps the same marks. Clear site data to forget it.

## Rate limiting and headers
Cloudflare Workers Rate Limiting binding `RL` (`wrangler.jsonc`): 60 requests / 10 s per client IP (per location) across `/`, `/week`, `/year`, `/api/*`, `/badge/*`, `/card/*`, `/p/*`, `/feed.xml` (`/img/*` is exempt: name-validated, 2 MB cap, cached 24h at the edge and in the browser, so a page of covers cannot trip it); over the limit returns 429 `no-store` with `Retry-After` (on a page address, the page itself, so nobody lands on bare JSON). Without the binding (tests, local dev) there is no limit. Every Worker response carries HSTS, `Referrer-Policy: no-referrer`, `nosniff` and `frame-ancestors 'none'`; JSON without a TTL is `no-store`. The page CSP (`public/_headers`) is strict: no inline script/style, no third-party hosts, and `require-trusted-types-for 'script'; trusted-types devpulse`. The only Trusted Types sink the app hits is `navigator.serviceWorker.register`, fed by one `devpulse` policy that mints just `/sw.js` (`src/web/main.ts`); there is no `innerHTML` anywhere, and `tests/e2e/csp.spec.ts` fails on any violation. Deploys are local (`wrangler deploy`); CI only tests.

## Data
Stored in Cloudflare D1: project metadata, languages, uptime checks, Lighthouse scores (the UI shows only the latest week; rows older than 90 days are pruned daily), daily contribution counts and recent public commits. Lines of code are an estimate (additions + deletions summed from GitHub's weekly stats).
Privacy: private repos contribute combined numbers only, and the sync asks GitHub for nothing else about them (no commit messages, no file text). `/api/stats` rounds totals (commits to 10, lines to 1000) and sets `approx: true` when private data is included; `/api/languages` returns the combined list only, bytes rounded to 10,000 when private repos are in it (each public repo's exact bytes are in `/api/projects`, so an exact total would give the private part away). The public source names no private repo either: `src/web/tiers.ts` lists public repos only, and a private project that must stay off for good is listed by tag (`HIDDEN_TAGS`). `tests/unit/private-repos.test.ts` fills a private repo with marked text and searches every table and every answer for it. Uptime is summarised by the 15-minute cron (`uptime_summary`, `daily_uptime`, `incidents`) so requests never scan raw checks.

## Notice
Provided as is, without warranty. Licensed under MIT (see `LICENSE`).

## Credits
Designed and built by Vin, Vin's Atelier (https://vwesley.dev). Logo by @portus_workstation / @wason25_pz (Instagram); the logo is all rights reserved (see NOTICE.md), not covered by the MIT licence.
