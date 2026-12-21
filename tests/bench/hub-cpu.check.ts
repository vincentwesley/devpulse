// CPU check at the hub's limit: 100 public + 20 private repos (MAX_REPOS), every field at its cap (seed.ts).
// Run: `npm run build && npx vitest run --config tests/bench/vitest.config.ts` (not part of `npm test`: timings vary by machine).
//
// Cloudflare's free plan allows 10 ms of CPU per request. D1 queries run outside the Worker, so their time is not CPU time,
// but turning D1's answer into JS objects is. So each route runs once against real SQLite to record what D1 would return,
// then the timed runs replay those answers from JSON text (JSON.parse per statement, like the D1 binding does) and only
// the Worker's own JS is measured: parsing rows, building the payload, JSON.stringify, and for /p/<name> the HTML rewrite.
// @ts-ignore no @types/node
import process from "node:process";
// @ts-ignore no @types/node
import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { route as page } from "../../src/worker/routes/page";
import { route as projects } from "../../src/worker/routes/projects";
import { route as stats } from "../../src/worker/routes/stats";
import type { Env } from "../../src/worker/env";
import { seededSqlite } from "./seed";

const raw = seededSqlite();
const key = (sql: string, args: unknown[]) => `${sql}\u0000${JSON.stringify(args)}`;
const answers = new Map<string, string>();
const run = (sql: string, args: unknown[], one: boolean) => {
  const rows = raw.prepare(sql).all(...(args as never[])).map((r: object) => ({ ...r }));
  return one ? rows[0] ?? null : { results: rows };
};
// Recording D1: real SQLite, and every answer kept as JSON text.
const record = (sql: string, args: unknown[] = []): any => ({
  bind: (...a: unknown[]) => record(sql, a),
  all: async () => { const r = run(sql, args, false); answers.set(key(sql, args), JSON.stringify(r)); return r; },
  first: async () => { const r = run(sql, args, true); answers.set(key(sql, args) + "#1", JSON.stringify(r)); return r; },
  q: { sql, args },
});
// Replaying D1: the recorded answer, parsed fresh on every call.
const replay = (sql: string, args: unknown[] = []): any => ({
  bind: (...a: unknown[]) => replay(sql, a),
  all: async () => JSON.parse(answers.get(key(sql, args)) ?? '{"results":[]}'),
  first: async () => JSON.parse(answers.get(key(sql, args) + "#1") ?? "null"),
  q: { sql, args },
});
const dbOf = (stmt: typeof record) => ({ prepare: (s: string) => stmt(s), batch: async (ss: { all: () => Promise<unknown> }[]) => Promise.all(ss.map((s) => s.all())) });

const shellPath = existsSync(new URL("../../dist/index.html", import.meta.url)) ? "../../dist/index.html" : "../../index.html";
const shell = readFileSync(new URL(shellPath, import.meta.url), "utf8");
const ASSETS = { fetch: async () => new Response(shell, { headers: { "Content-Type": "text/html; charset=utf-8" } }) };
const envOf = (DB: unknown) => ({ DB, ASSETS, GITHUB_OWNER: "vincentwesley" }) as unknown as Env;

const NAME = "project-050";
const calls: [string, (env: Env) => Promise<Response | null>][] = [
  ["/api/projects", (env) => projects(new Request("https://h.test/api/projects"), env, "/api/projects")],
  ["/api/stats", (env) => stats(new Request("https://h.test/api/stats"), env, "/api/stats")],
  [`/p/${NAME}`, (env) => page(new Request(`https://h.test/p/${NAME}`), env, `/p/${NAME}`)],
];

// Record once (and check each route really answers with the full data).
const recEnv = envOf(dbOf(record));
for (const [path, call] of calls) {
  const res = await call(recEnv);
  const body = await res!.text();
  if (res!.status !== 200) throw new Error(`${path}: status ${res!.status}`);
  if (path === "/api/projects" && (JSON.parse(body) as unknown[]).length !== 100) throw new Error("expected 100 projects");
  console.log(`${path}: ${(body.length / 1024).toFixed(0)} KB response`);
}

const env = envOf(dbOf(replay));
const WARMUP = 50, RUNS = 300;
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))];

// process.cpuUsage counts the whole process (JIT and GC helper threads too), so these figures are an upper bound.
it("prints CPU per request for each route (median, p95, max over 300 runs, after a warm-up)", async () => {
  const lines: string[] = [];
  for (const [path, call] of calls) {
    for (let i = 0; i < WARMUP; i++) await call(env);
    const cpu: number[] = [], wall: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      const c0 = process.cpuUsage(), t0 = performance.now();
      await call(env);
      const c = process.cpuUsage(c0);
      wall.push(performance.now() - t0); cpu.push((c.user + c.system) / 1000);
    }
    const f = (x: number) => x.toFixed(2);
    lines.push(`${path.padEnd(18)} cpu ms median ${f(pct(cpu, 50))}  p95 ${f(pct(cpu, 95))}  max ${f(Math.max(...cpu))}  | wall ms median ${f(pct(wall, 50))}  p95 ${f(pct(wall, 95))}`);
    expect(pct(cpu, 50)).toBeLessThan(10); // the free plan's limit; the figures, not this line, are the point
  }
  console.log(lines.join("\n"));
});
