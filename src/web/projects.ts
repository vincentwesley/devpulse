import { create, extent, line } from "d3";
import "./ledger.css";
import { add, el, fmtDate, marked, NODATA, show, type Commit, type Project, type Res, type Status } from "./api";
import { icon } from "./icons";
import { ciOf, dayClass, fmtPct, openIncidentRepos, plural, relTime, rowState, safeColor, siteFor, sortFilter, STATE_TEXT, type Sort, type StatusFilter } from "./hubutil";
import { byKeyboard, focusPaneTitle, navigate, openDetail } from "./nav";
import { linear } from "./scale";
import { lastBars, windowPct } from "./status";
import { changesSince, sinceText, thisVisit, type Since } from "./since";
import { isHighlight } from "./tiers";
import { DEFAULT_VIEW, isHomePath, parseUrl, toProjectPath, toSearch } from "./urlstate";
import { partFailed } from "./ui";
import { board, groupBySeries, groupByStage, groupHead, LAYOUTS, timeline, type Layout } from "./views";

// Toolbar state, seeded from the URL, survives the periodic re-render.
// Beside an open project (/p/<name>) the filters aren't in the address, so its history entry keeps them for a reload.
const { p: _p, ...seed } = parseUrl(isHomePath(location.pathname) ? location.search : String(history.state?.list ?? location.search), "");
const view: typeof DEFAULT_VIEW = seed;
let atHome = toSearch(view); // the filters as an address last held them
const saveUrl = () => {
  if (!isHomePath(location.pathname)) {
    if ((history.state?.list ?? "") !== toSearch(view)) history.replaceState({ ...history.state, list: toSearch(view) }, "");
    return;
  }
  atHome = toSearch(view);
  if (location.search !== atHome) history.replaceState(history.state, "", location.pathname + atHome + location.hash);
};
/** The address changed. Back and Forward bring that entry's filters back, unless they were changed beside an open project;
 *  a link to the list keeps the filters. Either way the address and the list say the same, so a reload or a copied link does too. */
export function syncList(fromHistory: boolean) {
  const then: string | undefined = isHomePath(location.pathname) ? location.search : history.state?.list;
  if (fromHistory && then !== undefined && then !== atHome && toSearch(view) === atHome) {
    const { p: _, ...f } = parseUrl(then, "");
    Object.assign(view, f);
    atHome = toSearch(view);
    draw?.();
  }
  saveUrl();
}

/** Sparkline of weekly churn; role=img so the cell has a text alternative. */
function spark(vals: number[], label: string) {
  const w = 120, h = 24;
  const [lo, hi] = extent(vals) as [number, number];
  const svg = create("svg").attr("class", "lg-spark").attr("viewBox", `0 0 ${w} ${h}`).attr("role", "img").attr("aria-label", label);
  const x = linear([0, Math.max(1, vals.length - 1)], [2, w - 2]);
  const y = linear([0, hi || 1], [h - 3, 3]);
  svg.append("path").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-width", 1.5)
    .attr("d", line<number>().x((_, i) => x(i)).y((v) => (lo === hi ? h / 2 : y(v)))(vals));
  return svg.node() as unknown as SVGElement;
}

/** Last-30-days uptime: tiny day cells + the percentage. Null without a live site / data. */
function uptimeCell(p: Project, st: Status | null) {
  const s = siteFor(p, st);
  const bars = s ? lastBars(s.days, 30) : [];
  const pct = s ? windowPct(bars) : null;
  if (!bars.length || pct === null) return null;
  const box = el("span", "", "lg-up");
  const strip = el("span", "", "up-bar", { role: "img", "aria-label": `Uptime, last ${bars.length} days: ${fmtPct(pct)}` });
  for (const d of bars) add(strip, el("i", "", "", { "data-c": dayClass(d).cls }));
  add(box, strip, el("span", fmtPct(pct), "lg-pct"));
  return box;
}

