import "./gallery.css";
import { add, el, link, marked, type Project } from "./api";
import { cover } from "./showcase";
import { groupBySeries, groupHead, nameLink, newMark, statusDot, type ViewCtx } from "./views";

// Gallery: the project list as pictures, for visitors who would rather look than read a table. One large card per project with its
// cover, one line about it, and its Live and Repo links. Loaded when it is first opened, like the detail view.

function card(p: Project, ctx: ViewCtx, i: number): HTMLElement {
  const li = el("li", "", "vw-item vw-card gl-card");
  li.dataset.name = p.name;
  li.style.setProperty("--i", String(Math.min(i, 20)));
  const body = el("div", "", "gl-body"), top = el("div", "", "vw-top");
  add(top, statusDot(p, ctx.bad), nameLink(p, ctx.q));
  if (ctx.fresh.has(p.name)) add(top, newMark());
  add(body, top);
  const blurb = p.tagline ?? p.description;
  if (blurb) { const b = el("p", "", "vw-blurb gl-blurb"); add(b, marked(blurb, ctx.q ?? "")); add(body, b); }
  const foot = el("div", "", "gl-foot");
  if (p.stage) add(foot, el("span", p.stage, "meta gl-stage"));
  const acts = el("div", "", "gl-acts");
  // The words on the button stay short; the project's name makes each one say where it goes.
  const go = (text: string, href: string, cls = "") => { const a = link(text, href, `hs-btn gl-btn ${cls}`.trim()); if (a.tagName === "A") a.setAttribute("aria-label", `${text}: ${p.name}`); add(acts, a); };
  if (p.url) go("Live", p.url);
  go("Repo", `https://github.com/${p.repo}`, "gl-btn--alt");
  add(foot, acts);
  add(body, foot);
  add(li, cover(p, "md"), body);
  return li;
}

export function gallery(list: Project[], ctx: ViewCtx): HTMLElement {
  const root = el("div", "", "gl");
  let i = 0;
  for (const g of ctx.bySeries ? groupBySeries(list) : [{ label: "", key: "", items: list }]) {
    const ul = el("ul", "", "gl-grid");
    for (const p of g.items) add(ul, card(p, ctx, i++));
    if (!ctx.bySeries) { add(root, ul); continue; }
    const sec = el("section", "", "gl-sec", { "aria-labelledby": `gl-h-${g.key}` }), h = el("h3", "", "vw-colh", { id: `gl-h-${g.key}` });
    add(h, ...groupHead(g));
    add(sec, h, ul);
    add(root, sec);
  }
  return root;
}
