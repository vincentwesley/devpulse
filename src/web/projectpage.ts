import { add, BUSY, el, errText, NODATA, type Commit, type Heat, type Languages, type Project, type Res, type Stats, type Status } from "./api";
import { commitsFor, neighbours, openIncidentRepos, siteFor } from "./hubutil";
import { closeDetail, focusPaneTitle, navigate, navLink, openDetail, setRouteHandler, takePaneOpener, wide } from "./nav";
import { listOrder, markSelected, showTopic, syncList, toggleTopic, topicNow } from "./projects";
import { partFailed } from "./ui";
import { isHomePath, isWeekPath, isYearPath, parseProjectPath, parseUrl, toProjectPath, WEEK_PATH, YEAR_PATH } from "./urlstate";

const TITLE = "DevPulse";
const DESC = "Live health of the projects vincentwesley ships: uptime, CI, activity.";

let ps: Project[] = [];
let commits: Commit[] = [];
let projState: "loading" | Res<unknown>["state"] = "loading";
let projBusy = false; // the last /api/projects answer was 429
let retry: (() => unknown) | null = null;
/** main.ts hands over its refresh, so "Project unavailable" can offer Retry like the hub's sections. */
export const setRetry = (f: () => unknown) => { retry = f; };
let status: Status | null = null;
let shown: string | null = null; // name rendered into #pp (full page), "" while loading; so background refreshes don't redraw under the reader
let pageKey = "";
let paneName: string | null = null; // name rendered into #detail-pane (desktop)
let paneKey = "";

// The detail view (d3 chart, README, commit list) loads on first open; routing re-runs once it is in.
// If its file doesn't come (the hub was updated while this page was open, or the network dropped), the page says so instead of
// showing the placeholder for good; the next project opened asks again.
let D: typeof import("./detail") | undefined;
let loadingD = false;
let lostAt: string | null = null; // the address whose part didn't load
const lost = () => lostAt === location.pathname;
const failedPart = () => { lostAt = location.pathname; partFailed(); renderRoute(); };
const needDetail = () => {
  if (!D && !loadingD && !lost()) { loadingD = true; import("./detail").then((m) => { D = m; lostAt = null; renderRoute(); }, () => { loadingD = false; failedPart(); }); }
  return D;
};

let W: typeof import("./week") | undefined;
let loadingW = false;
const needWeek = () => {
  if (!W && !loadingW && !lost()) { loadingW = true; import("./week").then((m) => { W = m; lostAt = null; renderRoute(); }, () => { loadingW = false; failedPart(); }); }
  return W;
};

let Y: typeof import("./year") | undefined;
let loadingY = false;
const needYear = () => {
  if (!Y && !loadingY && !lost()) { loadingY = true; import("./year").then((m) => { Y = m; lostAt = null; renderRoute(); }, () => { loadingY = false; failedPart(); }); }
  return Y;
};
/** What /year needs besides the projects; null until each has loaded. */
let totals: { heat: Res<Heat>; langs: Res<Languages>; stats: Res<Stats> } | null = null;
export function setTotals(heat: Res<Heat>, langs: Res<Languages>, stats: Res<Stats>) {
  totals = { heat, langs, stats };
  if (isYearPath(location.pathname)) renderRoute();
}

const pp = () => document.getElementById("pp")!;
const pane = () => document.getElementById("detail-pane")!;
const live = el("p", "", "sc-live", { role: "status", "aria-live": "polite" });
document.body.appendChild(live);

export function setProjects(res: Res<Project[]>, cs: Commit[]) {
  projState = res.state;
  projBusy = res.state === "error" && !!res.busy;
  if (res.state === "ok") { ps = res.data; commits = cs; }
  renderRoute();
}
export function setStatus(res: Res<Status>) {
  status = res.state === "ok" ? res.data : null;
  renderRoute();
}

/** Previous / Next project links, so a visitor can flip through the projects without going back to the list. */
function stepNav(name: string): HTMLElement | null {
  const { prev, next } = neighbours(name, listOrder(), ps);
  if (!prev && !next) return null;
  const nav = el("nav", "", "pp-step", { "aria-label": "Other projects" });
  const link = (to: string, dir: "prev" | "next") => {
    const word = dir === "prev" ? "Previous project" : "Next project";
    const a = el("a", "", `pp-step__a pp-step__a--${dir}`, { href: toProjectPath(to), rel: dir });
    const lab = el("span", "", "micro"), arrow = el("span", dir === "prev" ? "← " : " →", "", { "aria-hidden": "true" });
    if (dir === "prev") add(lab, arrow, word); else add(lab, word, arrow);
    add(a, lab, el("span", to, "pp-step__n")); // its name reads "Next project Gamma": the visible words, in order
    a.addEventListener("click", (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (wide() && paneName !== null) { openDetail(to); focusPaneTitle(); } // the pane: swap in place, focus its title
      else navigate(toProjectPath(to)); // the page: a new entry, Back returns; the page focuses its own heading
    });
    return a;
  };
  add(nav, prev ? link(prev, "prev") : el("span"), next ? link(next, "next") : el("span"));
  return nav;
}