const dash = () => { const f = document.createDocumentFragment(); add(f, el("span", "—", "meta", { "aria-hidden": "true" }), el("span", "no data", "sr-only")); return f; };

interface Col { key: Sort | null; label: string; cls: string }
const COLS: Col[] = [
  { key: "status", label: "Status", cls: "c-st" },
  { key: "name", label: "Project", cls: "c-name" },
  { key: "lang", label: "Language", cls: "c-lang" },
  { key: null, label: "Activity", cls: "c-spark" },
  { key: "ci", label: "CI", cls: "c-ci" },
  { key: "active", label: "Last push", cls: "c-push" },
  { key: "uptime", label: "Uptime 30d", cls: "c-up" },
];
const SORTS: [Sort, string][] = [["showcase", "Showcase"], ["active", "Last push"], ["name", "Name"], ["status", "Status"], ["lang", "Language"], ["ci", "CI"], ["uptime", "Uptime"]];
const sortAria =(k: Sort): "ascending" | "descending" => (k === "active" ? "descending" : "ascending");

function row(p: Project, st: Status | null, bad: Set<string>, fresh = false, q = "") {
  const tr = el("tr", "", "proj", { role: "row" });
  // "is-empty" cells are hidden on phones: no orphan dashes
  const td = (cls: string, ...kids: (Node | string)[]) => { const c = el("td", "", cls, { role: "cell" }); add(c, ...kids); add(tr, c); return c; };
  const empty = (cls: string) => td(`${cls} is-empty`, dash());
  const rs = rowState(p, bad);
  td("c-st", el("span", "", "dp-status", { "data-s": rs }), el("span", STATE_TEXT[rs], "sr-only"));

  const a = el("a", "", "lg-name", { href: toProjectPath(p.name) });
  add(a, marked(p.name, q)); // search matches are highlighted
  a.dataset.vp = p.name;
  const blurb = [p.stage, p.tagline ?? p.description].filter(Boolean).join(" · ");
  const tag = el("span", "", "lg-tag");
  add(tag, marked(blurb, q));
  td("c-name", a, ...(blurb ? [tag] : []));

  const lc = p.languages?.find((l) => l.lang === p.language)?.color;
  if (p.language) {
    const dot = el("i", "", "lg-dot", { "aria-hidden": "true" });
    dot.style.background = safeColor(lc);
    td("c-lang", dot, el("span", p.language, "meta"));
  } else empty("c-lang");

  const freq = p.codeFreq ?? [];
  if (freq.length) td("c-spark", spark(freq.map((w) => w.add + w.del), `Lines changed per week, last ${freq.length} weeks`));
  else empty("c-spark");

  const ci = ciOf(p);
  if (ci) td("c-ci", el("span", ci.label, `hs-chip ci ci--${ci.cls}`));
  else empty("c-ci");

  // "new": pushed or released since this device's last visit (since.ts)
  const isNew = () => { const n = el("span", "", "lg-new", { title: "Changed since your last visit" }); add(n, "new", el("span", " since your last visit", "sr-only")); return n; };
  if (p.pushedAt) td("c-push", el("span", relTime(p.pushedAt), "meta", { title: fmtDate(p.pushedAt) }), ...(fresh ? [isNew()] : []));
  else if (fresh) td("c-push", isNew());
  else empty("c-push");

  const up = uptimeCell(p, st);
  if (up) td("c-up", up);
  else if (p.url) td("c-up is-empty", el("span", NODATA, "meta"));
  else empty("c-up");
  return tr;
}

let cur: { ps: Project[]; status: Status | null } = { ps: [], status: null };
let onlyNew = false; // "Show only these" under the last-visit line; this page only, never in the URL
let selected: string | null = null;
let order: string[] | null = null; // names in the order the list shows them (board: column by column), for Previous / Next
let draw: (() => void) | null = null; // redraw the ledger shell, once built

const links = () => [...document.querySelectorAll<HTMLAnchorElement>("#ledger a.lg-name")];

