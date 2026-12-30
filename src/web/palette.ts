import "./palette.css";
import { add, el, type Project } from "./api";
import { rankBy } from "./hubutil";
import { focusPaneTitle, navigate } from "./nav";
import { setLayout } from "./projects";
import { statusSummary } from "./shell";
import { toProjectPath, WEEK_PATH, YEAR_PATH } from "./urlstate";

interface Item { label: string; group: "Project" | "Section" | "Action"; run: () => void }

const SECTIONS: [string, string][] = [
  ["bento", "Overview"], ["projects", "Projects"], ["activity", "Activity"], ["status", "Uptime"], ["posts", "Latest posts"],
];
const SHORTCUTS: [string, string][] = [
  ["/ or Ctrl+K (⌘K on a Mac)", "Open the command palette"], ["?", "Show this help"], ["Up / Down", "Move through results"],
  ["j / k", "Move between projects in the list"], ["f", "Search the project list"], ["v", "Show the projects as a list, gallery, board or timeline (in turn)"], ["Enter", "Run the selected result"],
  ["Arrow keys, Home / End", "Move through a chart's days, weeks or bars, or the overview tiles"], ["Esc", "Close the palette, project pane, project page, This week or the year"],
];

let projects: Project[] = [];
let dlg: HTMLDialogElement | null = null;
let input: HTMLInputElement, list: HTMLUListElement, help: HTMLElement, hint: HTMLElement;
let shown: Item[] = [], sel = 0;
// Visible + announced (aria-live) feedback for actions, shown briefly.
const toast = el("p", "", "pal__toast", { role: "status", "aria-live": "polite", hidden: "" });
document.body.appendChild(toast);

let toastOff: ReturnType<typeof setTimeout> | undefined; // one timer: an earlier message never takes a later one away
const say = (m: string) => {
  toast.textContent = m;
  toast.hidden = false;
  clearTimeout(toastOff);
  toastOff = setTimeout(() => { toast.hidden = true; toast.textContent = ""; }, 2500);
};
const copy = (text: string, ok: string) => navigator.clipboard?.writeText(text).then(() => say(ok), () => say("Couldn't copy")) ?? say("Couldn't copy");

