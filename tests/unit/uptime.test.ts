import { afterEach, describe, expect, it, vi } from "vitest";
import minor from "../fixtures/statuspage/minor.json";
import none from "../fixtures/statuspage/none.json";
import invalid from "../fixtures/statuspage/invalid.json";
import { parseStatuspage } from "../../src/worker/lib/statuspage";
import { checkProject, checkStatuspage, runUptime } from "../../src/worker/uptime";
import { discard } from "../../src/worker/lib/http";
import { route } from "../../src/worker/routes/projects";
import type { Env } from "../../src/worker/env";

// Fake D1: route by table name; record writes (single and batched).
function fakeDb(tables: Record<string, unknown[]>) {
  const writes: { sql: string; args: unknown[] }[] = [];
  const rowsFor = (sql: string, args: unknown[]) => {
    const t = /FROM (\w+)/.exec(sql.replace(/\(SELECT[^)]*\)/g, ""))?.[1] ?? "";
    const key = /COUNT\(\*\)/.test(sql) ? "agg" : /FROM checks/.test(sql) ? "recent" : /FROM lighthouse l/.test(sql) ? "lighthouse" : t;
    const rows = (tables[key] ?? []) as { project?: string }[];
    return (key === "agg" || key === "recent") && !/GROUP BY project|row_number/.test(sql) ? rows.filter((r) => r.project === args[0]) : rows; // /api/projects' grouped queries return every project
  };
  const DB = {
    prepare(sql: string) {
      let args: unknown[] = [];
      const st = {
        sql,
        get args() { return args; },
        bind: (...a: unknown[]) => ((args = a), st),
        run: async () => (writes.push({ sql, args }), {}),
        all: async () => ({ results: rowsFor(sql, args) }),
      };
      return st;
    },
    batch: async (ss: { sql: string; args: unknown[] }[]) =>
      ss.map((s) => (/^(INSERT|UPDATE|DELETE)/.test(s.sql) ? (writes.push({ sql: s.sql, args: s.args }), {}) : { results: rowsFor(s.sql, s.args) })),
  };
  return { env: { DB } as unknown as Env, writes };
}

vi.mock("../../src/worker/config", async (orig) => ({ ...(await orig<typeof import("../../src/worker/config")>()), UPTIME_RECHECK_DELAY_MS: 0 }));
afterEach(() => vi.unstubAllGlobals());
const resp = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("statuspage parsing", () => {
  it("parses", () => {
    expect(parseStatuspage(minor)).toEqual({ name: "GitHub", indicator: "minor", description: "Minor Service Outage" });
    expect(parseStatuspage(none)?.indicator).toBe("none");
  });
  it("rejects garbage", () => {
    expect(parseStatuspage(invalid)).toBeNull();
    expect(parseStatuspage(null)).toBeNull();
  });
});

describe("runUptime", () => {
  const projects = [
    { repo: "a/ok", url: "https://ok.test", deps: '["https://www.githubstatus.com","https://nope.test"]' },
    { repo: "a/redir", url: "https://redir.test", deps: null },
    { repo: "a/500", url: "https://err.test", deps: "[]" },
    { repo: "a/slow", url: "https://slow.test", deps: "[]" },
  ];
  it("classifies checks, timeouts and statuspages", async () => {
    vi.stubGlobal("fetch", async (u: string) => {
      if (u === "https://www.githubstatus.com/api/v2/status.json") return resp(minor);
      if (u.startsWith("https://nope.test")) return resp("<html>", 404);
      if (u.startsWith("https://slow.test")) throw new DOMException("timeout", "TimeoutError");
      if (u.startsWith("https://err.test")) return resp("x", 500);
      if (u.startsWith("https://redir.test")) return resp("x", 302);
      return resp("x", 200);
    });
    const { env, writes } = fakeDb({ projects });
    await runUptime(env, true);
    const rows = JSON.parse(writes.find((w) => /INTO checks/.test(w.sql))!.args[0] as string) as { p: string; ok: number; s: number | null }[];
    const checks = Object.fromEntries(rows.map((r) => [r.p, r]));
    expect(checks["a/ok"].ok).toBe(1);
    expect(checks["a/redir"].ok).toBe(1);
    expect(checks["a/500"].ok).toBe(0);
    expect(checks["a/500"].s).toBe(500);
    expect(checks["a/slow"].ok).toBe(0);
    expect(checks["a/slow"].s).toBeNull();
    const api = Object.fromEntries(writes.filter((w) => /INTO api_status/.test(w.sql)).map((w) => [w.args[0], w.args]));
    expect(api["https://www.githubstatus.com"].slice(1, 3)).toEqual(["GitHub", "minor"]);
    expect(api["https://nope.test"][2]).toBe("unknown");
  });
});

