// Rows D1 reads and writes for one day of cron work with 60 public projects and 30 live sites, on a real local D1 (Miniflare).
// The free plan allows 5,000,000 rows read and 100,000 rows written a day (enforced since 1 Sep 2026; over it, every query fails
// until 00:00 UTC). Run: `npx vitest run --config tests/bench/vitest.config.ts tests/bench/d1-writes.check.ts` (Node 24; a
// throwaway in-memory database with every migration applied; nothing is kept). Not part of `npm test`.
// @ts-ignore no @types/node
import { readdirSync, readFileSync } from "node:fs";
import { it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { syncGithub, githubTick } from "../../src/worker/github";
import { runUptime } from "../../src/worker/uptime";
import type { Env } from "../../src/worker/env";
import { cronFixture } from "./cron-seed";

const fx = cronFixture(60);
vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.includes("api.github.com")) return new Response("ok", { status: 200 });
  const { query, variables } = JSON.parse(String(init?.body));
  return new Response(fx.answer(query, variables), { headers: { "Content-Type": "application/json" } });
});

/** D1 binding that adds up the rows each statement read and wrote (D1's own `meta`, the numbers it bills). */
function counted(db: D1Database) {
  const t = { read: 0, written: 0, by: new Map<string, number>() };
  const add = (r: { meta?: { rows_read?: number; rows_written?: number } }, sql = "?") => {
    t.read += r.meta?.rows_read ?? 0; t.written += r.meta?.rows_written ?? 0;
    if (r.meta?.rows_written) { const k = sql.replace(/\s+/g, " ").slice(0, 50); t.by.set(k, (t.by.get(k) ?? 0) + r.meta.rows_written); }
    return r;
  };
  const wrap = (s: D1PreparedStatement): D1PreparedStatement => new Proxy(s, {
    get(o, k) {
      if (k === RAW) return o;
      if (k === "bind") return (...a: unknown[]) => { const b = o.bind(...a); SQL.set(b, SQL.get(o) ?? "?"); return wrap(b); };
      if (k === "all" || k === "run") return async () => add(await (o as never as Record<string, () => Promise<never>>)[k](), SQL.get(o));
      if (k === "first") return async (col?: string) => { const r = await o.all(); add(r); const row = r.results[0] as Record<string, unknown> | undefined; return row ? (col ? row[col] : row) : null; };
      const v = Reflect.get(o, k); return typeof v === "function" ? v.bind(o) : v;
    },
  });
  const proxy = new Proxy(db, {
    get(o, k) {
      if (k === "prepare") return (sql: string) => { const st = o.prepare(sql); SQL.set(st, sql); return wrap(st); };
      if (k === "batch") return async (ss: D1PreparedStatement[]) => { const raw = ss.map((s) => (s as never as { [k: symbol]: D1PreparedStatement })[RAW] ?? s); return (await o.batch(raw)).map((r, i) => add(r, SQL.get(raw[i]))); };
      const v = Reflect.get(o, k); return typeof v === "function" ? v.bind(o) : v;
    },
  });
  return { db: proxy, t };
}
const RAW = Symbol("raw");
const SQL = new WeakMap<object, string>();

it("prints D1 rows read and written for a day of syncs and uptime checks", async () => {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({ configPath: "wrangler.jsonc", persist: false });
  for (const f of readdirSync("migrations").sort()) {
    const sql = readFileSync(`migrations/${f}`, "utf8").replace(/--[^\n]*/g, "");
    for (const stmt of sql.split(/;\s*(?:\n|$)/).map((x: string) => x.trim()).filter(Boolean)) await proxy.env.DB.prepare(stmt).run();
  }
  const { db, t } = counted(proxy.env.DB);
  const env = { DB: db, GITHUB_TOKEN: "t", GITHUB_OWNER: "vincentwesley", SELF_URL: "https://self.test" } as unknown as Env;
  const day = Date.parse("2026-12-23T00:00:00Z");
  await syncGithub(env, new Date(day)); // first sync: every row new
  const step = async (label: string, fn: () => Promise<unknown>) => {
    const [r, w] = [t.read, t.written]; t.by.clear(); await fn();
    const top = [...t.by].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `    ${n} ${k}`).join("\n");
    return `${label}: ${t.read - r} read, ${t.written - w} written\n${top}`;
  };
  const lines = [
    await step("full sync, nothing changed", () => syncGithub(env, new Date(day + 3600e3))),
    await step("change check, nothing changed", () => githubTick(env, new Date(day + 3600e3 + 900e3), false)),
    await step(`uptime slot, ${(await proxy.env.DB.prepare("SELECT COUNT(*) AS n FROM projects WHERE url IS NOT NULL").first<{ n: number }>())!.n} live sites`, () => runUptime(env, false)),
    await step("full sync, one repo pushed", async () => { fx.push(0); return syncGithub(env, new Date(day + 7200e3)); }),
  ];
  console.log(lines.join("\n"));
  await proxy.dispose();
}, 120_000);
