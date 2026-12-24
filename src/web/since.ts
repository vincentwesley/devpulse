import type { Project } from "./api";
import { plural } from "./hubutil";

// "Since your last visit": which projects got new commits or a release since this browser last looked.
// Kept on this device only (localStorage), never sent anywhere. A visit ends after 30 quiet minutes,
// so refreshing or coming back from a project page keeps the same baseline.

export const KEY = "devpulse-visit";
export const GAP_MS = 30 * 60 * 1000;
export interface Visit { base: string | null; at: string }
export interface Since { base: string; pushed: string[]; released: string[]; names: Set<string> }

const iso = (v: unknown): v is string => typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v));

/** Stored value -> Visit, or null for anything missing or malformed. */
export function parseVisit(raw: string | null): Visit | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Visit>;
    if (!v || typeof v !== "object" || !iso(v.at) || !(v.base === null || iso(v.base))) return null;
    return { base: v.base, at: v.at };
  } catch {
    return null;
  }
}

/** The visit after this page load: a new visit takes the last one's time as its baseline. */
export function nextVisit(prev: Visit | null, now: number): Visit {
  const at = new Date(now).toISOString();
  if (!prev) return { base: null, at };
  const last = Date.parse(prev.at);
  if (last > now) return { base: prev.base, at }; // a clock that went back: keep the old baseline
  return { base: now - last > GAP_MS ? prev.at : prev.base, at };
}

/** Projects pushed or released after `base`, in list order. */
export function changesSince(ps: Project[], base: string | null): Since | null {
  if (!base) return null;
  const t = Date.parse(base);
  const after = (s: string | null | undefined) => !!s && Date.parse(s) > t;
  const pushed = ps.filter((p) => after(p.pushedAt)).map((p) => p.name);
  const released = ps.filter((p) => after(p.release?.at)).map((p) => p.name);
  return { base, pushed, released, names: new Set([...pushed, ...released]) };
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [["year", 31_536_000], ["month", 2_592_000], ["week", 604_800], ["day", 86_400], ["hour", 3_600], ["minute", 60]];
const RTF = new Intl.RelativeTimeFormat("en", { numeric: "always" });
/** "3 hours ago", "2 days ago": whole words, so it reads inside a sentence (no "last mo."). */
export function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  for (const [u, n] of UNITS) if (s >= n) return RTF.format(-Math.floor(s / n), u);
  return "just now";
}

/** One plain sentence for the ledger. */
export function sinceText(s: Since, now = Date.now()): string {
  const when = ago(s.base, now);
  if (!s.names.size) return `Nothing new since your last visit ${when}.`;
  const parts = [];
  if (s.pushed.length) parts.push(`${plural(s.pushed.length, "project")} got new commits`);
  if (s.released.length) parts.push(`${s.released.length === 1 ? `${s.released[0]} has` : `${s.released.length} projects have`} a new release`);
  return `Since your last visit ${when}: ${parts.join(" and ")}.`;
}

let memo: Visit | null | undefined;
/** This page load's visit (read and written once; blocked storage gives no baseline and never throws). */
export function thisVisit(now = Date.now()): Visit | null {
  if (memo !== undefined) return memo;
  try {
    memo = nextVisit(parseVisit(localStorage.getItem(KEY)), now);
    localStorage.setItem(KEY, JSON.stringify(memo));
  } catch {
    memo = null;
  }
  return memo;
}