/** Projects offered by the palette; called by renderProjects on each load. */
export const setPaletteProjects = (p: Project[]) => { projects = p; };

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function items(): Item[] {
  const out: Item[] = projects.map((p) => ({ label: p.name, group: "Project", run: () => { navigate(toProjectPath(p.name)); focusPaneTitle(); } }));
  for (const [id, label] of SECTIONS)
    if (document.getElementById(id) && !document.getElementById(id)!.hidden)
      out.push({ label, group: "Section", run: () => { if (document.body.dataset.view) navigate("/"); document.getElementById(id)?.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" }); } });
  out.push(
    { label: "This week: what changed", group: "Action", run: () => navigate(WEEK_PATH) },
    { label: "The year in code", group: "Action", run: () => navigate(YEAR_PATH) },
    { label: "Toggle theme", group: "Action", run: () => document.querySelector<HTMLButtonElement>("#theme")?.click() },
    { label: "Copy feed URL", group: "Action", run: () => copy(`${location.origin}/feed.xml`, "Feed URL copied") },
    { label: "Copy status summary", group: "Action", run: () => { const s = statusSummary(); if (s) copy(s, "Status summary copied"); else say("No status yet"); } },
    { label: "Show keyboard shortcuts", group: "Action", run: () => open(true) },
    ...(["list", "gallery", "board", "timeline"] as const).map((l): Item => ({ label: `Show projects as a ${l === "board" ? "board by stage" : l === "gallery" ? "gallery of pictures" : l}`, group: "Action", run: () => { if (document.body.dataset.view) navigate("/"); setLayout(l); } })),
  );
  return out;
}

function paint() {
  list.textContent = "";
  shown.forEach((it, i) => {
    const li = el("li", "", "pal__opt", { role: "option", id: `pal-o${i}`, "aria-selected": String(i === sel) });
    add(li, el("span", it.label), el("span", it.group, "pal__grp"));
    li.addEventListener("click", () => choose(i));
    add(list, li);
  });
  input.setAttribute("aria-expanded", String(shown.length > 0));
  input.setAttribute("aria-activedescendant", shown.length ? `pal-o${sel}` : "");
  hint.textContent = shown.length ? `${shown.length} result${shown.length === 1 ? "" : "s"}` : "No matches";
  list.children[sel]?.scrollIntoView({ block: "nearest" });
}
function filter() {
  sel = 0;
  shown = rankBy(items(), input.value, (i) => i.label).slice(0, 30);
  paint();
}
function choose(i: number) {
  const it = shown[i];
  if (!it) return;
  dlg!.close();
  it.run();
}

function ensure() {
  if (dlg) return;
  dlg = el("dialog", "", "pal hs-card", { "aria-label": "Command palette" });
  input = el("input", "", "pal__in", { type: "text", role: "combobox", "aria-expanded": "true", "aria-controls": "pal-list", "aria-autocomplete": "list", "aria-label": "Search projects, sections and actions", placeholder: "Type to search…", autocomplete: "off", spellcheck: "false" });
  list = el("ul", "", "pal__list", { id: "pal-list", role: "listbox", "aria-label": "Results" });
  hint = el("p", "", "pal__hint muted", { role: "status" });
  help = el("div", "", "pal__help");
  add(help, el("h2", "Keyboard shortcuts", "pal__h"));
  const dl = el("dl", "", "pal__keys");
  for (const [k, v] of SHORTCUTS) { const g = el("div"); add(g, el("dt", k), el("dd", v)); add(dl, g); }
  add(help, dl);
  const x = el("button", "Close", "hs-btn hub-btn", { type: "button" });
  x.addEventListener("click", () => dlg!.close());
  add(help, x);
  add(dlg, input, list, hint, help);
  input.addEventListener("input", filter);
  input.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return; // Enter and the arrows belong to the input method while it composes
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (shown.length) { sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length; paint(); }
    } else if (e.key === "Enter") { e.preventDefault(); choose(sel); }
  });
  // A press on the backdrop closes. The dialog's own edge and the gaps between its parts are not the backdrop, nor is a drag
  // that only ends there (selecting the typed text with the mouse).
  let outside = false;
  dlg.addEventListener("pointerdown", (e) => {
    const r = dlg!.getBoundingClientRect();
    outside = e.target === dlg && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
  });
  dlg.addEventListener("click", (e) => { if (e.target === dlg && outside) dlg!.close(); });
  document.body.appendChild(dlg);
}

function open(showHelp = false) {
  ensure();
  if (dlg!.open) dlg!.close();
  input.hidden = list.hidden = hint.hidden = showHelp;
  help.hidden = !showHelp;
  input.value = "";
  if (!showHelp) filter();
  dlg!.showModal();
  (showHelp ? help.querySelector("button")! : input).focus({ preventScroll: true }); // a long help opens at its title, not scrolled to Close
  const top = () => void (dlg!.scrollTop = 0);
  top(); // Safari scrolls to the focused button anyway, a frame later
  requestAnimationFrame(() => (top(), requestAnimationFrame(top)));
}

/** Open the palette (header hint button). */
export const openPalette = (help = false) => open(help);

// A just-closed dialog's input can keep focus for a frame; that is not typing.
const typing = (t: EventTarget | null) => t instanceof Element && !!t.closest("input, textarea, select, [contenteditable]") && !t.closest("dialog:not([open])");

/** Wire the global shortcuts: `/` or Ctrl/Cmd+K opens the palette, `?` the shortcut help. */
export function initPalette() {
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (dlg?.open) dlg.close();
      else open();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || typing(e.target)) return;
    if (e.key !== "/" && e.key !== "?") return;
    if (document.querySelector("dialog[open]")) return; // another modal owns the keyboard
    e.preventDefault();
    open(e.key === "?");
  });
}