/** What the detail shows, so a background refresh only redraws when it changed. */
const keyOf = (p: Project) => JSON.stringify([p, siteFor(p, status), openIncidentRepos(status).has(p.repo), commitsFor(p, commits).slice(0, 8).map((c) => c.sha), neighbours(p.name, listOrder(), ps)]);

const detailOpts = (lvl: 1 | 3) => ({
  lvl, commits, status, topic: topicNow,
  onTopic: lvl === 3 ? toggleTopic : (t: string) => {
    const search = showTopic(t);
    navigate(`/${search}`);
    document.getElementById("ledger")?.scrollIntoView();
    return t;
  },
  ...(lvl === 3 ? { onClose: closeDetail } : {}),
});

const back = () => navLink("← All projects", "/", "hs-btn hub-btn hub-btn--alt pp-back");
function pageEl(p: Project, d: NonNullable<typeof D>) {
  const root = el("div", "", "pp");
  // A second way back at the end, so a long page on a phone doesn't need a scroll to the top.
  const end = navLink("← Back to all projects", "/", "hs-btn hub-btn hub-btn--alt pp-back pp-back--end");
  add(root, back(), d.buildDetail(p, detailOpts(1)));
  const step = stepNav(p.name);
  if (step) add(root, step);
  add(root, end);
  return root;
}

/** Up to four real projects for the not-found page: names that share the typed text first, then the order /api/projects gives. */
function suggest(name: string): Project[] {
  const q = name.trim().toLowerCase();
  const near = q ? ps.filter((p) => p.name.toLowerCase().includes(q) || q.includes(p.name.toLowerCase())) : [];
  return [...new Set([...near, ...ps])].slice(0, 4);
}

/** A mistyped address (not a project's): the way back and a few real projects. */
function lostPage(path: string) {
  const root = el("div", "", "pp");
  let shownPath = path;
  try { shownPath = decodeURIComponent(path); } catch { /* a stray %: as it was typed */ }
  add(root, back(), el("h1", "Page not found", "dt-title", { tabindex: "-1" }), el("p", `Nothing is at “${shownPath.slice(0, 120)}”. The address may have a typo, or the page has moved.`, "hub-desc"));
  addTries(root, suggest(""));
  return root;
}

function addTries(root: HTMLElement, tries: Project[]) {
  if (!tries.length) return;
  const list = el("ul", "", "pp-try");
  for (const p of tries) {
    const li = el("li");
    add(li, navLink(p.name, toProjectPath(p.name), "hs-btn hub-btn hub-btn--alt"));
    add(list, li);
  }
  const box = el("div", "", "pp-tries");
  add(box, el("h2", "Try One of These", "micro"), list);
  add(root, box);
}

function notFound(name: string) {
  const root = el("div", "", "pp");
  const msg = projState === "ok" ? `No project named “${name}”.` : projState === "loading" ? "Loading…" : projState === "empty" ? NODATA : projBusy ? BUSY : "couldn't load";
  add(root, back(),
    el("h1", projState === "ok" ? "Project not found" : "Project unavailable", "dt-title", { tabindex: "-1" }), el("p", msg, "hub-desc"));
  if (projState === "error" && retry) {
    const b = el("button", "Retry", "hs-btn retry", { type: "button" });
    const again = retry;
    b.addEventListener("click", () => { b.disabled = true; root.setAttribute("aria-busy", "true"); void Promise.resolve(again()).finally(() => { b.disabled = false; root.removeAttribute("aria-busy"); }); });
    add(root, b);
  }
  if (projState === "ok") addTries(root, suggest(name));
  return root;
}

/** In place of a page or pane whose part didn't load. */
function brokenPart(title: string, p?: Project) {
  const root = el("div", "", "pp");
  add(root, back(), el(p && wide() ? "h2" : "h1", title, "dt-title", { tabindex: "-1" }), el("p", "This page didn't load. Reload it to try again.", "hub-desc"));
  const b = el("button", "Reload page", "hs-btn retry", { type: "button" });
  b.addEventListener("click", () => location.reload());
  add(root, b);
  return root;
}

const meta = () => document.querySelector<HTMLMetaElement>('meta[name="description"]');
function head(title: string, desc: string) {
  document.title = title;
  meta()?.setAttribute("content", desc);
}
const headFor = (p: Project) => head(`${p.name} · ${TITLE}`, p.tagline ?? p.description ?? `${p.name} on ${TITLE}`);