/** Mark the open project's row (pane open on desktop); scroll it into view when asked. */
export function markSelected(name: string | null, scroll = false) {
  selected = name;
  for (const a of links()) {
    const on = a.dataset.vp === name;
    if (on) a.setAttribute("aria-current", "true");
    else a.removeAttribute("aria-current");
    a.closest(".proj, .vw-item")!.toggleAttribute("data-sel", on);
    if (on && scroll) a.scrollIntoView({ block: "nearest" });
  }
}
export const topicNow = () => view.topic;
/** Names in the order the list shows them now, or null before it is drawn. */
export const listOrder = () => order;
/** Header verdict pill: show only the failing projects and jump to the ledger. */
export function showFailing() {
  view.status = "failing";
  if (document.body.dataset.view) navigate("/");
  draw?.();
  document.getElementById("projects")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  document.querySelector<HTMLElement>("#ledger .lg-chip[aria-pressed='true']")?.focus({ preventScroll: true });
}
/** Show the list as a table, a gallery, a board by stage or a timeline (palette, view switch). */
export function setLayout(l: Layout) {
  if (setLayoutNow) setLayoutNow(l);
  else view.layout = l; // list not built yet (a project page opened first): it starts in this view
}
let setLayoutNow: ((l: Layout) => void) | null = null;
// The gallery's code loads the first time it is shown; if its file doesn't come, the page says so and the next try asks again.
let G: typeof import("./gallery") | undefined, askedG = false;
const needGallery = () => {
  if (G || askedG) return G;
  askedG = true;
  const shown = () => view.layout === "gallery";
  import("./gallery").then((m) => { G = m; if (shown()) draw?.(); }, () => { if (shown()) partFailed(); }).finally(() => { askedG = false; });
};
/** Fetch it while the page is quiet, so the switch is instant and works offline. */
export const warmGallery = () => void needGallery();
/** Toggle a topic filter from the detail pane; returns the active topic. */
export function toggleTopic(t: string) {
  view.topic = view.topic === t ? "" : t;
  draw?.();
  return view.topic;
}
/** Filter the list by one topic; returns the new "?..." search string. */
export function showTopic(t: string) {
  view.topic = t;
  draw?.();
  return toSearch(view);
}

