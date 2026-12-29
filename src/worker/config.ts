// Server limits and windows.
export const MAX_REPOS = 100; // public repos kept per sync (one D1 batch, so no extra queries); subrequest budget is proven in tests/unit/budget.test.ts
export const REPO_PAGE = 35; // GraphQL page size: smaller pages answer faster (GitHub gives a query about 10 s, then answers 502)
export const MAX_REPO_PAGES = 3; // so the repo list is <= 3 GraphQL calls (<= 105 repos, most recently pushed first)
// The repo list asks only for file SIZES. The text of each public repo's .devpulse.json, README and progress notes
// (docs/next-session.md) comes from one separate call, skipping files over the limits below. Asking for every file's text in
// the list query made GitHub answer 502 on every sync (16 Dec 2026). If the files call fails, each project keeps what it showed.
export const BLOBS_MAX = 50; // public repos whose files one call reads (most recently pushed first); the rest keep their stored data
export const README_MAX_BYTES = 32 * 1024; // a bigger README gets no excerpt (only its first 8 KB is read anyway); keeps the files call small for the CPU limit
export const NOTES_MAX_BYTES = 32 * 1024;
export const GQL_TIMEOUT_MS = 20_000; // GraphQL calls (wall time only; a cron's CPU limit is unaffected by waiting)
export const BLOBS_TIMEOUT_MS = 25_000;
export const GQL_RETRY_DELAY_MS = 2_000; // one retry per sync after a 502/503/504 on the repo list
export const MAX_SITES = 30; // uptime / PSI targets per slot
export const MAX_STATUS_ORIGINS = 8; // statuspage fetches per hourly slot
// A site that was up and now fails is checked once more before it counts as down (one blip is not an outage).
export const UPTIME_RECHECK_MAX = 3; // re-checks per 15-min slot
export const UPTIME_RECHECK_HOURLY = 1; // hourly slots carry the full sync and statuspages, so less headroom (tests/unit/budget.test.ts)
export const UPTIME_RECHECK_DELAY_MS = 3_000;
export const CODEFREQ_MAX = 45; // repos per daily LOC slot (1 list call + 45 stats calls)
export const LOC_RETRY_MAX = 4; // code_frequency fetches (incl. the private list call) per hourly/15-min retry; leaves >= 3 spare per slot
export const LOC_RETRY_GAP_S = 600; // min seconds between two attempts at the same repo
export const CODEFREQ_WEEKS = 26;
export const PSI_TIMEOUT_MS = 60_000;
export const COMMITS_KEPT = 50;
export const COMMITS_PER_REPO = 5; // newest per repo returned (and protected from the global prune)
export const COMMITS_RETURNED = 60; // total cap for /api/commits
export const LATENCY_POINTS = 48;
export const UPTIME_DAYS = 30;
export const RETENTION_DAYS = 90;
export const POSTS = 5;
export const HEATMAP_DAYS = 365;

// Scrapped projects the hub never shows (matched on the repo name, any case). Their repos and data are left alone.
// The `devpulse-ignore` topic does the same per repo; this list is for repos we'd rather not touch.
// sg-rail, access-ease and gfx-kit: scrapped by Vin on 2026-12-12 (tracker rows OSS-10, EXT-11, FND-08 are in the Recycle Bin).
export const HIDDEN_REPOS: readonly string[] = ["duereminder", "paddyfield", "synthwave-drive", "sg-rail", "access-ease", "gfx-kit"];
// Projects that must never show but are private today: listed by tag, so this public file doesn't name them. The tag is
// `nameTag` (lib/github-parse.ts) of the lower-case repo name; the owner's tracker says which project it is (showcase tier "Hidden").
export const HIDDEN_TAGS: readonly string[] = ["e2aa2eee"];
// A project whose `## Status` "Updated" date is this many days older than its newest default-branch commit is listed in
// /api/health `gaps.staleStage`: code moved on but the progress notes (and so the hub's stage) didn't.
export const STALE_STAGE_DAYS = 14;
// /api/health `gaps.maybeStale`: a busy repo (MAYBE_STALE_PUSHES+ commits in the last MAYBE_STALE_DAYS) whose .devpulse.json and
// Status block haven't changed in that time, so its hub text may no longer fit. `gaps.idleBuilding`: Building, no push for IDLE_DAYS.
export const MAYBE_STALE_DAYS = 60, MAYBE_STALE_PUSHES = 5, IDLE_DAYS = 90;
// Finished or put-aside projects (Status Shipped or Paused) stay out of staleStage and maybeStale: notes there are allowed to rest.
// The web side keeps the same set (QUIET_STAGES in src/web/hubutil.ts).
export const QUIET_STAGES: ReadonlySet<string> = new Set(["Shipped", "Paused"]);