function closePane() {
  if (paneName === null) return;
  paneName = null;
  paneKey = "";
  pane().hidden = true;
  pane().removeAttribute("aria-busy");
  pane().replaceChildren();
  markSelected(null);
}
function resetPage() {
  document.body.removeAttribute("data-view");
  pp().hidden = true;
  if (shown !== null) { shown = null; pageKey = ""; pp().replaceChildren(); }
}

/** Desktop: fill the sticky pane. */
function paintPane(name: string, p: Project | undefined) {
  const box = pane();
  if (!p && projState !== "loading") return closePane(); // loaded and gone (the caller shows the not-found page)
  // Still loading: open the pane with a placeholder now, so a direct /p/<name> load lays the list out beside it from
  // the first frame instead of shifting it when the data lands.
  if (p && !needDetail() && lost()) {
    if (paneName === name && paneKey === "lost") return;
    paneName = name;
    paneKey = "lost";
    box.removeAttribute("aria-busy");
    box.replaceChildren(brokenPart(name, p));
    box.hidden = false;
    return;
  }
  if (!p || !needDetail()) {
    if (paneName === name) return;
    paneName = name;
    paneKey = "";
    const k = el("div", "", "skel body", { "aria-hidden": "true" });
    add(k, el("i"), el("i"), el("i"));
    box.replaceChildren(k);
    box.setAttribute("aria-busy", "true");
    box.hidden = false;
    return;
  }
  const key = keyOf(p);
  if (paneName === name && (key === paneKey || box.contains(document.activeElement))) return;
  const fresh = paneName !== name || paneKey === "";
  paneName = name;
  paneKey = key;
  box.removeAttribute("aria-busy");
  box.replaceChildren(D!.buildDetail(p, detailOpts(3)));
  const step = stepNav(p.name);
  if (step) add(box.firstElementChild ?? box, step);
  box.hidden = false;
  if (!fresh) return;
  box.scrollTop = 0;
  markSelected(name, true);
  headFor(p);
  live.textContent = `${p.name} details`;
}

/** Phones / tablets, and unknown names: the full page. */
function paintPage(name: string, p: Project | undefined) {
  const root = pp();
  document.body.dataset.view = "project";
  root.hidden = false;
  // Already showing this project: redraw only when it changed, never under the reader. (pageKey "" means the page
  // showed "unavailable" or "not found"; a project that has loaded since takes the full path below.)
  if (shown === name && p && pageKey !== "" && pageKey !== "lost") {
    const key = keyOf(p);
    if (key === pageKey || root.contains(document.activeElement)) return;
    pageKey = key;
    root.replaceChildren(pageEl(p, D!));
    return;
  }
  if (p && projState !== "loading" && !needDetail() && lost()) return paintBroken(name);
  if (projState === "loading" || (p && !needDetail())) {
    root.setAttribute("aria-busy", "true");
    if (shown === null) { const k = el("div", "", "skel body", { "aria-hidden": "true" }); add(k, el("i"), el("i"), el("i")); root.replaceChildren(back(), k); }
    shown = "";
    return;
  }
  root.removeAttribute("aria-busy");
  shown = name;
  pageKey = p ? keyOf(p) : "";
  root.replaceChildren(p ? pageEl(p, D!) : notFound(name));
  if (p) headFor(p);
  else head(`Not found · ${TITLE}`, DESC);
  live.textContent = p ? `${p.name} project page` : "Project not found";
  scrollTo(0, 0);
  root.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
}

function paintBroken(title: string) {
  const root = pp();
  if (shown === title && pageKey === "lost") return;
  shown = title;
  pageKey = "lost";
  root.removeAttribute("aria-busy");
  root.replaceChildren(brokenPart(title));
  root.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
}

/** /week and /year: the same full page on every width. `shown` holds the path, which no project name can be. `build` is null while
 *  something it needs is still loading; its key says when the content changed. */
