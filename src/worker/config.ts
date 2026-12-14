// Server limits and windows.
export const MAX_REPOS = 50; // public repos kept per sync; subrequest budget is proven in tests/unit/budget.test.ts
export const REPO_PAGE = 50; // GraphQL page size
export const MAX_REPO_PAGES = 3; // so a sync is <= 3 GraphQL calls
export const MAX_SITES = 30; // uptime / PSI targets per slot
export const MAX_STATUS_ORIGINS = 8; // statuspage fetches per hourly slot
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
