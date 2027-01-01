import "./views.css";
import { add, el, fmtDate, marked, type Project, type Status } from "./api";
import { relTime, rowState, safeColor, STATE_TEXT } from "./hubutil";
import { seriesOf } from "./tiers";
import { toProjectPath } from "./urlstate";

// Other ways to see the project list: a board by stage (where each project is) and a timeline (when each one ran). The gallery is in gallery.ts.
// All draw the list the ledger already filtered and sorted, so search, chips, language, topic and "Show only these" apply.

export type Layout = "list" | "gallery" | "board" | "timeline";
export const LAYOUTS: [Layout, string][] = [["list", "List"], ["gallery", "Gallery"], ["board", "Board"], ["timeline", "Timeline"]]; // gallery.ts draws the gallery

/** Board columns, in the order work moves through them. "" = no stage yet (notes without a `## Status` block). */
export const STAGES = ["Next", "Planning", "Building", "In review", "Shipped", "Paused", ""] as const;
const STAGE_LABEL = (s: string) => s || "No stage yet";
const STAGE_KEY = (s: string) => (s ? s.toLowerCase().replace(/\s+/g, "-") : "none");

/** List -> non-empty board columns in stage order; each column keeps the list's order. Unknown stage words join "No stage yet". */
export function groupByStage(ps: Project[]): { stage: string; items: Project[] }[] {
  const known = new Set<string>(STAGES);
  const cols = new Map<string, Project[]>(STAGES.map((s) => [s, []]));
  for (const p of ps) cols.get(p.stage && known.has(p.stage) ? p.stage : "")!.push(p);
  return STAGES.map((stage) => ({ stage, items: cols.get(stage)! })).filter((c) => c.items.length);
}

/** A headed run of projects: a board column, or a headed part of the list and the timeline. */
export interface GroupOf { label: string; key: string; items: Project[] }
const byStage = (ps: Project[]): GroupOf[] => groupByStage(ps).map((c) => ({ label: STAGE_LABEL(c.stage), key: STAGE_KEY(c.stage), items: c.items }));
/** List -> one group per series, each where its first project stands in the list; projects with no series come last. */
export function groupBySeries(ps: Project[]): GroupOf[] {
  const m = new Map<string, Project[]>();
  for (const p of ps) { const s = seriesOf(p.repo); m.set(s, [...(m.get(s) ?? []), p]); }
  return [...m].sort((a, b) => Number(!a[0]) - Number(!b[0]))
    .map(([s, items]) => ({ label: s || "No series yet", key: `series-${s.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "none"}`, items }));
}
/** "Cosmos" + how many, for a group's heading. */
export function groupHead(g: GroupOf): (Node | string)[] {
  return [el("span", g.label), el("span", String(g.items.length), "vw-n", { "aria-label": `${g.items.length} ${g.items.length === 1 ? "project" : "projects"}` })];
}

const DAY = 86_400_000;
const time = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);
export interface Span { start: number; end: number; release: number | null }
/** A project's dates on the timeline: created -> last push (a push before its creation date, from an imported history, keeps creation). */
export function spanOf(p: Project): Span | null {
  const start = time(p.createdAt);
  if (Number.isNaN(start)) return null;
  const pushed = time(p.pushedAt);
  const rel = time(p.release?.at);
  return { start, end: Number.isNaN(pushed) ? start : Math.max(start, pushed), release: Number.isNaN(rel) ? null : rel };
}

/** Timeline domain [from, to] in ms and its ticks: years, or quarters when it spans under two years. */
export function timeAxis(spans: Span[], now: number): { from: number; to: number; ticks: { at: number; label: string }[] } {
  const lo = spans.length ? Math.min(...spans.map((s) => s.start)) : now - 365 * DAY;
  const from = Date.UTC(new Date(lo).getUTCFullYear(), new Date(lo).getUTCMonth(), 1); // start of the first month
  const to = Math.max(now, ...spans.map((s) => s.end));
  const span = Math.max(DAY, to - from);
  const ticks: { at: number; label: string }[] = [];
  const quarters = span < 2 * 365 * DAY;
  const d = new Date(from);
  // first tick at or after `from`: the next quarter start, or the next 1 January
  let y = d.getUTCFullYear(), m = quarters ? Math.ceil(d.getUTCMonth() / 3) * 3 : d.getUTCMonth() === 0 ? 0 : 12;
  for (let n = 0; n < 60; n++) {
    const at = Date.UTC(y, m, 1); // Date.UTC rolls month 12+ into the next year
    if (at > from + span) break;
    const t = new Date(at);
    ticks.push({ at, label: quarters ? `${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}` : String(t.getUTCFullYear()) });
    m += quarters ? 3 : 12;
  }
  return { from, to: from + span, ticks };
}
/**
 * Where a tick's label stands against its mark: the first starts at it, one in the last tenth of the axis ends at it (a
 * label centred there runs off the right edge: from 1 January, a "2027" tick sits right at today), the rest centre on it.
 */
