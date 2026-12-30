import "./style.css";
import "./shell.css";
import { getCommits, getHeatmap, getLanguages, getPosts, getProjects, getStats, getStatus, type Commit, type Heat, type Languages, type Post, type Project, type Res, type Stats, type Status } from "./api";
import "./brand/logo-resize";
import { renderActivity } from "./activity";
import { renderContrib, renderFeatured, renderLangs, renderPulse, renderTotals } from "./bento";
import { icon } from "./icons";
import { navigate } from "./nav";
import { renderPosts } from "./posts";
import { renderProjects, showFailing, warmGallery } from "./projects";
import { renderRoute, setProjects, setRetry, setStatus, setTotals } from "./projectpage";
import { renderHealth, setAttnHandler } from "./shell";
import { renderUptime } from "./status";
import { partFailed, settle, updatedAgo } from "./ui";
import { WEEK_PATH } from "./urlstate";

document.documentElement.classList.remove("no-js"); // logo-init.js does this before paint; this covers a failed load of that file

const root = document.documentElement;
const btn = document.querySelector<HTMLButtonElement>("#theme")!;

function setTheme(t: "dark" | "light", save = false) {
  root.dataset.theme = t;
  btn.replaceChildren(icon(t === "dark" ? "sun" : "moon", 20));
  btn.setAttribute("aria-label", t === "dark" ? "Light mode" : "Dark mode");
  btn.setAttribute("aria-pressed", String(t === "light"));
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute("content", t === "dark" ? "#11150e" : "#eef7f1");
  if (save) try { localStorage.setItem("theme", t); } catch {}
}
setTheme(root.dataset.theme === "light" ? "light" : "dark"); // theme-init.js already set it before paint
// Back / Forward can show this page from the browser's memory (the back/forward cache) exactly as it was left, so a theme
// or logo size chosen on another page meanwhile would not show here. Note the look when leaving; if it changed by the time
// the page comes back from memory, load it fresh.
const look = () => { try { return `${localStorage.getItem("theme")}|${localStorage.getItem("logo-form")}`; } catch { return ""; } };
let leftWith = look();
addEventListener("pagehide", () => { leftWith = look(); });
addEventListener("pageshow", (e) => { if (e.persisted && look() !== leftWith) location.reload(); });
// Real users get a short cross-fade between themes (View Transitions); tests, screenshots and reduced motion switch at once.
const fade = (go: () => void) => (root.dataset.reveal !== undefined && "startViewTransition" in document && !matchMedia("(prefers-reduced-motion: reduce)").matches ? document.startViewTransition(go) : go());
btn.addEventListener("click", () => fade(() => setTheme(root.dataset.theme === "light" ? "dark" : "light", true)));
const kbd = document.querySelector<HTMLButtonElement>("#kbd")!;
kbd.insertBefore(icon("command", 20), kbd.firstChild);
// The palette loads on idle (so the first use is instant), or on the first shortcut / click, whichever comes first.
let palProjects: Project[] = [];
let palMod: Promise<typeof import("./palette")> | undefined;
const loadPalette = () => (palMod ??= import("./palette").then((m) => {
  m.setPaletteProjects(palProjects);
  m.initPalette(); // adds its own shortcut listener...
  document.removeEventListener("keydown", early); // ...so the stub goes away
  return m;
}, (e) => { palMod = undefined; throw e; })); // the next use asks again
const typing = (t: EventTarget | null) => t instanceof Element && !!t.closest("input, textarea, select, [contenteditable]") && !t.closest("dialog:not([open])");
function early(e: KeyboardEvent) { // same triggers as palette.ts initPalette
  const k = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k";
  const s = !(e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || typing(e.target)) && (e.key === "/" || e.key === "?") && !document.querySelector("dialog[open]");
  if (!k && !s) return;
  e.preventDefault();
  loadPalette().then((m) => m.openPalette(s && e.key === "?")).catch(partFailed);
}
document.addEventListener("keydown", early);
kbd.addEventListener("click", () => loadPalette().then((m) => m.openPalette()).catch(partFailed));
const idle = (f: () => unknown) => ("requestIdleCallback" in window ? requestIdleCallback(f, { timeout: 4000 }) : setTimeout(f, 2000));

if (!navigator.webdriver) root.dataset.reveal = ""; // scroll reveal for real users only

