import "./year.css";
import { add, el, NODATA, type Heat, type Languages, type Project, type Stats } from "./api";
import { plural } from "./hubutil";
import { langsTile } from "./languages";
import { navLink } from "./nav";
import { cover } from "./showcase";
import { toProjectPath } from "./urlstate";

// /year: one calendar year of work, from the same answers the hub already loads, with a picture to share.
// Private repos are inside the contribution totals only; every name on the page comes from the public project list.

export interface Block { from: string; to: string; count: number }
export interface Year {
  year: number; total: number; active: number; streak: number; best: { date: string; count: number } | null;
  first: string | null; last: string | null; since: string | null; // since: the day the kept history starts, when that is after 1 January
  months: { count: number; ahead: boolean }[]; weeks: Block[]; started: Project[]; live: number; released: number; hidden: number;
}

const DAY = 864e5;
const utc = (d: string) => Date.parse(`${d}T00:00:00Z`), iso = (t: number) => new Date(t).toISOString().slice(0, 10);
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Which year to show: the running one, and through January still the year that just ended. */
export const yearFor = (now: number): number => { const d = new Date(now); return d.getUTCFullYear() - (d.getUTCMonth() === 0 ? 1 : 0); };

/** The year's numbers. `days` is the hub's daily contribution count (about the last 365 days). */
export function yearOf(year: number, days: Heat["days"], ps: Project[], stats: Stats | null, now: number): Year {
  const mine = days.filter((d) => d.date.startsWith(`${year}-`) && utc(d.date) <= now).sort((a, b) => a.date.localeCompare(b.date));
  const busy = mine.filter((d) => d.count > 0);
  let run = 0, streak = 0, prev = NaN;
  for (const d of busy) { run = utc(d.date) - prev === DAY ? run + 1 : 1; prev = utc(d.date); streak = Math.max(streak, run); }
  const months = MONTHS.map((_, m) => ({ count: 0, ahead: Date.UTC(year, m, 1) > now }));
  const weeks = new Map<number, Block>();
  for (const d of mine) {
    const t = utc(d.date), monday = t - ((new Date(t).getUTCDay() + 6) % 7) * DAY; // weeks run Monday to Sunday, cut at the year's ends
    months[new Date(t).getUTCMonth()].count += d.count;
    const w = weeks.get(monday) ?? { from: d.date, to: d.date, count: 0 };
    w.to = d.date; w.count += d.count;
    weeks.set(monday, w);
  }
  const started = ps.filter((p) => p.createdAt?.startsWith(`${year}-`)).sort((a, b) => a.createdAt!.localeCompare(b.createdAt!) || a.name.localeCompare(b.name));
  return {
    year, months, streak, active: busy.length, total: busy.reduce((n, d) => n + d.count, 0),
    best: busy.reduce<Year["best"]>((b, d) => (!b || d.count > b.count ? d : b), null),
    first: busy[0]?.date ?? null, last: busy[busy.length - 1]?.date ?? null, since: mine.length && mine[0].date > `${year}-01-01` ? mine[0].date : null,
    weeks: [...weeks.values()].filter((w) => w.count).sort((a, b) => b.count - a.count || a.from.localeCompare(b.from)).slice(0, 3),
    started, live: ps.filter((p) => p.url).length, released: ps.filter((p) => p.release?.at?.startsWith(`${year}-`)).length,
    hidden: Math.max(0, (stats?.totals.repos ?? 0) - ps.length),
  };
}

/** The months worth drawing: from the one before the first with work (a year that began in September isn't mostly blank). */
export const drawn = (y: Year): { i: number; count: number; ahead: boolean }[] => { const at = y.months.findIndex((m) => m.count); return y.months.map((m, i) => ({ i, ...m })).slice(Math.max(0, Math.min(at - 1, 8))); };

