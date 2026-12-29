import { isHttps } from "../worker/lib/github-parse";
import { matchParts } from "./hubutil";

export type Res<T> = { state: "ok"; data: T } | { state: "empty" } | { state: "error"; busy?: boolean }; // busy: the API answered 429

export interface Project {
  repo: string; name: string; url: string | null; up: boolean | null; uptime30d: number | null; latencyMs: number[];
  ci: { status: string; conclusion: string | null; url: string } | null;
  lighthouse: { week: string; performance: number; accessibility: number; best_practices: number; seo: number } | null;
  deps: { url: string; name: string; indicator: string }[];
  // Hub fields (GitHub GraphQL sync). Public repos only; private repos never appear here.
  ciState: string | null; // raw statusCheckRollup: SUCCESS | FAILURE | ERROR | PENDING | EXPECTED
  description: string | null; topics: string[]; language: string | null;
  stars: number; forks: number; createdAt: string | null; pushedAt: string | null;
  release: { tag: string; at: string | null } | null; license: string | null;
  commitCount: number | null; loc: number | null; // loc = additions + |deletions| churn, an estimate
  languages: Language[];
  codeFreq: { week: number; add: number; del: number }[]; // last 26 weeks, week = unix seconds
  // Showcase (from .devpulse.json + README). cover = same-origin `/img/<name>` or null; readme = plain-text excerpt (render via textContent).
  tagline: string | null; featured: boolean; cover: string | null; readme: string | null;
  links: { label: string; url: string }[];
  // Stage from the repo's docs/next-session.md `## Status` block (null = no block yet). stageUpdated = YYYY-MM-DD from its `Updated:` line.
  stage?: string | null; stageUpdated?: string | null;
}
export interface Language { lang: string; bytes: number; color: string | null; pct: number }
export interface Languages { all: Language[] }
export interface Stats {
  streak: { current: number; longest: number };
  busiestWeekday: string | null; weekdayTotals: number[]; // Sunday..Saturday
  contributionsThisYear: number;
  mostActive30d: { repo: string; name: string; commits: number } | null;
  totals: { repos: number; commits: number; loc: number }; // public + private aggregates (rounded when approx)
  syncedAt: string | null; approx: boolean; // approx: private totals included and rounded
  health?: { stale: boolean; since: string | null; tokenDaysLeft: number | null; jobs?: Record<string, { ageMin: number | null; ok: boolean; err?: string | null }> };
}
export interface SiteStatus { name: string; repo: string; url: string; up: boolean | null; uptime90d: number | null; days: { date: string; up: number; total: number }[] }
export interface Incident { name: string; start: string; end: string | null; status: number | null }
export interface Status { sites: SiteStatus[]; incidents: Incident[] }
export interface Commit { repo: string; sha: string; message: string; author: string; ts: string; url: string }
export const NODATA = "no data yet";
export const BUSY = "busy right now, try again in a moment";
/** The message for a failed load: a 429 says to wait, anything else says it couldn't load. */
export const errText = (r: Res<unknown>) => (r.state === "error" && r.busy ? BUSY : "couldn't load");
export const COLLECTING = "collecting data — updates daily"; // code frequency: the LOC job runs daily at 00:30 UTC
/** ISO timestamp -> YYYY-MM-DD. */
export const fmtDate = (s: string) => s.slice(0, 10);
export interface Post { title: string; url: string; published: string }
export interface Heat { days: { date: string; count: number }[] }

/** An answer that never comes would hold up the whole page (and every later refresh), so it counts as failed after this long. */
export const WAIT_MS = 15_000;
/** `read` takes the parsed JSON and gives back the data, or null for an answer that isn't what this route sends: that is a failure
 *  ("couldn't load", and a good answer from before stays), never "no data yet". */