function build(ps: Project[]) {
  const wrap = el("div", "", "lg");
  const bar = el("div", "", "lg-bar", { role: "group", "aria-label": "Project controls" });
  const search = el("input", "", "lg-q", { type: "search", id: "hub-q", name: "q", placeholder: "Search projects", autocomplete: "off", maxlength: "100", "aria-label": "Search projects" });
  search.value = view.q;
  const sw = el("div", "", "lg-search");
  add(sw, icon("search", 16), search);

  const chips = el("div", "", "lg-chips", { role: "group", "aria-label": "Show" });
  // Highlights: only the Lead and Strong projects (tiers.ts). A toggle on top of the status chips, beside All; kept in the URL as ?highlights=1
  const hl = el("button", "", "lg-chip lg-hl", { type: "button", "aria-pressed": "false" });
  const hlN = el("span", "", "lg-n");
  add(hl, "Highlights", " ", hlN);
  hl.addEventListener("click", () => { view.hl = !view.hl; paint(); });
  const CHIPS: [StatusFilter, string][] = [["all", "All"], ["live", "Live"], ["failing", "Failing"], ["wip", "WIP"]];
  const chipEls = new Map<StatusFilter, { b: HTMLButtonElement; n: HTMLElement }>();
  for (const [k, label] of CHIPS) {
    const b = el("button", "", "lg-chip", { type: "button", "aria-pressed": "false" });
    const n = el("span", "", "lg-n");
    add(b, label, " ", n);
    b.addEventListener("click", () => { view.status = k; paint(); });
    chipEls.set(k, { b, n });
    add(chips, b);
    if (k === "all") add(chips, hl);
  }

  const lsel = el("select", "", "lg-lang", { "aria-label": "Language", name: "lang" });
  const topicBtn = el("button", "", "lg-chip lg-topic", { type: "button" });
  const clear = el("button", "Clear filters", "lg-clear", { type: "button" });
  const count = el("p", "", "meta lg-count", { role: "status" });
  // Phones: the column headers are hidden, this select sorts instead.
  const ssel = el("select", "", "", { id: "hub-sort", name: "sort" });
  for (const [k, label] of SORTS) add(ssel, el("option", label, "", { value: k }));
  const sortBox = el("div", "", "lg-sortsel");
  add(sortBox, el("label", "Sort", "meta", { for: "hub-sort" }), ssel);
  // List (the table), Gallery (pictures), Board (by stage) or Timeline: one pressed button, kept in the URL as ?view=
  const views = el("div", "", "lg-views", { role: "group", "aria-label": "View as" });
  const viewEls = new Map<Layout, HTMLButtonElement>();
  for (const [k, label] of LAYOUTS) {
    const b = el("button", label, "lg-chip", { type: "button", "aria-pressed": "false" });
    b.addEventListener("click", () => switchTo(k));
    viewEls.set(k, b);
    add(views, b);
  }
  // Related projects together, in every view: the tracker's series (tiers.ts), kept in the URL as ?group=series
  const group = el("button", "By series", "lg-chip lg-group", { type: "button", "aria-pressed": "false" });
  group.addEventListener("click", () => { view.group = view.group ? "" : "series"; redraw(); });
  add(bar, sw, sortBox, chips, lsel, views, group, topicBtn, clear, count);

  const table = el("table", "", "lg-table", { role: "table" });
  add(table, el("caption", "Projects: status, activity, CI and uptime. Column headers sort the list.", "sr-only"));
  const thead = el("thead", "", "", { role: "rowgroup" });
  const hr = el("tr", "", "", { role: "row" });
  const ths = new Map<Sort, HTMLElement>();
  for (const c of COLS) {
    const th = el("th", "", c.cls, { role: "columnheader", scope: "col" });
    if (c.key) {
      const k = c.key;
      const b = el("button", "", "lg-sort", { type: "button" });
      add(b, el("span", c.label), icon("sort", 12));
      b.addEventListener("click", () => { view.sort = view.sort === k ? "showcase" : k; paint(); });
      add(th, b);
      ths.set(k, th);
    } else add(th, c.label);
    add(hr, th);
  }
  add(thead, hr);
  const tbody = el("tbody", "", "", { role: "rowgroup" });
  add(table, thead, tbody);
  // Since your last visit (this device only): one line + a toggle that narrows the list to those projects.
  const since = el("div", "", "lg-since");
  const sinceMsg = el("p", "", "meta");
  const sinceBtn = el("button", "Show only these", "lg-chip lg-since-btn", { type: "button", "aria-pressed": "false" });
  sinceBtn.addEventListener("click", () => { onlyNew = !onlyNew; redraw(); });
  add(since, sinceMsg, sinceBtn);
  since.hidden = true;
  // Gallery / Board / Timeline: drawn from the same filtered, sorted list as the table.
  const alt = el("div", "", "lg-alt");
  add(wrap, since, bar, table, alt);

  const open = (e: MouseEvent, name: string) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openDetail(name);
    if (byKeyboard(e)) focusPaneTitle(); // keyboard: move into the pane (Esc comes back to this row)
  };
  const onRow = (e: MouseEvent) => {
    const t = e.target as Element;
    const tr = t.closest<HTMLElement>(".proj, .vw-item");
    if (!tr?.dataset.name) return;
    if (t.closest("a, button") && !t.closest("a.lg-name")) return;
    open(e, tr.dataset.name);
  };
  tbody.addEventListener("click", onRow);
  alt.addEventListener("click", onRow);
  let enterTimer = 0;
  const switchTo = (k: Layout) => {
    if (view.layout === k) return;
    view.layout = k;
    alt.classList.add("vw-enter"); // cards and bars come in once on a switch, never on a filter or refresh
    clearTimeout(enterTimer);
    enterTimer = window.setTimeout(() => alt.classList.remove("vw-enter"), 1600);
    paint();
  };
  setLayoutNow = (k) => {
    switchTo(k);
    document.getElementById("projects")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    viewEls.get(k)?.focus({ preventScroll: true });
  };

  const active = () => Boolean(onlyNew || view.hl || view.q || view.lang || view.topic || view.status !== "all" || view.sort !== "showcase");
  const visit = thisVisit();
  const syncLangs = () => {
    const langs = [...new Set(cur.ps.map((p) => p.language).filter(Boolean) as string[])].sort();
    if (view.lang && !langs.includes(view.lang)) langs.push(view.lang);
    lsel.replaceChildren(el("option", "All languages", "", { value: "" }), ...langs.map((l) => el("option", l, "", { value: l })));
    lsel.value = view.lang;
  };
  function paint() {
    const { ps: all, status } = cur;
    const bad = openIncidentRepos(status);
    const ch: Since | null = changesSince(all, visit?.base ?? null);
    if (!ch?.names.size) onlyNew = false;
    const fresh = onlyNew && ch ? all.filter((p) => ch.names.has(p.name)) : all;
    const pool = view.hl ? fresh.filter((p) => isHighlight(p.repo || p.name)) : fresh;
    const sorted = sortFilter(pool, view.sort, view.lang, view.status, view.q, view.topic, bad);
    const bySeries = view.group === "series", groups = bySeries ? groupBySeries(sorted) : [];
    const list = bySeries ? groups.flatMap((g) => g.items) : sorted;
    since.hidden = !ch;
    if (ch) {
      sinceMsg.textContent = sinceText(ch);
      sinceBtn.hidden = !ch.names.size;
      sinceBtn.setAttribute("aria-pressed", String(onlyNew));
    }
    const focused = document.activeElement instanceof HTMLElement && document.activeElement.classList.contains("lg-name") ? document.activeElement.dataset.vp : null;
    tbody.replaceChildren();
    const isList = view.layout === "list";
    order = (view.layout === "board" && !bySeries ? groupByStage(list).flatMap((c) => c.items) : list).map((p) => p.name);
    table.hidden = !isList;
    alt.hidden = isList;
    wrap.classList.toggle("lg--alt", !isList);
    for (const [k, b] of viewEls) b.setAttribute("aria-pressed", String(view.layout === k));
    group.setAttribute("aria-pressed", String(bySeries));
    if (!isList) {
      const ctx = { status, bad, fresh: ch?.names ?? new Set<string>(), q: view.q, bySeries };
      const make = view.layout === "gallery" ? needGallery()?.gallery : view.layout === "board" ? board : timeline;
      alt.replaceChildren(list.length && make ? make(list, ctx) : el("p", make ? "no projects match" : "Loading the gallery…", "lg-none", { role: "status" }));
    } else alt.replaceChildren();
    // A column nobody has data for is dropped instead of showing a dash on every row.
    table.classList.toggle("no-spark", !all.some((p) => p.codeFreq?.length));
    table.classList.toggle("no-up", !all.some((p) => uptimeCell(p, status)));
    ssel.value = SORTS.some(([k]) => k === view.sort) ? view.sort : "showcase";
    const heads = new Map(groups.map((g) => [g.items[0], g]));
    for (const p of isList ? list : []) {
      const g = heads.get(p);
      if (g) {
        const htr = el("tr", "", "lg-gh", { role: "row" }), th = el("th", "", "", { role: "rowheader", colspan: String(COLS.length) }), h = el("div", "", "vw-colh");
        add(h, ...groupHead(g));
        add(th, h);
        add(htr, th);
        add(tbody, htr);
      }
      const tr = row(p, status, bad, !!ch?.names.has(p.name), view.q);
      tr.dataset.name = p.name;
      add(tbody, tr);
    }
    if (isList && !list.length) {
      const tr = el("tr", "", "", { role: "row" });
      const c = el("td", "no projects match", "lg-none", { colspan: String(COLS.length), role: "cell" });
      add(tr, c);
      add(tbody, tr);
    }
    if (selected) markSelected(selected);
    if (focused) links().find((a) => a.dataset.vp === focused)?.focus();
    for (const [k, th] of ths) th.setAttribute("aria-sort", view.sort === k ? sortAria(k) : "none");
    for (const [k, { b, n }] of chipEls) {
      b.setAttribute("aria-pressed", String(view.status === k));
      n.textContent = String(sortFilter(pool, "showcase", view.lang, k, view.q, view.topic, bad).length);
    }
    hl.setAttribute("aria-pressed", String(view.hl));
    hlN.textContent = String(sortFilter(fresh.filter((p) => isHighlight(p.repo || p.name)), "showcase", view.lang, view.status, view.q, view.topic, bad).length);
    topicBtn.hidden = !view.topic;
    topicBtn.textContent = `Topic: ${view.topic} ✕`;
    topicBtn.setAttribute("aria-label", `Clear topic filter ${view.topic}`);
    clear.hidden = !active();
    count.textContent = `${list.length} of ${plural(all.length, "project")}`;
    saveUrl();
  }
  const redraw = () => {
    if (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) document.startViewTransition(paint);
    else paint();
  };
  search.addEventListener("input", () => { view.q = search.value; paint(); });
  lsel.addEventListener("change", () => { view.lang = lsel.value; redraw(); });
  ssel.addEventListener("change", () => { view.sort = ssel.value as Sort; paint(); });
  topicBtn.addEventListener("click", () => { view.topic = ""; syncPressed(); redraw(); });
  clear.addEventListener("click", () => {
    Object.assign(view, { ...DEFAULT_VIEW, layout: view.layout, group: view.group }); // clearing filters keeps the chosen view and grouping
    onlyNew = false;
    search.value = "";
    lsel.value = "";
    syncPressed();
    redraw();
  });
  const syncPressed = () => document.querySelectorAll<HTMLElement>(".dt .hub-topic").forEach((b) => b.setAttribute("aria-pressed", "false"));

  syncLangs();
  paint();
  draw = () => { syncLangs(); search.value = view.q; paint(); };
  return wrap;
}