// ---- data: each endpoint fetched once per refresh, results shared. Slow endpoints are cached between fast refreshes. ----
const offline = document.getElementById("offline")!;
const upd = document.getElementById("updated")!;
const updM = document.getElementById("updated-m")!;
let syncedAt: string | null = null;
const tickUpdated = () => { upd.textContent = updatedAgo(syncedAt); updM.textContent = upd.textContent.replace(/ ago$/, ""); };
const none = { state: "empty" } as const;
const last: { commits: Res<Commit[]>; heat: Res<Heat>; langs: Res<Languages>; posts: Res<Post[]>; stats: Res<Stats> } =
  { commits: none, heat: none, langs: none, posts: none, stats: none };
let lastFast = 0, lastSlow = 0;

const retry = () => refresh(true);
setRetry(retry);
/** A bento tile's first content fades in over its skeleton (once; background refreshes swap without a fade). */
const firstShow = (id: string) => {
  const s = document.getElementById(id);
  const b = s?.querySelector(":scope > .body:not(.skel)");
  if (!s || !b || s.dataset.shown || !id.startsWith("tile-")) return;
  s.dataset.shown = "1";
  b.classList.add("fade-in");
};
const done = <T>(id: string, p: Promise<T>, render: (r: T) => void) =>
  p.then(render).catch(() => {}).finally(() => { firstShow(id); settle(id, retry); });

// ---- bad days: a failed refresh keeps the last good answers (never a blank page) and says how old they are ----
const good: { projects?: Res<Project[]>; status?: Res<Status>; stats?: Res<Stats> } = {};
let goodAt = 0, failed = false, swSaved = false, late = false, part = false;
const LATE_MS = 6000; // first load only: after this the page says it is still waiting
const offMsg = document.createElement("span");
const tryNow = document.createElement("button");
tryNow.type = "button";
tryNow.className = "offline__btn";
tryNow.textContent = "Try now";
tryNow.addEventListener("click", () => { tryNow.disabled = true; refresh(true).finally(() => { tryNow.disabled = false; }); });
const reload = document.createElement("button");
reload.type = "button";
reload.className = "offline__btn";
reload.textContent = "Reload page";
reload.addEventListener("click", () => location.reload());
addEventListener("hub:part", () => { part = true; syncNote(); });
/** One line under the header: offline, a part of the page missing, the API failing after a good load, a slow first load, or the
 *  service worker answering from its copy. */
function syncNote() {
  const mins = Math.max(1, Math.round((Date.now() - goodAt) / 6e4));
  const text = !navigator.onLine ? (goodAt ? "Offline: showing saved data." : "You're offline.")
    : part ? "A part of this page didn't load. The hub may have just been updated."
    : failed ? `Couldn't reach the hub just now, so you're seeing what loaded ${mins} minute${mins === 1 ? "" : "s"} ago.`
    : late ? "The hub is taking longer than usual to answer. Still waiting…"
    : swSaved ? "The hub isn't answering, so this is data saved on this device." : "";
  offMsg.textContent = text;
  const btn = !navigator.onLine ? null : part ? reload : failed ? tryNow : null;
  if (!offMsg.isConnected || (offMsg.nextSibling ?? null) !== btn) offline.replaceChildren(offMsg, ...(btn ? [btn] : []));
  offline.hidden = !text;
}
const hold = <K extends keyof typeof good>(k: K, r: NonNullable<(typeof good)[K]>): NonNullable<(typeof good)[K]> => {
  if (r.state === "ok") { good[k] = r as never; goodAt = Date.now(); return r; }
  if (r.state === "error" && good[k]) { failed = true; return good[k]!; }
  return r;
};