const n = (v: number) => v.toLocaleString("en");
const day = (d: string, long = false) => new Date(utc(d)).toLocaleDateString("en-GB", { ...(long ? { weekday: "long" } : {}), day: "numeric", month: long ? "long" : "short", timeZone: "UTC" });
export const span = (w: Block) => (w.from === w.to ? day(w.from) : w.from.slice(0, 7) === w.to.slice(0, 7) ? `${Number(w.from.slice(8))} to ${day(w.to)}` : `${day(w.from)} to ${day(w.to)}`);
/** The four numbers on the page and on the picture, a zero left out. */
export const facts = (y: Year): [string, string][] => ([[y.total, "contributions"], [y.active, y.active === 1 ? "active day" : "active days"], [y.streak > 1 ? y.streak : 0, "days in a row"], [y.started.length, y.started.length === 1 ? "project started" : "projects started"]] as [number, string][]).filter(([v]) => v > 0).map(([v, k]) => [n(v), k]);

function monthBars(y: Year): HTMLElement {
  const max = Math.max(1, ...y.months.map((m) => m.count)), ul = el("ol", "", "yr-months", { "aria-label": "Contributions by month" });
  const ms = drawn(y);
  ul.style.setProperty("--n", String(ms.length));
  ms.forEach((m) => {
    const li = el("li", "", m.ahead ? "is-ahead" : ""), bar = el("i", "", "", { "aria-hidden": "true" });
    bar.style.height = `${m.count ? Math.max(3, Math.round((m.count / max) * 100)) : 0}%`;
    bar.style.setProperty("--w", bar.style.height); // lying down on a phone (year.css)
    const col = el("span", "", "yr-col", { "aria-hidden": "true" });
    add(col, bar);
    add(li, el("span", m.ahead ? "" : n(m.count), "yr-n"), col, el("span", MONTHS[m.i], "yr-m"));
    add(ul, li);
  });
  return ul;
}

/** 1200 x 630, the size link previews use. Drawn from the page's own numbers; always the dark look. */
export function drawPicture(c: HTMLCanvasElement, y: Year, site: string): void {
  c.width = 1200; c.height = 630;
  const g = c.getContext("2d");
  if (!g) return;
  const [bg, fg, muted, mint, peach] = ["#11150e", "#eef3ea", "#a9b5a4", "#4fe0a0", "#e9a07f"];
  g.fillStyle = bg; g.fillRect(0, 0, 1200, 630);
  const max = Math.max(1, ...y.months.map((m) => m.count)), ms = drawn(y), w = 1200 / ms.length;
  ms.forEach((m, i) => {
    const h = m.count ? Math.max(6, (m.count / max) * 210) : 0;
    g.globalAlpha = m.count === max ? 1 : 0.45; g.fillStyle = m.count === max ? peach : mint;
    g.fillRect(i * w + 6, 580 - h, w - 12, h);
    g.globalAlpha = 1; g.fillStyle = muted; g.font = '400 20px "Departure Mono", monospace'; g.textAlign = "center";
    g.fillText(MONTHS[m.i], i * w + w / 2, 612);
  });
  g.textAlign = "left"; g.fillStyle = mint; g.font = '700 84px "Space Grotesk", system-ui, sans-serif'; g.fillText(String(y.year), 56, 128);
  const at = 56 + g.measureText(`${y.year} `).width;
  g.fillStyle = fg; g.fillText("in code", at, 128);
  const f = facts(y), cw = 1088 / Math.max(1, f.length);
  f.forEach(([v, k], i) => {
    g.fillStyle = fg; g.font = '700 64px "Space Grotesk", system-ui, sans-serif'; g.fillText(v, 56 + i * cw, 236);
    g.fillStyle = muted; g.font = '400 24px "Inter", system-ui, sans-serif'; g.fillText(k, 56 + i * cw, 272);
  });
  g.textAlign = "right"; g.fillStyle = muted; g.font = '400 22px "Inter", system-ui, sans-serif';
  g.fillText("Vin's Atelier", 1144, 92); g.fillText(site, 1144, 122);
}