// j / k move between rows, f searches. Plain keys, skipped while typing or when any dialog is open.
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || document.body.dataset.view || document.querySelector("dialog[open]")) return;
  if (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable]")) return;
  if (e.key === "f") {
    const q = document.getElementById("hub-q");
    if (!q) return;
    e.preventDefault();
    q.focus();
    return;
  }
  if (e.key === "v") {
    e.preventDefault();
    const ks = LAYOUTS.map(([k]) => k);
    setLayout(ks[(ks.indexOf(view.layout) + 1) % ks.length]);
    return;
  }
  if (e.key !== "j" && e.key !== "k") return;
  const ls = links();
  if (!ls.length) return;
  e.preventDefault();
  const i = ls.indexOf(document.activeElement as HTMLAnchorElement);
  const from = i >= 0 ? i : ls.findIndex((a) => a.dataset.vp === selected);
  ls[from < 0 ? 0 : Math.min(ls.length - 1, Math.max(0, from + (e.key === "j" ? 1 : -1)))].focus();
});

/** main.ts passes all three fetches; no internal fetching here. The toolbar is built once, rows redraw in place. */
export function renderProjects(projects: Res<Project[]>, _commits: Res<Commit[]>, status: Res<Status>) {
  if (projects.state === "ok") {
    cur = { ps: projects.data, status: status.state === "ok" ? status.data : null };
  }
  if (projects.state === "ok" && draw && document.querySelector("#ledger > .body .lg-table")) { draw(); return; }
  if (projects.state !== "error") draw = null; // an error keeps the last good table (show() leaves it alone)
  show("ledger", projects, (ps) => build(ps));
}