async function get<T>(path: string, read: (d: any) => T | null, isEmpty: (d: T) => boolean): Promise<Res<T>> {
  try {
    const r = await fetch(path, { signal: AbortSignal.timeout(WAIT_MS) });
    if (!r.ok) return r.status === 429 ? { state: "error", busy: true } : { state: "error" };
    const data = read(await r.json());
    return data === null ? { state: "error" } : isEmpty(data) ? { state: "empty" } : { state: "ok", data };
  } catch {
    return { state: "error" };
  }
}
/** The list's items that have these text fields: one broken item is left out, a list of nothing but broken ones (or no list) is null. */
function items<T>(a: unknown, ...text: (keyof T & string)[]): T[] | null {
  if (!Array.isArray(a)) return null;
  const good = a.filter((x) => x !== null && typeof x === "object" && text.every((k) => typeof x[k] === "string"));
  return good.length || !a.length ? good : null;
}
const none = (a: unknown[]) => a.length === 0;
/** An object whose list is under `key`. */
const within = <T extends object>(d: any, key: keyof T & string, list: unknown[] | null): T | null => (list ? { ...d, [key]: list } : null);

export const getProjects = () => get<Project[]>("/api/projects", (d) => items<Project>(d, "repo", "name"), none);
export const getCommits = () => get<Commit[]>("/api/commits", (d) => items<Commit>(d, "repo", "sha", "message", "ts", "url"), none);
export const getPosts = () => get<Post[]>("/api/posts", (d) => items<Post>(d, "title", "url", "published"), none);
export const getStats = () => get<Stats>("/api/stats", (d) => (d?.totals && (d.streak || !d.totals.repos) ? d : null), (s) => !s.totals.repos);
export const getLanguages = () => get<Languages>("/api/languages", (d) => within<Languages>(d, "all", items<Language>(d?.all, "lang")), (l) => none(l.all));
export const getStatus = () => get<Status>("/api/status", (d) => {
  const sites = items<SiteStatus>(d?.sites, "name", "repo", "url")?.filter((s) => Array.isArray(s.days));
  return within<Status>({ ...d, incidents: items<Incident>(d?.incidents ?? [], "name", "start") ?? [] }, "sites", sites ?? null);
}, (s) => none(s.sites));
export const getHeatmap = () => get<Heat>("/api/heatmap", (d) => within<Heat>(d, "days", items<Heat["days"][number]>(d?.days, "date")), (h) => none(h.days));

/** Create an element with text (textContent only) and optional class / attrs. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", cls = "", attrs: Record<string, string> = {}) {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (cls) e.className = cls;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}
/** appendChild loop: the workers-types Element.append overload shadows the DOM one. */
export const add = (p: Node, ...kids: (Node | string)[]) => {
  for (const k of kids) p.appendChild(typeof k === "string" ? document.createTextNode(k) : k);
};
/** Text with each search match wrapped in <mark> (text nodes only, never HTML). */
export function marked(text: string, q: string): DocumentFragment {
  const f = document.createDocumentFragment();
  for (const [t, hit] of matchParts(text, q)) if (t) f.appendChild(hit ? el("mark", t, "hl") : document.createTextNode(t));
  return f;
}
export const link = (text: string, href: string, cls = "") =>
  isHttps(href) ? el("a", text, cls, { href, target: "_blank", rel: "noopener noreferrer" }) : el("span", text, cls);

/** Replace the section body (everything after the h2) with the built node, or the empty/error message. */
export function show<T>(sectionId: string, res: Res<T>, build: (d: T) => HTMLElement) {
  const sec = document.getElementById(sectionId)!;
  // Built before the old content goes: an answer the section can't draw counts as failed, and never leaves it blank.
  let b: HTMLElement | null = null;
  if (res.state === "ok") try { b = build(res.data); } catch (e) { console.error(`${sectionId}:`, e); res = { state: "error" }; }
  if (res.state === "error" && sec.querySelector(":scope > .body:not(.skel)")) return; // a failed background refresh keeps the good data
  sec.querySelectorAll(":scope > .body, :scope > .empty").forEach((e) => e.remove());
  if (b) {
    b.classList.add("body");
    add(sec, b);
  } else {
    add(sec, el("p", res.state === "empty" ? NODATA : errText(res), `empty${res.state === "error" ? " empty--err" : ""}`, { role: "status" }));
  }
}
