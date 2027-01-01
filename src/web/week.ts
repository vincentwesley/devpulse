import "./week.css";
import { add, BUSY, el, link, NODATA, type Commit, type Project, type Status } from "./api";
import { commitsFor, firstLine, plural } from "./hubutil";
import { navLink } from "./nav";
import { toProjectPath } from "./urlstate";

// /week: what changed across the public projects in the last seven days, from the same answers the hub already loads.

export const DAYS = 7;
const KEPT = 5; // the hub stores five commits a project (COMMITS_PER_REPO in the worker), so five shown may mean more
export interface Outage { start: string; end: string | null; gone?: boolean }
export interface Row { name: string; at: string; commits: Commit[]; more: boolean; pushed: boolean; release: string | null; releaseUrl: string; stage: string | null; stageDay: string | null; outages: Outage[] }
export interface Week { from: string; to: string; rows: Row[]; quiet: number }

const time = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);

/** Projects with something new since `now` minus seven days, the most recently changed first. */
export function weekOf(ps: Project[], commits: Commit[], status: Status | null, now: number): Week {
  const from = now - DAYS * 864e5, inside = (s: string | null | undefined) => time(s) >= from && time(s) <= now + 864e5;
  const rows: Row[] = [];
  for (const p of ps) {
    const cs = commitsFor(p, commits).filter((c) => inside(c.ts));
    const release = p.release && inside(p.release.at) ? p.release.tag : null;
    // A site that went down, came back, or is still down in these days.
    const outages = (status?.incidents ?? []).filter((i) => i.name === p.name && time(i.start) <= now && (i.end === null || time(i.end) >= from)).map(({ start, end }) => ({ start, end, ...(p.url ? {} : { gone: true }) }));
    const stageDay = p.stage && inside(p.stageUpdated) ? p.stageUpdated! : null, pushed = inside(p.pushedAt);
    if (!cs.length && !pushed && !release && !stageDay && !outages.length) continue;
    const at = [cs[0]?.ts, pushed ? p.pushedAt : null, release ? p.release!.at : null, stageDay, ...outages.map((o) => o.end ?? o.start)].filter((s): s is string => !!s).sort((a, b) => time(b) - time(a))[0];
    rows.push({ name: p.name, at, commits: cs, more: cs.length >= KEPT && (p.commitCount ?? KEPT + 1) > KEPT, pushed, release, releaseUrl: release ? `https://github.com/${p.repo.split("/").map(encodeURIComponent).join("/")}/releases/tag/${encodeURIComponent(release)}` : "", stage: stageDay ? p.stage! : null, stageDay, outages });
  }
  rows.sort((a, b) => time(b.at) - time(a.at) || a.name.localeCompare(b.name));
  return { from: new Date(from).toISOString(), to: new Date(now).toISOString(), rows, quiet: ps.length - rows.length };
}

const day = (s: string, weekday = true) => new Date(s).toLocaleDateString("en-GB", { ...(weekday ? { weekday: "short" } : {}), day: "numeric", month: "short", timeZone: "UTC" });
/** "45 minutes", "3 hours", "2 days": how long a site was down. */
export function lasted(ms: number): string {
  const m = Math.max(1, Math.round(ms / 6e4));
  return m < 90 ? plural(m, "minute") : m < 48 * 60 ? plural(Math.round(m / 60), "hour") : plural(Math.round(m / 1440), "day");
}
export const outageText = (o: Outage) => (o.end ? `Site was down for ${lasted(time(o.end) - time(o.start))} on ${day(o.start)}${o.gone ? "" : ", back up now"}` : `Site is down since ${day(o.start)}`);

/** One plain sentence on top: how many projects moved, releases, and sites that are down right now. */
export function weekSummary(w: Week): string {
  if (!w.rows.length) return "Nothing changed in the last seven days.";
  const rel = w.rows.filter((r) => r.release).length, down = w.rows.filter((r) => r.outages.some((o) => !o.end)).length;
  const sites = down ? `${plural(down, "site")} ${down === 1 ? "is" : "are"} down right now.` : "No site is down right now.";
  return `${plural(w.rows.length, "project")} changed${rel ? `, with ${plural(rel, "new release")}` : ""}. ${sites}`;
}

function rowEl(r: Row): HTMLElement {
  const li = el("li", "", "tw"), h = el("h2", "", "tw__t"), facts = el("ul", "", "tw__facts");
  add(h, navLink(r.name, toProjectPath(r.name)));
  add(li, h, el("span", day(r.at), "tw__d meta"));
  const fact = (cls: string, ...kids: (Node | string)[]) => { const f = el("li", "", cls); add(f, ...kids); add(facts, f); };
  for (const o of r.outages) fact(o.end ? "tw__f" : "tw__f tw__f--down", outageText(o));
  if (r.release) fact("tw__f tw__f--rel", "Released ", link(r.release, r.releaseUrl));
  if (r.stage) fact("tw__f", `Stage: ${r.stage}, noted ${day(r.stageDay!, false)}`);
  if (r.commits.length) fact("tw__f", `${r.commits.length}${r.more ? " or more" : ""} new ${r.commits.length === 1 ? "commit" : "commits"}`);
  else if (r.pushed) fact("tw__f", "New commits");
  add(li, facts);
  if (r.commits.length) {
    const ul = el("ul", "", "tw__cs");
    for (const c of r.commits) { const x = el("li"); add(x, link(firstLine(c.message), c.url, "tw__c")); add(ul, x); }
    add(li, ul);
  }
  return li;
}

/** The page's content (the router adds the way back). `state` is the project list's: an empty or failed load says so. */
export function weekEl(w: Week, state: string, busy: boolean): HTMLElement {
  const root = el("div", "", "week");
  add(root, el("h1", "This week", "dt-title", { tabindex: "-1" }), el("p", `${day(w.from, false)} to ${day(w.to, false)}`, "meta tw__range"));
  if (state !== "ok") { add(root, el("p", state === "empty" ? NODATA : busy ? BUSY : "couldn't load", "hub-desc")); return root; }
  add(root, el("p", weekSummary(w), "tw__sum"));
  if (w.rows.length) { const ul = el("ul", "", "tw__list"); add(ul, ...w.rows.map(rowEl)); add(root, ul); }
  if (w.rows.length && w.quiet) add(root, el("p", `${plural(w.quiet, "other project")} had a quiet week.`, "meta"));
  return root;
}
