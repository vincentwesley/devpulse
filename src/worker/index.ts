import { handleApi } from "./api";
import { runScheduled } from "./cron";
import type { Env } from "./env";
import { route as page } from "./routes/page";

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (pathname === "/" || pathname.startsWith("/api/") || pathname.startsWith("/badge/") || pathname.startsWith("/card/") || pathname.startsWith("/img/") || pathname.startsWith("/p/") || pathname === "/week" || pathname === "/year" || pathname === "/feed.xml") return handleApi(req, env);
    const res = await env.ASSETS.fetch(req);
    // A mistyped address opened in a browser: the hub's own "Page not found" (src/web/projectpage.ts), still with status 404.
    // A missing picture or script keeps the plain 404.
    return res.status === 404 && req.headers.get("Accept")?.includes("text/html") ? ((await page(req, env, "/p/")) ?? res) : res;
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runScheduled(event, env));
  },
} satisfies ExportedHandler<Env>;