function paintOwn(path: string, title: string, desc: string, build: (() => [string, HTMLElement]) | null) {
  const root = pp();
  document.body.dataset.view = "project";
  root.hidden = false;
  if (projState !== "loading" && !build && lost()) return paintBroken(title);
  if (!build) {
    root.setAttribute("aria-busy", "true");
    if (shown !== "") { const k = el("div", "", "skel body", { "aria-hidden": "true" }); add(k, el("i"), el("i"), el("i")); root.replaceChildren(back(), k); }
    shown = "";
    return;
  }
  const fresh = shown !== path;
  if (!fresh && root.contains(document.activeElement) && !document.activeElement!.matches("h1")) return;
  const [key, content] = build();
  if (!fresh && key === pageKey) return;
  const hadFocus = root.contains(document.activeElement);
  root.removeAttribute("aria-busy");
  shown = path;
  pageKey = key;
  const page = el("div", "", "pp");
  add(page, back(), content, navLink("← Back to all projects", "/", "hs-btn hub-btn hub-btn--alt pp-back pp-back--end"));
  root.replaceChildren(page);
  if (fresh || hadFocus) root.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  if (!fresh) return;
  head(`${title} · ${TITLE}`, desc);
  live.textContent = title;
  scrollTo(0, 0);
}
function paintWeek() {
  const ready = projState !== "loading" && needWeek();
  paintOwn(WEEK_PATH, "This week", "What changed across the projects in the last seven days.", ready ? () => {
    const w = W!.weekOf(ps, commits, status, Date.now());
    return [JSON.stringify([projState, w.from.slice(0, 10), w.rows, w.quiet]), W!.weekEl(w, projState, projBusy)];
  } : null);
}
function paintYear() {
  const ready = projState !== "loading" && totals && needYear();
  paintOwn(YEAR_PATH, "The year in code", "One year of work: busiest weeks, projects started, languages, and a picture to share.", ready ? () => {
    const { heat, langs, stats } = totals!, bad = heat.state === "error" ? heat : null;
    const y = Y!.yearOf(Y!.yearFor(Date.now()), heat.state === "ok" ? heat.data.days : [], ps, stats.state === "ok" ? stats.data : null, Date.now());
    const l = langs.state === "ok" ? langs.data : null;
    return [JSON.stringify([bad, y.total, y.last, y.months, y.hidden, y.live, y.started.map((p) => [p.name, p.cover]), l]), Y!.yearEl(y, l, bad && errText(bad))];
  } : null);
}

/** An address the hub doesn't have. The projects to try come in once they have loaded. */
function paintLost() {
  const root = pp(), path = location.pathname;
  document.body.dataset.view = "project";
  root.hidden = false;
  const key = String(Math.min(ps.length, 4));
  if (shown === path && key === pageKey) return;
  const fresh = shown !== path, hadFocus = root.contains(document.activeElement);
  shown = path;
  pageKey = key;
  root.removeAttribute("aria-busy");
  root.replaceChildren(lostPage(path));
  if (fresh || hadFocus) root.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  if (!fresh) return;
  head(`Not found · ${TITLE}`, DESC);
  live.textContent = "Page not found";
  scrollTo(0, 0);
}

/** List (with the pane when /p/<name> on desktop) or the project page, from the current path. */
export function renderRoute(fromHistory = false) {
  const legacy = parseUrl("", location.hash).p; // old #p/<name> links
  if (legacy && parseProjectPath(location.pathname) === null) history.replaceState(history.state, "", toProjectPath(legacy));
  syncList(fromHistory);
  if (isWeekPath(location.pathname)) { closePane(); return paintWeek(); }
  if (isYearPath(location.pathname)) { closePane(); return paintYear(); }
  const name = parseProjectPath(location.pathname);
  const p = name === null ? undefined : ps.find((x) => x.name === name);
  if (name !== null && wide() && (projState === "loading" || p)) {
    resetPage();
    paintPane(name, p);
    return;
  }
  closePane();
  if (name === null && !isHomePath(location.pathname)) return paintLost();
  if (name === null) {
    document.body.removeAttribute("data-view");
    pp().hidden = true;
    head(TITLE, DESC);
    if (shown !== null) {
      const was = shown;
      shown = null;
      pageKey = "";
      pp().replaceChildren();
      live.textContent = "All projects";
      const opener = [...document.querySelectorAll<HTMLElement>("a[data-vp]")].find((a) => a.dataset.vp === was && a.getClientRects().length);
      (opener ?? document.querySelector<HTMLElement>("main"))?.focus();
    }
    return;
  }
  paintPage(name, p);
}

addEventListener("popstate", () => renderRoute(true));
addEventListener("hashchange", () => renderRoute());
matchMedia("(min-width: 1024px)").addEventListener("change", () => renderRoute());
setRouteHandler(renderRoute);

// Esc closes the pane and puts focus back where it was opened from (its row by default). On phones and tablets the
// project is a full page; Esc goes back to all projects there too, like the pane, and focus returns to the opener.
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open]")) return;
  if (document.activeElement?.matches("input, select, textarea")) return;
  if (paneName === null) {
    if (document.body.dataset.view === "project") closeDetail();
    return;
  }
  const name = paneName;
  (takePaneOpener(name) ?? [...document.querySelectorAll<HTMLElement>("a.lg-name")].find((a) => a.dataset.vp === name))?.focus();
  closeDetail();
});
