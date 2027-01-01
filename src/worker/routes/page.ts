import type { Env } from "../env";
import { canonicalName } from "../lib/alias";
import { readmeLead } from "../lib/github-parse";
import { json, redirect } from "../lib/http";
import { NAME } from "./badge";
import { tierRank } from "../../web/tiers";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

export interface Meta { title: string; description: string; url: string; image: string; ownImage?: boolean }

/**
 * Rewrite the built index.html head for one project. Plain string replacement (HTMLRewriter does not exist in the node test runtime):
 * each head tag is regenerated whole, every value attribute/text-escaped, so DB text can never break out of its tag.
 * Tags missing from the HTML are skipped.
 */
export function injectMeta(html: string, m: Meta): string {
  const [t, d, u, i] = [esc(m.title), esc(m.description), esc(m.url), esc(m.image)];
  const set = (re: RegExp, tag: string) => (html = html.replace(re, () => tag)); // fn replacer: no `$&` expansion
  set(/<title>[\s\S]*?<\/title>/, `<title>${t}</title>`);
  set(/<meta name="description"[^>]*>/, `<meta name="description" content="${d}">`);
  set(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${u}">`);
  for (const [k, v] of [["og:title", t], ["og:description", d], ["og:url", u], ["og:image", i]]) set(new RegExp(`<meta property="${k}"[^>]*>`), `<meta property="${k}" content="${v}">`);
  for (const [k, v] of [["twitter:title", t], ["twitter:description", d], ["twitter:image", i]]) set(new RegExp(`<meta name="${k}"[^>]*>`), `<meta name="${k}" content="${v}">`);
  // index.html gives the hub card's size (1200x630). A project's own cover has another one, and a wrong size crops the preview.
  if (m.ownImage) html = html.replace(/[ \t]*<meta property="og:image:(?:width|height)"[^>]*>\n?/g, "");
  return html;
}

// ---- With JavaScript off: the project list (or one project) written into the shell's <noscript> (index.html `<!--nojs-projects-->`) ----
export interface NoJsRow { repo?: string | null; name: string; tagline: string | null; description: string | null; stage: string | null; url: string | null; pushed_at: string | null }
const httpsOnly = (u: string | null) => (u && /^https:\/\/[^\s"<>]+$/.test(u) ? u : null);
function noJsItem(r: NoJsRow, own: boolean): string {
  const blurb = r.tagline || r.description;
  const links = [...(r.repo ? [`<a href="https://github.com/${esc(r.repo)}">Code on GitHub</a>`] : []), ...(httpsOnly(r.url) ? [`<a href="${esc(r.url!)}">Live site</a>`] : [])];
  const title = own ? `<strong>${esc(r.name)}</strong>` : `<a href="/p/${encodeURIComponent(r.name)}">${esc(r.name)}</a>`;
  return `<li>${title}${r.stage ? `<span class="nojs-stage">${esc(r.stage)}</span>` : ""}${blurb ? `<p>${esc(clip(blurb, 200))}</p>` : ""}${links.length ? `<p>${links.join(" · ")}</p>` : ""}</li>`;
}
/** The rows in the hub's default order (showcase tier, then last push), as a plain list. */
export function noJsList(rows: NoJsRow[], own = false): string {
  const sorted = [...rows].sort((a, b) => { const [x, y] = [tierRank(a.name), tierRank(b.name)]; return x[0] - y[0] || x[1] - y[1] || (b.pushed_at ?? "").localeCompare(a.pushed_at ?? ""); });
  return sorted.length ? `<ul class="nojs-list">${sorted.map((r) => noJsItem(r, own)).join("")}</ul>` : "";
}
/** Puts `inner` where index.html marks the no-JavaScript list. A shell without the marker comes back unchanged. */
export const injectNoJs = (html: string, inner: () => string): string => (html.includes("<!--nojs-projects-->") ? html.replace("<!--nojs-projects-->", inner) : html);
// Browsers ask again each time (a page kept for minutes would name scripts a new deploy has replaced); only Cloudflare's edge keeps it.
const HTML_CACHE = "public, max-age=0, s-maxage=300";

/** The built page as it is, without a database read: for a bad day (database down, too many requests). The page itself then says
 *  in plain words what it couldn't load, where a visitor would otherwise read `{"error":"internal error"}`. Never kept. */
export async function plainPage(req: Request, env: Env, status: number, extra: Record<string, string> = {}): Promise<Response | null> {
  try {
    const page = await env.ASSETS.fetch(new Request(new URL("/", new URL(req.url).origin)));
    if (!page.ok) return null;
    const headers = new Headers(page.headers);
    headers.delete("Content-Length"); headers.delete("ETag");
    headers.set("Cache-Control", "no-store");
    for (const [k, v] of Object.entries(extra)) headers.set(k, v);
    return new Response(req.method === "HEAD" ? null : page.body, { status, headers });
  } catch {
    return null;
  }
}
/** Pages with their own address besides the hub and the projects: title and link-preview words. */
const OWN: Record<string, [string, string]> = {
  "/week": ["This week", "What changed across the projects in the last seven days."],
  "/year": ["The year in code", "One year of work: busiest weeks, projects started, languages, and a picture to share."],
};
/** Addresses a person opens in a browser: their answer is a page, also when something fails. */
export const isPage = (pathname: string) => pathname === "/" || pathname in OWN || pathname.startsWith("/p/");
const NOJS_SQL = "SELECT repo, name, tagline, description, stage, url, pushed_at FROM projects";

/** GET / -> the SPA shell with the project list in its <noscript>, for visitors with JavaScript off (one D1 read, cached 5 min). */
async function home(req: Request, env: Env): Promise<Response> {
  const shell = await env.ASSETS.fetch(new Request(new URL("/", new URL(req.url).origin)));
  if (!shell.ok) return shell;
  const { results } = await env.DB.prepare(NOJS_SQL).all<NoJsRow>();
  const headers = new Headers(shell.headers);
  headers.delete("Content-Length"); headers.delete("ETag");
  headers.set("Cache-Control", HTML_CACHE);
  return new Response(req.method === "HEAD" ? null : injectNoJs(await shell.text(), () => noJsList(results)), { status: 200, headers });
}

/** GET /week and /year -> the SPA shell with that page's own title and link preview (no D1 read). */
async function own(req: Request, env: Env, pathname: string): Promise<Response> {
  const origin = new URL(req.url).origin;
  const shell = await env.ASSETS.fetch(new Request(new URL("/", origin)));
  if (!shell.ok) return json({ error: "not found" }, 404);
  const headers = new Headers(shell.headers);
  headers.delete("Content-Length"); headers.delete("ETag");
  headers.set("Cache-Control", HTML_CACHE);
  const [title, description] = OWN[pathname];
  const html = injectMeta(await shell.text(), { title: `${title} · DevPulse`, description, url: `${origin}${pathname}`, image: `${origin}/og.png` });
  return new Response(req.method === "HEAD" ? null : html, { status: 200, headers });
}

/** GET /p/:name -> the SPA shell with per-project social tags. Unknown name: same shell, status 404 (the client shows its own not-found). */
export async function route(req: Request, env: Env, pathname: string): Promise<Response | null> {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  if (pathname === "/") return home(req, env);
  if (pathname in OWN) return own(req, env, pathname);
  if (!pathname.startsWith("/p/")) return null;
  const name = pathname.slice(3).replace(/\/$/, "");
  const origin = new URL(req.url).origin;
  // "/" not "/index.html": the assets binding redirects the latter.
  const shell = await env.ASSETS.fetch(new Request(new URL("/", origin)));
  if (!shell.ok) return json({ error: "not found" }, 404);
  const canon = NAME.test(name) ? await canonicalName(env, name) : null;
  if (canon && canon !== name) return redirect(`/p/${canon}`);
  const p = canon
    ? await env.DB.prepare("SELECT repo, name, description, tagline, cover_path, readme_excerpt, stage, url, pushed_at FROM projects WHERE name = ?").bind(canon).first<{ repo: string | null; name: string; description: string | null; tagline: string | null; cover_path: string | null; readme_excerpt: string | null; stage: string | null; url: string | null; pushed_at: string | null }>()
    : null;
  const headers = new Headers(shell.headers); // keeps the static CSP / HSTS from public/_headers
  headers.delete("Content-Length"); headers.delete("ETag");
  if (!p) {
    headers.set("Cache-Control", "no-store");
    return new Response(req.method === "HEAD" ? null : shell.body, { status: 404, headers });
  }
  const html = injectMeta(injectNoJs(await shell.text(), () => noJsList([p as NoJsRow], true)), {
    title: `${p.name} · DevPulse`,
    description: clip(p.tagline || p.description || readmeLead(p.readme_excerpt) || `Live health of ${p.name}: uptime, CI, activity.`, 200),
    url: `${origin}/p/${p.name}`,
    image: `${origin}${p.cover_path ? `/img/${p.name}` : "/og.png"}`,
    ownImage: !!p.cover_path,
  });
  headers.set("Cache-Control", HTML_CACHE);
  return new Response(req.method === "HEAD" ? null : html, { status: 200, headers });
}
