import { describe, expect, it } from "vitest";
import type { Env } from "../../src/worker/env";
import worker from "../../src/worker/index";
import { fakeDb } from "./_db";

const env = () => ({
  DB: fakeDb({}),
  ASSETS: { fetch: async (r: Request) => (new URL(r.url).pathname === "/" ? new Response("<title>DevPulse</title>", { headers: { "Content-Security-Policy": "default-src 'self'" } }) : new Response("", { status: 404 })) },
}) as unknown as Env;
const get = (path: string, accept: string) => worker.fetch!(new Request(`https://h${path}`, { headers: { Accept: accept } }) as never, env());

describe("an address the hub doesn't have", () => {
  it("opened in a browser: the hub's page with status 404, never kept, with the site's headers", async () => {
    for (const path of ["/nope", "/projects/devpulse", "/week/2", "/p/a/b", "/index.php"]) {
      const r = await get(path, "text/html,application/xhtml+xml,*/*;q=0.8");
      expect([path, r.status, r.headers.get("Cache-Control"), r.headers.get("Content-Security-Policy")]).toEqual([path, 404, "no-store", "default-src 'self'"]);
      expect(await r.text()).toContain("<title>DevPulse</title>");
    }
  });
  it("a missing picture, script or feed keeps the plain 404", async () => {
    for (const accept of ["image/avif,image/webp,*/*", "*/*"]) {
      const r = await get("/assets/gone.js", accept);
      expect([r.status, await r.text()]).toEqual([404, ""]);
    }
  });
});
