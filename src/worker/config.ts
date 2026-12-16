// Server limits and windows.
export const MAX_REPOS = 100; // public repos kept per sync (one D1 batch, so no extra queries); subrequest budget is proven in tests/unit/budget.test.ts
export const REPO_PAGE = 50; // GraphQL page size
export const MAX_REPO_PAGES = 3; // so a sync is <= 3 GraphQL calls for the repo list
// Progress notes (docs/next-session.md) are read in their own GraphQL call, after the repo list: adding them to the list
// query made it too slow for GitHub (every sync failed with "http" on 16 Dec 2026). One call, so a sync is <= 3 + 1.
export const NOTES_MAX = 50; // public repos whose notes one call reads (most recently pushed first); the rest keep their stored stage
export const GQL_TIMEOUT_MS = 20_000; // GraphQL calls (wall time only; a cron's CPU limit is unaffected by waiting)
export const NOTES_TIMEOUT_MS = 25_000;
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
export const HIDDEN_REPOS: readonly string[] = ["duereminder", "paddyfield", "synthwave-drive"];
