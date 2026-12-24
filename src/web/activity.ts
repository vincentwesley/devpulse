import "./feed.css";
import { add, el, link, show, type Commit, type Project, type Res } from "./api";
import { firstLine, relTime } from "./hubutil";
import { navLink } from "./nav";
import { seriesOf } from "./tiers";
import { toProjectPath } from "./urlstate";

const STEP = 10;
const dayKey = (ts: string) => ts.slice(0, 10);
const dayLabel = (k: string) => new Date(k + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** Group newest-first commits by UTC day. */
export function groupByDay<T extends { ts: string }>(cs: T[]) {
  const m = new Map<string, T[]>();
  for (const c of cs) {
    const k = dayKey(c.ts);
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(c);
  }
  return [...m];
}

export interface Item { kind: "commit" | "release"; ts: string; repo: string; name: string | null; text: string; url: string; sha?: string }

/** The project a commit belongs to ("owner/name" or the bare repo name), or null. */
const projectOf = (repo: string, ps: Project[]) => ps.find((p) => p.repo === repo || p.name === repo || p.repo.endsWith(`/${repo}`)) ?? null;
const releaseUrl = (repo: string, tag: string) => `https://github.com/${repo.split("/").map(encodeURIComponent).join("/")}/releases/tag/${encodeURIComponent(tag)}`;

/** Commits plus each project's latest release, newest first. A release older than the oldest commit here is left out,
 *  so the feed never shows a lone old release below a gap it can't fill. */
export function feedItems(cs: Commit[], ps: Project[]): Item[] {
  const out: Item[] = cs.map((c) => ({ kind: "commit", ts: c.ts, repo: c.repo, name: projectOf(c.repo, ps)?.name ?? null, text: firstLine(c.message), url: c.url, sha: c.sha }));
  if (!cs.length) return out;
  const oldest = cs.reduce((m, c) => (c.ts < m ? c.ts : m), cs[0].ts);
  for (const p of ps) {
    const at = p.release?.at;
    if (!at || Number.isNaN(Date.parse(at)) || at < oldest) continue;
    out.push({ kind: "release", ts: at, repo: p.repo, name: p.name, text: `Released ${p.release!.tag}`, url: releaseUrl(p.repo, p.release!.tag) });
  }
  return out.sort((a, b) => b.ts.localeCompare(a.ts));
}

let pick = ""; // project filter (a name, or "series:<name>"), kept across refreshes on this page
const SERIES = "series:";
/** Series with two or more projects in the feed -> their project names, the most active series first. */
export function feedSeries(items: Item[]): [string, Set<string>][] {
  const m = new Map<string, { names: Set<string>; n: number }>();
  for (const it of items) {
    const s = it.name ? seriesOf(it.repo) || seriesOf(it.name) : "";
    if (!s) continue;
    const e = m.get(s) ?? { names: new Set<string>(), n: 0 };
    e.names.add(it.name!); e.n++;
    m.set(s, e);
  }
  return [...m].filter(([, e]) => e.names.size > 1).sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0])).map(([s, e]) => [s, e.names]);
}

export function renderActivity(commits: Res<Commit[]>, projects: Res<Project[]> = { state: "empty" }) {
  show("activity", commits, (all) => {
    const items = feedItems(all, projects.state === "ok" ? projects.data : []);
    const box = el("div");
    // Project filter: only projects with something in the feed, most active first.
    const counts = new Map<string, number>();
    for (const it of items) if (it.name) counts.set(it.name, (counts.get(it.name) ?? 0) + 1);
    const names = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([n]) => n);
    const series = new Map(feedSeries(items));
    if (pick && !counts.has(pick) && !series.has(pick.slice(SERIES.length))) pick = "";
    const bar = el("div", "", "act-bar");
    const sel = el("select", "", "act-pick", { id: "act-pick", name: "project" });
    const one = names.map((n) => el("option", `${n} (${counts.get(n)})`, "", { value: n }));
    add(sel, el("option", "All projects", "", { value: "" }));
    if (series.size) {
      const gs = el("optgroup", "", "", { label: "Series" }), gp = el("optgroup", "", "", { label: "Projects" });
      add(gs, ...[...series].map(([s, ns]) => el("option", `${s} (${[...ns].reduce((n, x) => n + counts.get(x)!, 0)})`, "", { value: SERIES + s })));
      add(gp, ...one);
      add(sel, gs, gp);
    } else add(sel, ...one);
    sel.value = pick;
    const count = el("p", "", "meta act-count", { role: "status" });
    if (names.length > 1) add(bar, el("label", "Project", "meta", { for: "act-pick" }), sel, count);
    const feed = el("div", "", "act-feed");
    const more = el("button", "", "hs-btn act__more", { type: "button", "aria-expanded": "false" });
    let shown = STEP;
    const draw = (focusFrom = -1) => {
      const inSeries = pick.startsWith(SERIES) ? series.get(pick.slice(SERIES.length)) : null;
      const list = pick ? items.filter((it) => (inSeries ? inSeries.has(it.name ?? "") : it.name === pick)) : items;
      feed.replaceChildren();
      let n = 0, target: HTMLElement | null = null;
      for (const [day, group] of groupByDay(list.slice(0, shown))) {
        const sec = el("div", "", "act-day");
        add(sec, el("h3", dayLabel(day), "act__day"));
        const ul = el("ul", "", "act");
        for (const it of group) {
          const li = el("li", "", it.kind === "release" ? "act--rel" : "");
          const a = link(it.text, it.url, "act__msg");
          a.title = it.text;
          if (n++ === focusFrom) target = a;
          // the project name opens its page on the hub; a repo the hub doesn't list stays plain text
          const repo = it.name ? navLink(it.name, toProjectPath(it.name), "act__repo") : el("span", it.repo.split("/").pop()!, "act__repo", { title: it.repo });
          const tag = it.kind === "release" ? el("span", "release", "act__sha act__tag") : link(it.sha!.slice(0, 7), it.url, "act__sha");
          add(li, repo, a, tag, el("span", relTime(it.ts), "act__meta"));
          add(ul, li);
        }
        add(sec, ul);
        add(feed, sec);
      }
      more.hidden = shown >= list.length;
      more.textContent = `Show more (${Math.max(0, list.length - shown)})`;
      more.setAttribute("aria-expanded", String(shown > STEP));
      count.textContent = pick ? `${list.length} of ${items.length}` : "";
      target?.focus();
    };
    more.addEventListener("click", () => { const from = shown; shown += STEP; draw(from); });
    sel.addEventListener("change", () => { pick = sel.value; shown = STEP; draw(); });
    draw();
    if (bar.childNodes.length) add(box, bar);
    add(box, feed, more);
    return box;
  });
}