export function tickSide(at: number, axis: { from: number; to: number }, first: boolean): "start" | "end" | "mid" {
  if (first) return "start";
  return (at - axis.from) / (axis.to - axis.from) > 0.9 ? "end" : "mid";
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "18 Oct 2026" (UTC, the dates GitHub gives). */
export const longDate = (t: number) => { const d = new Date(t); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const monthYear = (t: number) => { const d = new Date(t); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
/** Pushed within this long = still being worked on: the bar runs to today. */
export const ACTIVE_DAYS = 30;

export interface ViewCtx { status: Status | null; bad: Set<string>; fresh: Set<string>; q?: string; now?: number; bySeries?: boolean }

export const newMark = () => { const n = el("span", "", "lg-new", { title: "Changed since your last visit" }); add(n, "new", el("span", " since your last visit", "sr-only")); return n; };
export function nameLink(p: Project, q = "") {
  const a = el("a", "", "lg-name vw-name", { href: toProjectPath(p.name) });
  add(a, marked(p.name, q));
  a.dataset.vp = p.name;
  return a;
}
export function statusDot(p: Project, bad: Set<string>) {
  const rs = rowState(p, bad);
  const f = document.createDocumentFragment();
  add(f, el("span", "", "dp-status", { "data-s": rs, "aria-hidden": "true" }), el("span", STATE_TEXT[rs], "sr-only"));
  return f;
}

/** Board: one column per stage (or series) that has projects, cards in list order. */
export function board(list: Project[], ctx: ViewCtx): HTMLElement {
  const root = el("div", "", "vw-board");
  let i = 0;
  for (const col of ctx.bySeries ? groupBySeries(list) : byStage(list)) {
    const key = col.key;
    const sec = el("section", "", "vw-col", { "data-stage": key, "aria-labelledby": `vw-h-${key}` });
    const h = el("h3", "", "vw-colh", { id: `vw-h-${key}` });
    add(h, ...groupHead(col));
    const ul = el("ul", "", "vw-cards");
    for (const p of col.items) {
      const li = el("li", "", "vw-item vw-card");
      li.dataset.name = p.name;
      li.style.setProperty("--i", String(Math.min(i++, 20)));
      const head = el("div", "", "vw-top");
      add(head, statusDot(p, ctx.bad), nameLink(p, ctx.q));
      if (ctx.fresh.has(p.name)) add(head, newMark());
      add(li, head);
      const blurb = p.tagline ?? p.description;
      if (blurb) { const b = el("p", "", "vw-blurb"); add(b, marked(blurb, ctx.q ?? "")); add(li, b); }
      const meta = el("p", "", "vw-meta meta");
      if (ctx.bySeries && p.stage) add(meta, el("span", p.stage)); // the columns no longer say it
      if (p.language) {
        const dot = el("i", "", "lg-dot", { "aria-hidden": "true" });
        dot.style.background = safeColor(p.languages?.find((l) => l.lang === p.language)?.color);
        add(meta, el("span", "", "vw-lang"));
        add(meta.lastChild!, dot, p.language);
      }
      if (p.pushedAt) add(meta, el("span", `pushed ${relTime(p.pushedAt)}`, "", { title: fmtDate(p.pushedAt) }));
      if (p.release) add(meta, el("span", p.release.tag, "vw-rel", { title: p.release.at ? `Release ${p.release.tag}, ${fmtDate(p.release.at)}` : `Release ${p.release.tag}` }));
      if (meta.childNodes.length) add(li, meta);
      add(ul, li);
    }
    add(sec, h, ul);
    add(root, sec);
  }
  return root;
}

/** Timeline: each project's life from creation to its last push, its latest release marked, on one shared time axis. */
export function timeline(list: Project[], ctx: ViewCtx): HTMLElement {
  const now = ctx.now ?? Date.now();
  const heads = new Map<Project, GroupOf>(ctx.bySeries ? groupBySeries(list).map((g) => [g.items[0], g]) : []);
  const rows = list.map((p) => ({ p, s: spanOf(p) }));
  const dated = rows.filter((r) => r.s).map((r) => r.s!) as Span[];
  const ax = timeAxis(dated, now);
  const pct = (t: number) => `${(((t - ax.from) / (ax.to - ax.from)) * 100).toFixed(3)}%`;
  const root = el("div", "", "vw-tl");
  root.style.setProperty("--now", pct(now));

  const axis = el("div", "", "vw-axis", { "aria-hidden": "true" });
  const scale = el("div", "", "vw-ticks");
  // A narrow list keeps fewer labels: on a quarter axis only each January (as its year), else every other year.
  const years = ax.ticks.filter((t) => new Date(t.at).getUTCMonth() === 0);
  const quarterAxis = ax.ticks.some((t) => /\D/.test(t.label));
  const minor = (t: { at: number }, i: number) => (quarterAxis ? years.length > 0 && !years.includes(t as never) : ax.ticks.length > 4 && i % 2 === 1);
  for (const [i, t] of ax.ticks.entries()) {
    const k = el("span", "", `vw-tick${minor(t, i) ? " vw-tick--minor" : ""}${tickSide(t.at, ax, i === 0) === "end" ? " vw-tick--end" : ""}`);
    if (quarterAxis && years.includes(t)) add(k, el("span", t.label.split(" ")[0] + " ", "vw-mo"), t.label.split(" ")[1]);
    else add(k, t.label);
    k.style.left = pct(t.at);
    add(scale, k);
  }
  add(axis, el("span"), scale);

  const ul = el("ul", "", "vw-rows");
  rows.forEach(({ p, s }, i) => {
    const g = heads.get(p);
    if (g) {
      const h = el("h3", "", "vw-colh");
      const gl = el("li", "", "vw-gh");
      add(h, ...groupHead(g));
      add(gl, h);
      add(ul, gl);
    }
    const li = el("li", "", "vw-item vw-row");
    li.dataset.name = p.name;
    li.style.setProperty("--i", String(Math.min(i, 20)));
    const who = el("div", "", "vw-who");
    const top = el("div", "", "vw-top");
    add(top, statusDot(p, ctx.bad), nameLink(p, ctx.q));
    if (ctx.fresh.has(p.name)) add(top, newMark());
    add(who, top);
    const track = el("div", "", "vw-track");
    if (s) {
      const active = now - s.end < ACTIVE_DAYS * DAY;
      const end = active ? Math.max(s.end, now) : s.end;
      const words = [`started ${longDate(s.start)}`, active ? `still active, last push ${longDate(s.end)}` : `last push ${longDate(s.end)}`];
      if (s.release !== null) words.push(`release ${p.release!.tag} on ${longDate(s.release)}`);
      add(who, el("span", `${monthYear(s.start)} – ${active ? "now" : monthYear(s.end)}${p.release ? ` · ${p.release.tag}` : ""}`, "vw-when meta"));
      const bar = el("span", "", `vw-bar${active ? " is-active" : ""}`, { role: "img", "aria-label": `${p.name}: ${words.join(", ")}`, title: words.join(", ") });
      bar.style.left = pct(s.start);
      bar.style.width = `max(4px, calc(${pct(end)} - ${pct(s.start)}))`;
      const lc = p.languages?.find((l) => l.lang === p.language)?.color;
      bar.style.setProperty("--c", safeColor(lc));
      add(track, bar);
      if (s.release !== null) {
        const r = el("span", "", "vw-relmark", { "aria-hidden": "true", title: `${p.release!.tag}, ${longDate(s.release)}` });
        r.style.left = pct(s.release);
        add(track, r);
      }
    } else {
      add(who, el("span", "no dates yet", "vw-when meta"));
    }
    add(li, who, track);
    add(ul, li);
  });
  const key = el("p", "", "vw-key meta");
  add(key, el("span", "Repo created to last push", "vw-k vw-k--bar"), el("span", "Latest release", "vw-k vw-k--rel"), el("span", "Today", "vw-k vw-k--now"));
  add(root, axis, ul, key);
  return root;
}
