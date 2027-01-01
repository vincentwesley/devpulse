import type { Env } from "./env";
import { json, svg } from "./lib/http";
import * as badge from "./routes/badge";
import * as card from "./routes/card";
import * as feed from "./routes/feed";
import * as img from "./routes/img";
import * as page from "./routes/page";
import * as github from "./routes/github";
import * as health from "./routes/health";
import * as posts from "./routes/posts";
import * as projects from "./routes/projects";
import * as stats from "./routes/stats";
import * as status from "./routes/status";

const API = [projects, github, posts, stats, status, health];
const CACHED = new Set(["/", "/api/projects", "/api/heatmap", "/api/commits", "/api/posts", "/api/stats", "/api/languages", "/api/status", "/feed.xml", "/week", "/year"]);
// Badges/cards: only 200s are stored (public Cache-Control); every 404 and error is no-store, so random names can't grow the cache.
const isCached = (p: string) => CACHED.has(p) || p.startsWith("/badge/") || p.startsWith("/card/") || p.startsWith("/img/") || p.startsWith("/p/");

const RETRY = { "Retry-After": "10" };
/** What a failure looks like to whoever asked: a page for a person, a grey picture where a README shows one, JSON for the rest. */
async function failure(req: Request, env: Env, pathname: string, status: 429 | 500): Promise<Response> {
  const extra: Record<string, string> = status === 429 ? RETRY : {};
  if (page.isPage(pathname)) {
    const r = await page.plainPage(req, env, status === 429 ? 429 : 503, extra);
    if (r) return r;
  }
  if (status === 500 && /^\/(badge|card)\//.test(pathname)) return svg(badge.renderBadge("devpulse", "unavailable", "none"), 503, 0);
  return json({ error: status === 429 ? "rate limited" : "internal error" }, status, undefined, extra);
}

/** Rate limit per client IP. No binding (unit tests, local dev) => no limit. A limiter outage fails open. */
async function limited(req: Request, env: Env, pathname: string): Promise<Response | null> {
  if (!env.RL) return null;
  try {
    const { success } = await env.RL.limit({ key: req.headers.get("cf-connecting-ip") ?? "unknown" });
    return success ? null : await failure(req, env, pathname, 429);
  } catch {
    return null;
  }
}

async function dispatch(req: Request, env: Env, pathname: string): Promise<Response> {
  let res: Response | null = null;
  if (pathname.startsWith("/badge/")) res = await badge.route(req, env, pathname);
  else if (pathname.startsWith("/card/")) res = await card.route(req, env, pathname);
  else if (pathname.startsWith("/img/")) res = await img.route(req, env, pathname);
  else if (pathname.startsWith("/p/") || pathname === "/week" || pathname === "/year" || pathname === "/") res = await page.route(req, env, pathname);
  else if (pathname === "/feed.xml") res = await feed.route(req, env, pathname);
  else if (pathname.startsWith("/api/")) for (const m of API) if ((res = await m.route(req, env, pathname))) break;
  return res ?? json({ error: "not found" }, 404);
}

/** Edge cache keyed on pathname only (pages: and the deployed version), so query strings can't force D1 reads. One lookup per request. Absent (unit tests) -> skip. */
export async function handleApi(req: Request, env: Env): Promise<Response> {
  const { pathname, origin } = new URL(req.url);
  try {
    // /img/* counts against the limiter only on an edge-cache miss: covers are cached 24h, so a page of them stays well under
    // 60/10s, while a script asking for many made-up names (each a D1 read, and a GitHub fetch for real ones) is still slowed down.
    const isImg = pathname.startsWith("/img/");
    const rl = isImg ? null : await limited(req, env, pathname);
    if (rl) return rl;
    const cache = typeof caches === "undefined" || req.method !== "GET" || !isCached(pathname) ? undefined : (caches as unknown as { default: Cache }).default;
    const key = new Request(new URL(page.isPage(pathname) && env.VERSION?.id ? `${pathname}?v=${env.VERSION.id}` : pathname, origin));
    const hit = await cache?.match(key);
    // Covers are kept at the edge for 24 h. A repo that was made private, archived or taken off the hub since then must not keep
    // showing its picture, so a stored cover is only served while the project still has one (one small D1 read).
    if (hit && (!isImg || (await img.stillShown(env, pathname)))) return hit;
    const imgRl = isImg ? await limited(req, env, pathname) : null;
    if (imgRl) return imgRl;
    const res = await dispatch(req, env, pathname);
    if (cache && res.headers.get("Cache-Control")?.startsWith("public")) await cache.put(key, res.clone());
    return res;
  } catch (e) {
    console.error("api error:", e instanceof Error ? e.message : String(e));
    return failure(req, env, pathname, 500);
  }
}
