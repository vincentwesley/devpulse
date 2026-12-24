import type { Env } from "../env";
import { canonicalName } from "../lib/alias";
import { readmeLead } from "../lib/github-parse";
import { json, redirect } from "../lib/http";
import { NAME } from "./badge";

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

/** GET /week -> the SPA shell with that page's own title and link preview (no D1 read). */
async function week(req: Request, env: Env): Promise<Response> {
  const origin = new URL(req.url).origin;
  const shell = await env.ASSETS.fetch(new Request(new URL("/", origin)));
  if (!shell.ok) return json({ error: "not found" }, 404);
  const headers = new Headers(shell.headers);
  headers.delete("Content-Length"); headers.delete("ETag");
  headers.set("Cache-Control", "public, max-age=300");
  const html = injectMeta(await shell.text(), { title: "This week · DevPulse", description: "What changed across the projects in the last seven days.", url: `${origin}/week`, image: `${origin}/og.png` });
  return new Response(req.method === "HEAD" ? null : html, { status: 200, headers });
}

/** GET /p/:name -> the SPA shell with per-project social tags. Unknown name: same shell, status 404 (the client shows its own not-found). */
export async function route(req: Request, env: Env, pathname: string): Promise<Response | null> {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  if (pathname === "/week") return week(req, env);
  if (!pathname.startsWith("/p/")) return null;
  const name = pathname.slice(3).replace(/\/$/, "");
  const origin = new URL(req.url).origin;
  // "/" not "/index.html": the assets binding redirects the latter.
  const shell = await env.ASSETS.fetch(new Request(new URL("/", origin)));
  if (!shell.ok) return json({ error: "not found" }, 404);
  const canon = NAME.test(name) ? await canonicalName(env, name) : null;
  if (canon && canon !== name) return redirect(`/p/${canon}`);
  const p = canon
    ? await env.DB.prepare("SELECT name, description, tagline, cover_path, readme_excerpt FROM projects WHERE name = ?").bind(canon).first<{ name: string; description: string | null; tagline: string | null; cover_path: string | null; readme_excerpt: string | null }>()
    : null;
  const headers = new Headers(shell.headers); // keeps the static CSP / HSTS from public/_headers
  headers.delete("Content-Length"); headers.delete("ETag");
  if (!p) {
    headers.set("Cache-Control", "no-store");
    return new Response(req.method === "HEAD" ? null : shell.body, { status: 404, headers });
  }
  const html = injectMeta(await shell.text(), {
    title: `${p.name} · DevPulse`,
    description: clip(p.tagline || p.description || readmeLead(p.readme_excerpt) || `Live health of ${p.name}: uptime, CI, activity.`, 200),
    url: `${origin}/p/${p.name}`,
    image: `${origin}${p.cover_path ? `/img/${p.name}` : "/og.png"}`,
    ownImage: !!p.cover_path,
  });
  headers.set("Cache-Control", "public, max-age=300");
  return new Response(req.method === "HEAD" ? null : html, { status: 200, headers });
}