describe("statuspage size cap", () => {
  it("treats oversized body or Content-Length as unknown", async () => {
    const big = new Response(JSON.stringify({ ...minor, pad: "x".repeat(300_000) }));
    const hdr = new Response(JSON.stringify(minor), { headers: { "Content-Length": "999999" } });
    for (const r of [big, hdr]) {
      vi.stubGlobal("fetch", async () => r);
      const { env, writes } = fakeDb({});
      await checkStatuspage(env, "https://big.test");
      expect(writes[0].args[2]).toBe("unknown");
    }
  });
});

describe("runUptime scheduling", () => {
  it("skips statuspages unless hourly; dedupes by origin", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (u: string) => (urls.push(u), resp(minor)));
    const projects = [{ repo: "a/x", url: "https://x.test", deps: '["https://www.githubstatus.com/a","https://www.githubstatus.com/b"]' }];
    const { env, writes } = fakeDb({ projects });
    await runUptime(env);
    expect(urls).toEqual(["https://x.test"]);
    await runUptime(env, true);
    expect(urls.filter((u) => u.endsWith("/api/v2/status.json"))).toHaveLength(1);
    expect(writes.filter((w) => /INTO api_status/.test(w.sql)).map((w) => w.args[0])).toEqual(["https://www.githubstatus.com/a", "https://www.githubstatus.com/b"]);
  });
  it("logs a failing task instead of swallowing it", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", async () => resp(minor));
    const { env } = fakeDb({ projects: [{ repo: "a/x", url: "https://x.test", deps: '["https://d.test"]' }] });
    const batch = env.DB.batch.bind(env.DB);
    (env.DB as any).batch = async (ss: { sql: string }[]) => { if (/api_status/.test(ss[0].sql)) throw new Error("boom"); return batch(ss as never); };
    await runUptime(env, true);
    expect(err).toHaveBeenCalled();
  });
});