function share(y: Year): HTMLElement {
  const box = el("section", "", "yr-share", { "aria-labelledby": "yr-h-share" }), url = `${location.origin}/year`;
  const c = el("canvas", "", "yr-pic", { role: "img", "aria-label": `${y.year} in code: ${facts(y).map(([v, k]) => `${v} ${k}`).join(", ")}`, width: "1200", height: "630" });
  const paint = () => drawPicture(c, y, location.host);
  paint();
  void document.fonts?.load('700 84px "Space Grotesk"').then(() => document.fonts.load('400 20px "Departure Mono"')).then(paint).catch(() => {});
  const acts = el("div", "", "yr-acts"), said = el("p", "", "meta yr-said", { role: "status" });
  const btn = (text: string, run: () => unknown, cls = "") => { const b = el("button", text, `hs-btn hub-btn ${cls}`.trim(), { type: "button" }); b.addEventListener("click", () => void run()); add(acts, b); };
  const name = `${y.year}-in-code.png`, blob = () => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("no picture"))), "image/png"));
  const save = async () => {
    const a = el("a", "", "", { href: URL.createObjectURL(await blob()), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    said.textContent = "Picture saved.";
  };
  const copy = async () => { try { await navigator.clipboard.writeText(url); said.textContent = "Link copied."; } catch { said.textContent = url; } };
  btn("Save picture", () => save().catch(() => { said.textContent = "The picture couldn't be made here."; }));
  if (typeof navigator.canShare === "function" && navigator.canShare({ files: [new File([""], name, { type: "image/png" })] }))
    btn("Share", async () => {
      try { await navigator.share({ files: [new File([await blob()], name, { type: "image/png" })], title: `${y.year} in code`, url }); }
      catch (e) { if ((e as Error).name !== "AbortError") await copy(); }
    }, "hub-btn--alt");
  btn("Copy link", copy, "hub-btn--alt");
  add(box, el("h2", "Share it", "", { id: "yr-h-share" }), c, acts, said);
  return box;
}

const sec = (id: string, title: string, ...kids: (Node | string)[]) => { const s = el("section", "", "yr-sec", { "aria-labelledby": `yr-h-${id}` }); add(s, el("h2", title, "", { id: `yr-h-${id}` }), ...kids); return s; };

/** The page's content (the router adds the way back). */
export function yearEl(y: Year, langs: Languages | null, failed: string | null = null): HTMLElement {
  const root = el("div", "", "yr");
  add(root, el("h1", `${y.year} in code`, "dt-title", { tabindex: "-1" }));
  if (!y.total) { add(root, el("p", failed ?? NODATA, "hub-desc")); return root; }
  add(root, el("p", `First contribution on ${day(y.first!, true)}, latest on ${day(y.last!, true)}.${y.since ? ` The hub's daily count starts on ${day(y.since)}.` : ""}`, "meta yr-range"));
  const dl = el("dl", "", "yr-facts");
  for (const [v, k] of facts(y)) { const d = el("div"); add(d, el("dt", k), el("dd", v)); add(dl, d); }
  add(root, dl, sec("months", "Month by month", monthBars(y)));
  const ol = el("ol", "", "yr-weeks");
  for (const w of y.weeks) { const li = el("li"); add(li, el("strong", span(w)), el("span", plural(w.count, "contribution"))); add(ol, li); }
  const best = el("p", `The busiest single day was ${day(y.best!.date, true)}, with ${plural(y.best!.count, "contribution")}.`, "hub-desc");
  const two = el("div", "", "yr-two");
  add(two, sec("weeks", "Busiest weeks", ol, best));
  if (langs) add(two, sec("langs", "Written in", langsTile(langs)));
  add(root, two);
  if (y.started.length) {
    const ul = el("ul", "", "yr-grid");
    for (const p of y.started) {
      const li = el("li", "", "yr-p");
      add(li, cover(p, "md"), navLink(p.name, toProjectPath(p.name), "yr-name"), el("span", MONTHS[Number(p.createdAt!.slice(5, 7)) - 1], "meta"));
      add(ul, li);
    }
    const also = [`${plural(y.live, "project")} ${y.live === 1 ? "has" : "have"} a live site today`, y.released ? `${plural(y.released, "project")} published a release` : "", y.hidden ? `${plural(y.hidden, "private project")} ${y.hidden === 1 ? "is" : "are"} counted in the totals only` : ""].filter(Boolean);
    add(root, sec("started", `Started in ${y.year}`, ul, el("p", `${also.join(", ")}.`, "meta")));
  }
  add(root, share(y));
  return root;
}