const run = async (slow: boolean) => {
  lastFast = Date.now();
  failed = false;
  swSaved = false;
  const wait = goodAt ? 0 : window.setTimeout(() => { late = true; syncNote(); }, LATE_MS);
  const keep = <K extends keyof typeof last>(key: K, f: () => Promise<(typeof last)[K]>) =>
    slow ? f().then((r) => (last[key] = r)) : Promise.resolve(last[key]);
  // Projects, status and stats move every 15 min server-side; the rest hourly.
  const projects = getProjects().then((r) => hold("projects", r)), status = getStatus().then((r) => hold("status", r));
  const stats = getStats().then((r) => (last.stats = hold("stats", r)));
  const commits = keep("commits", getCommits);
  const heat = keep("heat", getHeatmap), langs = keep("langs", getLanguages), posts = keep("posts", getPosts);
  const jobs: Promise<unknown>[] = [
    Promise.all([projects, stats, status]).then(([p, s, st]) => renderHealth(p, s, st)).catch(() => {}),
    done("ledger", Promise.all([projects, commits, status]), ([p, c, st]) => {
      renderProjects(p, c, st);
      if (p.state === "ok") { palProjects = p.data; palMod?.then((m) => m.setPaletteProjects(p.data)); }
      setProjects(p, c.state === "ok" ? c.data : []);
    }),
    done("tile-featured", projects, renderFeatured),
    done("tile-pulse", Promise.all([projects, status]), ([p, st]) => renderPulse(p, st)),
    done("tile-totals", Promise.all([stats, projects]), ([s, p]) => renderTotals(s, p)),
    done("tile-contrib", Promise.all([heat, stats]), ([h, s]) => renderContrib(h, s)),
    Promise.all([heat, langs, stats]).then(([h, l, s]) => setTotals(h, l, s)).catch(() => {}),
    done("tile-langs", langs, renderLangs),
    done("status", status, (s) => { renderUptime(s); setStatus(s); }),
    done("activity", Promise.all([commits, projects]), ([c, p]) => renderActivity(c, p)),
    done("posts", posts, renderPosts),
    stats.then((s) => { syncedAt = s.state === "ok" ? s.data.syncedAt : null; tickUpdated(); }).catch(() => {}),
  ];
  if (slow) lastSlow = Date.now();
  await Promise.all(jobs);
  clearTimeout(wait);
  late = false;
  syncNote();
};
// One refresh at a time. A call during a run is remembered (slow wins) and re-runs afterwards, so Retry is never dropped.
let running: Promise<void> | null = null, queued: boolean | null = null;
function refresh(slow: boolean): Promise<void> {
  if (running) { queued = !!queued || slow; return running; }
  running = (async () => {
    let next: boolean | null = slow;
    while (next !== null) {
      queued = null;
      await run(next).catch(() => {});
      next = queued as boolean | null;
    }
    running = null;
  })();
  return running;
}
for (const id of ["week", "week-m"]) document.getElementById(id)!.addEventListener("click", (e) => {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  navigate(WEEK_PATH);
});
setAttnHandler(showFailing);
renderRoute(); // /p/<name> direct load: show the page shell now, content once data arrives
refresh(true).then(() => {
  document.body.dataset.loaded = "1";
  // Lazy chunks arrive once the page is quiet, one after another: motion (enhancement), then detail (so opening a row is instant and offline works).
  idle(() => import("./motion").then((m) => m.initMotion(document.querySelector("main")!)).then(() => idle(() => { import("./detail").catch(() => {}); warmGallery(); })).catch(() => {}));
});
loadPalette().catch(() => {}); // small chunk, requested alongside the data so the first shortcut press finds it ready
// One timer decides fast vs slow refresh, from timestamps.
setInterval(() => {
  tickUpdated();
  if (document.hidden) return;
  const now = Date.now(); // apart either way: a clock set back while the page is open must not stop the updates
  if (Math.abs(now - lastSlow) >= 60 * 60_000 - 5000) refresh(true);
  else if (Math.abs(now - lastFast) >= 5 * 60_000 - 5000) refresh(false);
}, 60_000);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  const now = Date.now();
  if (Math.abs(now - lastSlow) >= 10 * 60_000) refresh(true);
  else if (Math.abs(now - lastFast) >= 60_000) refresh(false);
});

// ---- offline note + service worker ----
const syncOnline = () => syncNote();
addEventListener("online", syncOnline);
addEventListener("offline", syncOnline);
syncOnline();
if ("serviceWorker" in navigator) {
  try {
    navigator.serviceWorker.addEventListener("message", (e) => { if (e.data?.stale) { swSaved = true; syncNote(); } });
    // register() is a TrustedScriptURL sink under CSP require-trusted-types-for; the one policy only mints "/sw.js".
    const tt = (window as { trustedTypes?: { createPolicy(n: string, r: { createScriptURL(u: string): string }): { createScriptURL(u: string): string } } }).trustedTypes;
    const swUrl = tt?.createPolicy("devpulse", { createScriptURL: (u) => { if (u !== "/sw.js") throw new TypeError("blocked"); return u; } }).createScriptURL("/sw.js") ?? "/sw.js";
    addEventListener("load", () => navigator.serviceWorker.register(swUrl).catch(() => {}));
  } catch {}
}
