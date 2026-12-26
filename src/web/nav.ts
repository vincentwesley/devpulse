import { el } from "./api";
import { isWeekPath, parseProjectPath, toProjectPath } from "./urlstate";

let handler: () => void = () => {};
/** The router registers itself here so links and the palette can navigate without importing it. */
export const setRouteHandler = (f: () => void) => { handler = f; };

/** Client-side navigation: push one history entry (unless already there) and re-route. */
export function navigate(path: string) {
  if (location.pathname + location.search + location.hash !== path) history.pushState({ route: 1 }, "", path);
  handler();
}

// Firefox gives a link clicked with Enter detail 1 (Chromium and Safari give 0), so a recent Enter or Space keydown also counts.
let keyAt = -Infinity;
globalThis.addEventListener?.("keydown", (e) => { if (e.key === "Enter" || e.key === " ") keyAt = e.timeStamp; }, true);
/** Was this click made with the keyboard (Enter or Space on a link or button)? */
export const byKeyboard = (e: MouseEvent) => e.detail === 0 || e.timeStamp - keyAt < 300;

/** Real <a href> (opens in a new tab / copies fine); a plain left click navigates in place. */
export function navLink(text: string, path: string, cls = "", label = "") {
  const a = el("a", text, cls, { href: path });
  if (label) a.setAttribute("aria-label", label);
  a.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(path);
    if (byKeyboard(e) && parseProjectPath(path) !== null) focusPaneTitle(a); // keyboard on desktop: into the pane
  });
  return a;
}

/** Desktop layout: the ledger has a sticky detail pane beside it. Below this a project opens as a full page. */
export const wide = () => matchMedia("(min-width: 1024px)").matches;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Open a project: desktop shows it in the sticky pane (URL /p/<name>, one history entry; switching rows replaces it),
 * phones and tablets go to the full page with a view transition when the browser has one.
 */
export function openDetail(name: string) {
  if (parseProjectPath(location.pathname) === name) return;
  const path = toProjectPath(name);
  if (wide() && parseProjectPath(location.pathname) !== null) {
    history.replaceState({ route: 1 }, "", path);
    dispatchEvent(new PopStateEvent("popstate"));
    return;
  }
  const go = () => navigate(path);
  if (!wide() && document.startViewTransition && !reduced()) document.startViewTransition(go);
  else go();
}

/** Close the pane (Back if we pushed its entry, else swap the URL to the list). */
export function closeDetail() {
  if (parseProjectPath(location.pathname) === null && !isWeekPath(location.pathname)) return;
  if (history.state?.route) history.back();
  else {
    history.replaceState(null, "", `/${location.search}`);
    dispatchEvent(new PopStateEvent("popstate"));
  }
}

let paneOpener: { el: HTMLElement | null; name: string | null } = { el: null, name: null };

/**
 * Desktop, after a keyboard open: move focus into the pane's title once it exists (the detail chunk loads on demand the
 * first time), and remember `from` so Esc can put focus back where the person was. Phones get the full page, which
 * focuses its own heading.
 */
export function focusPaneTitle(from: HTMLElement | null = null) {
  if (!wide()) return;
  paneOpener = { el: from, name: parseProjectPath(location.pathname) };
  const pane = document.getElementById("detail-pane");
  if (!pane) return;
  const f = () => pane.querySelector<HTMLElement>(".dt-title")?.focus();
  if (pane.querySelector(".dt-title")) return f();
  const mo = new MutationObserver(() => { if (pane.querySelector(".dt-title")) { mo.disconnect(); f(); } });
  mo.observe(pane, { childList: true, subtree: true });
  setTimeout(() => mo.disconnect(), 3000);
}

/** Where Esc should send focus when the pane for `name` closes: the control that opened it, if it is still on screen. */
export function takePaneOpener(name: string) {
  const { el: o, name: n } = paneOpener;
  paneOpener = { el: null, name: null };
  return o && n === name && o.isConnected && o.getClientRects().length ? o : null;
}
