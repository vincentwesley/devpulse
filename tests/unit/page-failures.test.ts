// @ts-ignore no @types/node
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../../src/worker/index";
import type { Env } from "../../src/worker/env";
import { sqliteDb } from "./_sqlite";

// Inbox 566: when the database fails, or one address asks too often, a person opening the hub must get the page (which then says
// what it couldn't load), never `{"error":"internal error"}`.
const SHELL = "<title>DevPulse</title><noscript><!--nojs-projects--></noscript>";
const assets = { fetch: async () => new Response(SHELL, { headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'self'", ETag: "x" } }) };
const down = { prepare: () => { throw new Error("D1_ERROR: internal secret detail"); }, batch: () => { throw new Error("D1_ERROR"); } };
const get = (path: string, env: object, method = "GET") => worker.fetch!(new Request(`https://hub.test${path}`, { method, headers: { Accept: "text/html" } }) as any, { ASSETS: assets, ...env } as unknown as Env) as Promise<Response>;
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("pages on a bad day", () => {
  it.each(["/", "/p/alpha"])("%s with the database down: the page itself, 503, never kept, its own CSP", async (path) => {
    const r = await get(path, { DB: down });
    expect([r.status, r.headers.get("Content-Type"), r.headers.get("Cache-Control"), r.headers.get("ETag"), r.headers.get("Content-Security-Policy")])
      .toEqual([503, "text/html; charset=utf-8", "no-store", null, "default-src 'self'"]);
    expect(await r.text()).toBe(SHELL);
    expect(await (await get(path, { DB: down }, "HEAD")).text()).toBe("");
  });
  it.each(["/", "/p/alpha", "/week", "/year"])("%s asked too often: the page with 429 and Retry-After, no database read", async (path) => {
    const r = await get(path, { DB: down, RL: { limit: async () => ({ success: false }) } });
    expect([r.status, r.headers.get("Retry-After"), r.headers.get("Cache-Control"), await r.text()]).toEqual([429, "10", "no-store", SHELL]);
  });
  it("the API still answers in JSON", async () => {
    const a = await get("/api/projects", { DB: down }), b = await get("/api/projects", { DB: down, RL: { limit: async () => ({ success: false }) } });
    expect([a.status, await a.json(), b.status, await b.json()]).toEqual([500, { error: "internal error" }, 429, { error: "rate limited" }]);
  });
  it.each(["/badge/alpha.svg", "/card/alpha.svg"])("%s with the database down: a grey 'unavailable' picture, not a broken image", async (path) => {
    const r = await get(path, { DB: down }), t = await r.text();
    expect([r.status, r.headers.get("Content-Type"), r.headers.get("Cache-Control")]).toEqual([503, expect.stringMatching(/^image\/svg/), "no-store"]);
    expect(t).toContain("devpulse: unavailable");
  });
  it("the built page missing too: still an answer, no throw", async () => {
    expect((await get("/", { DB: down, ASSETS: { fetch: async () => { throw new Error("gone"); } } })).status).toBe(500);
  });
});

describe("pages after a deploy", () => {
  it("the edge keeps a page per deployed version: a new version never gets the old page, whose scripts are gone", async () => {
    const store = new Map<string, Response>();
    vi.stubGlobal("caches", { default: { match: async (k: Request) => store.get(k.url)?.clone(), put: async (k: Request, r: Response) => void store.set(k.url, r) } });
    const { db } = sqliteDb();
    const as = (v: string) => ({ DB: db, VERSION: { id: v }, ASSETS: { fetch: async () => new Response(`build ${v}`, { headers: { "Content-Type": "text/html" } }) } });
    for (const p of ["/", "/week"]) {
      expect(await (await get(p, as("one"))).text()).toBe("build one");
      expect(await (await get(p, as("two"))).text()).toBe("build two");
      expect(await (await get(`${p}?x=1`, { ...as("two"), DB: down })).text()).toBe("build two"); // from the edge, query ignored
    }
    await get("/api/posts", as("one"));
    expect([...store.keys()].sort()).toEqual(["https://hub.test/?v=one", "https://hub.test/?v=two", "https://hub.test/api/posts", "https://hub.test/week?v=one", "https://hub.test/week?v=two"]);
  });
  it("a browser asks for the page each time", async () => {
    const r = await get("/week", {});
    expect(r.headers.get("Cache-Control")).toMatch(/max-age=0\b/);
  });
  it("Cloudflare is told to run the Worker for the home page (or the list for visitors without JavaScript never gets in)", () => {
    const conf: string = readFileSync("wrangler.jsonc", "utf8");
    expect(conf).toMatch(/"run_worker_first": \["\/"\]/);
    expect(conf).toMatch(/"version_metadata": \{ "binding": "VERSION" \}/);
  });
});
