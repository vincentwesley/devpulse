// Upgrade check: the live version (master) fills a local D1 with a few days of cron work, then this version runs on the same
// database. Driven by scripts/upgrade-check.sh, which runs this file twice: UP_PHASE=seed inside a copy of master, then
// UP_PHASE=upgrade here. Throwaway local database only (UP_STATE); nothing touches the real one. Not part of `npm test`.
// @ts-ignore no @types/node
import { writeFileSync, readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { runScheduled } from "../../src/worker/cron";
import worker from "../../src/worker/index";
import type { Env } from "../../src/worker/env";
import { cronFixture } from "./cron-seed";

const fx = cronFixture(30);
vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes("api.github.com/graphql")) {
    const { query, variables } = JSON.parse(String(init?.body));
    return new Response(fx.answer(query, variables), { headers: { "Content-Type": "application/json" } });
  }
  if (url.includes("api.github.com")) return new Response("[]", { headers: { "Content-Type": "application/json" } });
  return new Response("ok", { status: 200 }); // every live site answers; PSI, feeds and status pages get an answer they can't use
});

const phase = process.env.UP_PHASE, state = process.env.UP_STATE!, out = `${state}/upgrade-seen.json`;
const SLOT = 15 * 60e3, START = Date.UTC(2026, 11, 20, 0, 0);

it(`upgrade ${phase}`, async () => {
  const { env, dispose } = await getPlatformProxy<Env>({ persist: { path: `${state}/v3` } }) // where `wrangler d1 migrations apply --persist-to` writes;
  const e = { ...env, GITHUB_TOKEN: "test", ASSETS: { fetch: async () => new Response("asset") } } as unknown as Env;
  const run = async (t: number) => runScheduled({ scheduledTime: t, cron: "*/15 * * * *", noRetry() {} } as ScheduledController, e);
  const ask = async (path: string) => { const r = await worker.fetch!(new Request(`https://hub.test${path}`) as never, e); return { status: r.status, body: await r.text() }; };
  const count = async (t: string) => (await e.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<number>("n")) ?? 0;
  const tables = ["projects", "commits_recent", "languages", "checks", "daily_uptime", "uptime_summary", "meta", "jobs"];
  try {
    if (phase === "seed") {
      for (let t = START; t < START + 3 * 86400e3; t += SLOT) await run(t); // three days of 15-minute runs, daily jobs included
      const seen = { counts: Object.fromEntries(await Promise.all(tables.map(async (t) => [t, await count(t)]))), projects: JSON.parse((await ask("/api/projects")).body) };
      writeFileSync(out, JSON.stringify(seen));
      expect(seen.counts.projects).toBeGreaterThan(0);
      return;
    }
    const before = JSON.parse(readFileSync(out, "utf8")) as { counts: Record<string, number>; projects: { name: string }[] };
    // Before this version's first run: what the old rows give the new code.
    const first = await ask("/api/projects");
    expect(first.status).toBe(200);
    const names = (JSON.parse(first.body) as { name: string }[]).map((p) => p.name).sort();
    expect(names).toEqual(before.projects.map((p) => p.name).sort());
    // Then a day of this version's runs on the same database.
    const t0 = START + 3 * 86400e3;
    for (let t = t0; t < t0 + 86400e3; t += SLOT) await run(t);
    for (const t of ["projects", "commits_recent", "languages", "uptime_summary"]) expect(await count(t), t).toBeGreaterThanOrEqual(Math.min(before.counts[t], 1));
    expect(await count("projects")).toBe(before.counts.projects);
    const name = names[0];
    for (const path of ["/", "/api/projects", "/api/status", "/api/stats", "/api/health", "/api/commits", `/p/${name}`, `/badge/${name}.svg`, `/card/${name}.svg`, "/feed.xml", "/week"]) {
      const r = await ask(path);
      expect(r.status, path).toBeLessThan(400);
    }
    const health = JSON.parse((await ask("/api/health")).body) as { jobs?: Record<string, { ok?: boolean }> };
    expect(health.jobs?.github?.ok, "github job after the upgrade").not.toBe(false);
  } finally { await dispose(); }
}, 600_000);
