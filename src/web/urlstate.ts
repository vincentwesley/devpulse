import type { Sort, StatusFilter } from "./hubutil";
import type { Layout } from "./views";

export interface UrlState { q: string; sort: Sort; lang: string; status: StatusFilter; hl: boolean; topic: string; layout: Layout; group: Group; p: string }
/** "series" puts related projects together (the tracker's series, tiers.ts); "" is the plain order. */
export type Group = "" | "series";
const SORTS: Sort[] = ["showcase", "active", "stars", "name", "status", "lang", "ci", "uptime"];
const STATUSES: StatusFilter[] = ["all", "live", "failing", "wip"];
const ALT_LAYOUTS: Layout[] = ["gallery", "board", "timeline"]; // ?view=; "list" is the default and never written
const LEGACY_STATUS: Record<string, StatusFilter> = { up: "live", down: "failing" }; // old ?status=up|down links
export const DEFAULT_VIEW: Omit<UrlState, "p"> = { q: "", sort: "showcase", lang: "", status: "all", hl: false, topic: "", layout: "list", group: "" };

const dec = (s: string) => {
  try { return decodeURIComponent(s); } catch { return ""; }
};

/** Parse `?q=&sort=&lang=&status=&highlights=1&topic=&view=&group=` and the legacy `#p/<name>` hash; invalid values fall back to defaults. */
export function parseUrl(search: string, hash: string): UrlState {
  const u = new URLSearchParams(search);
  const sort = u.get("sort") as Sort, layout = u.get("view") as Layout, raw = u.get("status") ?? "", status = (LEGACY_STATUS[raw] ?? raw) as StatusFilter;
  return {
    q: (u.get("q") ?? "").slice(0, 100),
    sort: SORTS.includes(sort) ? sort : "showcase",
    lang: (u.get("lang") ?? "").slice(0, 60),
    status: STATUSES.includes(status) ? status : "all",
    hl: u.get("highlights") === "1", // Lead and Strong only (tiers.ts isHighlight); the tier names never show on the hub
    topic: (u.get("topic") ?? "").slice(0, 60),
    layout: ALT_LAYOUTS.includes(layout) ? layout : "list",
    group: u.get("group") === "series" ? "series" : "",
    p: hash.startsWith("#p/") ? dec(hash.slice(3)).slice(0, 120) : "",
  };
}
/** "?a=b" for the non-default filters, "" when all default. */
export function toSearch(s: Omit<UrlState, "p">): string {
  const u = new URLSearchParams();
  if (s.q) u.set("q", s.q);
  if (s.sort !== "showcase") u.set("sort", s.sort);
  if (s.lang) u.set("lang", s.lang);
  if (s.status !== "all") u.set("status", s.status);
  if (s.hl) u.set("highlights", "1");
  if (s.topic) u.set("topic", s.topic);
  if (s.layout !== "list") u.set("view", s.layout);
  if (s.group) u.set("group", s.group);
  const str = u.toString();
  return str ? `?${str}` : "";
}
/** "#p/<name>" or "". */
export const toHash = (name: string) => (name ? `#p/${encodeURIComponent(name)}` : "");

/** "/p/<name>" -> decoded name; null for any other path (the list view). */
export function parseProjectPath(pathname: string): string | null {
  const m = /^\/p\/([^/]+)\/?$/.exec(pathname);
  return m ? dec(m[1]).slice(0, 120) || null : null;
}
/** The hub itself. Any other path that is no project, not /week and not /year gets the "Page not found" page. */
export const isHomePath = (pathname: string) => pathname === "/" || pathname === "/index.html";
/** The page of what changed in the last seven days. */
export const WEEK_PATH = "/week";
export const isWeekPath = (pathname: string) => pathname === WEEK_PATH || pathname === `${WEEK_PATH}/`;
/** One calendar year of work. */
export const YEAR_PATH = "/year";
export const isYearPath = (pathname: string) => pathname === YEAR_PATH || pathname === `${YEAR_PATH}/`;
export const toProjectPath = (name: string) => `/p/${encodeURIComponent(name)}`;
