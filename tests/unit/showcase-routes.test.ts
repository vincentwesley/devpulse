import { afterEach, describe, expect, it, vi } from "vitest";
import { handleApi } from "../../src/worker/api";
import { readmeExcerpt } from "../../src/worker/lib/github-parse";
import { route as projects } from "../../src/worker/routes/projects";
import type { Env } from "../../src/worker/env";
import { fakeDb } from "./_db";

afterEach(() => vi.unstubAllGlobals());

describe("cover cache-busting", () => {
  const row = (cover_path: string | null, pushed_at: string | null) => ({ repo: "o/a", name: "a", url: null, deps: "[]", topics: "[]", cover_path, pushed_at });
  const cover = async (r: ReturnType<typeof row>) => {
    const res = (await projects(new Request("http://x/api/projects"), { DB: fakeDb({ "FROM projects": [r] }).db } as Env, "/api/projects"))!;
    return ((await res.json()) as { cover: string | null }[])[0].cover;
  };
  it("adds ?v=<8 hex> that changes with cover_path or pushed_at", async () => {
    const a = await cover(row("a.png", "t1"));
    expect(a).toMatch(/^\/img\/a\?v=[0-9a-f]{8}$/);
    expect(await cover(row("a.png", "t1"))).toBe(a);
    expect(await cover(row("b.png", "t1"))).not.toBe(a);
    expect(await cover(row("a.png", "t2"))).not.toBe(a);
    expect(await cover(row(null, "t1"))).toBeNull();
  });
});

describe("readmeExcerpt control chars", () => {
  it("strips control and bidi chars", () => expect(readmeExcerpt("Hello\u0000 wo\u202Erld\u2066!\u001b")).toBe("Hello world!"));
});

describe("/p and /img", () => {
  const shell = "<html><head><title>x</title></head></html>";
  const env = (rows: unknown[]) => ({ DB: fakeDb({ "FROM projects": rows }).db, GITHUB_OWNER: "o", ASSETS: { fetch: async () => new Response(shell) } }) as unknown as Env;
  it("/p/name/ equals /p/name; HEAD has no body", async () => {
    const e = env([{ name: "alpha", description: "d", tagline: null, cover_path: null }]);
    const g = await handleApi(new Request("http://x/p/alpha/"), e);
    expect(g.status).toBe(200);
    expect(await g.text()).toContain("alpha");
    const h = await handleApi(new Request("http://x/p/alpha", { method: "HEAD" }), e);
    expect(h.status).toBe(200);
    expect(await h.text()).toBe("");
    const miss = await handleApi(new Request("http://x/p/nope", { method: "HEAD" }), env([]));
    expect(miss.status).toBe(404);
  });
  it("HEAD /img/name: headers, no body", async () => {
    vi.stubGlobal("fetch", async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "image/png" } }));
    const e = env([{ name: "alpha", repo: "o/alpha", cover_path: "c.png" }]);
    const h =await handleApi(new Request("http://x/img/alpha?v=abc", { method: "HEAD" }), e);
    expect(h.status).toBe(200);
    expect(h.headers.get("Content-Type")).toBe("image/png");
    expect(await h.text()).toBe("");
    const g = await handleApi(new Request("http://x/img/alpha"), e);
    expect((await g.arrayBuffer()).byteLength).toBe(3);
  });
  it("/img failure is a grey svg placeholder, 404, no-store", async () => {
    for (const path of ["/img/nope", "/img/bad%20name"]) {
      const r = await handleApi(new Request("http://x" + path), env([]));
      expect(r.status).toBe(404);
      expect(r.headers.get("Content-Type")).toContain("image/svg+xml");
      expect(r.headers.get("Cache-Control")).toBe("no-store");
      expect(await r.text()).toContain("<svg");
    }
    vi.stubGlobal("fetch", async () => new Response("x", { status: 500 }));
    const up = await handleApi(new Request("http://x/img/alpha"), env([{ name: "alpha", repo: "o/alpha", cover_path: "c.png" }]));
    expect([up.status, up.headers.get("Content-Type")]).toEqual([404, "image/svg+xml; charset=utf-8"]);
  });
  it("/img counts against the rate limiter only on an edge-cache miss", async () => {
    const limit = vi.fn(async () => ({ success: false }));
    const e = { ...env([]), RL: { limit } } as unknown as Env;
    // No edge cache (as in unit tests): every /img request is a miss, so the limiter applies.
    expect((await handleApi(new Request("http://x/img/alpha"), e)).status).toBe(429);
    expect(limit).toHaveBeenCalledTimes(1);
    // A cached cover is served without spending a token.
    const cached = new Response("png", { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } });
    const match = vi.fn(async (k: Request) => (new URL(k.url).pathname === "/img/alpha" ? cached.clone() : undefined));
    vi.stubGlobal("caches", { default: { match, put: vi.fn() } });
    const on = { ...env([{ name: "alpha", repo: "o/alpha", cover_path: "c.png" }]), RL: { limit } } as unknown as Env;
    const hit = await handleApi(new Request("http://x/img/alpha?v=1"), on);
    expect([hit.status, await hit.text()]).toEqual([200, "png"]);
    expect(limit).toHaveBeenCalledTimes(1);
    expect((await handleApi(new Request("http://x/img/zzz"), e)).status).toBe(429);
    expect(limit).toHaveBeenCalledTimes(2);
    // With tokens left, a miss goes through to the route as before.
    limit.mockImplementation(async () => ({ success: true }));
    expect((await handleApi(new Request("http://x/img/zzz"), e)).status).toBe(404);
  });
  it("a cover kept at the edge is not served once its project left the hub (made private, archived, renamed) or lost its cover", async () => {
    const put = vi.fn();
    vi.stubGlobal("caches", { default: { match: async () => new Response("png", { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } }), put } });
    const gone = await handleApi(new Request("http://x/img/alpha"), env([]));
    expect([gone.status, gone.headers.get("Cache-Control")]).toEqual([404, "no-store"]);
    expect(await gone.text()).not.toContain("png");
    expect(put).not.toHaveBeenCalled();
  });
});