describe("GET /api/projects", () => {
  const get = (env: Env) => route(new Request("http://x/api/projects"), env, "/api/projects");
  it("ignores other paths", async () => {
    expect(await route(new Request("http://x/api/z"), {} as Env, "/api/z")).toBeNull();
  });
  it("aggregates", async () => {
    const { env } = fakeDb({
      projects: [
        { repo: "a/one", name: "One", url: "https://one.test", deps: '["https://d.test"]', ci_state: "SUCCESS", topics: '["vgc"]', description: "d", language: "TypeScript", stars: 3, forks: 1, pushed_at: "2026-10-01T00:00:00Z", release_tag: "v1", release_at: "2026-10-02T00:00:00Z", license: "MIT", commit_count: 9, loc: 1234 },
        { repo: "a/two", name: "Two", url: "https://two.test", deps: null },
      ],
      // One row per repo with its list as JSON text, as the grouped queries return them (real SQL: projects-route.test.ts).
      languages: [{ repo: "a/one", j: '[["CSS",1,null],["TypeScript",3,"#3178c6"]]' }],
      code_freq: [{ repo: "a/one", j: "[[1700000000,5,2]]" }],
      uptime_summary: [{ project: "a/one", up: 1, uptime30d: 66.7, latency_json: "[100,200,150]" }],
      lighthouse: [{ project: "a/one", week: "2026-W40", performance: 90, accessibility: 100, best_practices: 95, seo: 99 }],
      api_status: [{ url: "https://d.test", name: "D", indicator: "none" }],
    });
    const r = await get(env);
    expect(r!.headers.get("Cache-Control")).toBe("public, max-age=300");
    const [one, two] = (await r!.json()) as any[];
    expect(one).toMatchObject({ up: true, uptime30d: 66.7, latencyMs: [100, 200, 150], ci: { conclusion: "success" } });
    expect(one.ci).toEqual({ status: "completed", conclusion: "success", url: "https://github.com/a/one/actions" });
    expect(one).toMatchObject({ ciState: "SUCCESS", topics: ["vgc"], language: "TypeScript", stars: 3, forks: 1, release: { tag: "v1", at: "2026-10-02T00:00:00Z" }, license: "MIT", commitCount: 9, loc: 1234 });
    expect(one.languages).toEqual([{ lang: "TypeScript", bytes: 3, color: "#3178c6", pct: 75 }, { lang: "CSS", bytes: 1, color: null, pct: 25 }]);
    expect(one.codeFreq).toEqual([{ week: 1700000000, add: 5, del: 2 }]);
    expect(one.lighthouse.week).toBe("2026-W40");
    expect(one.deps).toEqual([{ url: "https://d.test", name: "D", indicator: "none" }]);
    expect(two).toMatchObject({ up: null, uptime30d: null, latencyMs: [], ci: null, lighthouse: null, deps: [], release: null, languages: [], codeFreq: [], topics: [], stars: 0 });
  });
});

describe("request options", () => {
  it("sends User-Agent; project checks don't follow redirects", async () => {
    const seen: RequestInit[] = [];
    vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => (seen.push(init), resp(minor)));
    const projects = [{ repo: "a/x", url: "https://x.test", deps: '["https://www.githubstatus.com"]' }];
    await runUptime(fakeDb({ projects }).env, true);
    expect(seen).toHaveLength(2);
    expect(seen.every((i) => (i.headers as Record<string, string>)["User-Agent"].startsWith("DevPulse/1.0"))).toBe(true);
    expect(seen[0].redirect).toBe("manual");
  });
});

describe("unread bodies", () => {
  it("drops a checked site's body (only the status counts) and never throws on a body already read", async () => {
    let cancelled = 0;
    const body = new ReadableStream({ pull(c) { c.enqueue(new TextEncoder().encode("<html>")); }, cancel() { cancelled++; } });
    vi.stubGlobal("fetch", async () => new Response(body, { status: 200 }));
    const c = await checkProject("o/a", "https://a.test");
    expect(c).toMatchObject({ ok: 1, status: 200 });
    await new Promise((r) => setTimeout(r, 0));
    expect(cancelled).toBe(1);
    const used = new Response("x"); await used.text();
    expect(() => discard(used)).not.toThrow();
    vi.unstubAllGlobals();
  });
});

describe("the hub's own uptime", () => {
  it("is checked through the ASSETS binding: Cloudflare answers a Worker's fetch of its own workers.dev URL with 404", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (u: string) => { fetched.push(u); return new Response(null, { status: 404 }); }); // error 1042
    const assets = { fetch: vi.fn(async () => new Response("<!doctype html>", { status: 200 })) } as unknown as Fetcher;
    const self = { host: "devpulse.vwesley.workers.dev", assets };
    expect(await checkProject("o/devpulse", "https://DevPulse.vwesley.workers.dev/", self)).toMatchObject({ ok: 1, status: 200 });
    expect(fetched).toEqual([]);
    expect(await checkProject("o/other", "https://other.test", self)).toMatchObject({ ok: 0, status: 404 }); // everyone else: a real fetch
    expect(fetched).toEqual(["https://other.test"]);
    expect(await checkProject("o/devpulse", "https://devpulse.vwesley.workers.dev", { host: null, assets })).toMatchObject({ ok: 0 }); // no SELF_URL: as before
    vi.unstubAllGlobals();
  });
});
