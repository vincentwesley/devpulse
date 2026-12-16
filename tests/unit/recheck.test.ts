import { afterEach, describe, expect, it, vi } from "vitest";
import { recordChecks, runUptime, type Check } from "../../src/worker/uptime";
import type { Env } from "../../src/worker/env";
import { fakeDb } from "./_db";
import { sqliteDb } from "./_sqlite";

vi.mock("../../src/worker/config", async (orig) => ({ ...(await orig<typeof import("../../src/worker/config")>()), UPTIME_RECHECK_DELAY_MS: 0 }));
afterEach(() => vi.unstubAllGlobals());

const chk = (project: string, ok: number, status: number | null = ok ? 200 : 500): Check => ({ project, ts: Math.floor(Date.now() / 1000), ok, status, ms: 40 });
const incidents = (raw: any) => raw.prepare("SELECT project, status, end_ts FROM incidents").all().map((r: object) => ({ ...r }));

describe("recheck before a site counts as down (real SQL)", () => {
  it("a failure that passes on the second try is recorded as up, with no incident", async () => {
    const { db, raw } = sqliteDb();
    const run = vi.fn(async (c: Check) => chk(c.project, 1));
    await recordChecks({ DB: db } as Env, [chk("o/a", 0, 503)], { max: 3, run });
    expect(run).toHaveBeenCalledTimes(1);
    expect(incidents(raw)).toEqual([]);
    expect({ ...raw.prepare("SELECT up, uptime30d FROM uptime_summary").get() }).toEqual({ up: 1, uptime30d: 100 });
    expect(raw.prepare("SELECT ok, status FROM checks").all().map((r: object) => ({ ...r }))).toEqual([{ ok: 1, status: 200 }]);
  });

  it("a failure that fails again opens the incident with the second status", async () => {
    const { db, raw } = sqliteDb();
    await recordChecks({ DB: db } as Env, [chk("o/a", 0, 503)], { max: 3, run: async (c) => chk(c.project, 0, 502) });
    expect(incidents(raw)).toEqual([{ project: "o/a", status: 502, end_ts: null }]);
    expect({ ...raw.prepare("SELECT up FROM uptime_summary").get() }).toEqual({ up: 0 });
  });

  it("doesn't re-check a site that is already down", async () => {
    const { db, raw } = sqliteDb();
    const env = { DB: db } as Env;
    await recordChecks(env, [chk("o/a", 0, 503)]); // incident open
    const run = vi.fn(async (c: Check) => chk(c.project, 1));
    await recordChecks(env, [chk("o/a", 0, 500)], { max: 3, run });
    expect(run).not.toHaveBeenCalled();
    expect(incidents(raw)).toEqual([{ project: "o/a", status: 503, end_ts: null }]);
  });

  it("never re-checks passing sites, and stops at max", async () => {
    const { db, raw } = sqliteDb();
    const run = vi.fn(async (c: Check) => chk(c.project, 1));
    await recordChecks({ DB: db } as Env, [chk("o/up", 1), chk("o/a", 0), chk("o/b", 0), chk("o/c", 0)], { max: 2, run });
    expect(run.mock.calls.map(([c]) => c.project)).toEqual(["o/a", "o/b"]);
    expect(incidents(raw).map((r: any) => r.project)).toEqual(["o/c"]);
  });

  it("max 0 records the first result as before", async () => {
    const { db, raw } = sqliteDb();
    const run = vi.fn(async (c: Check) => chk(c.project, 1));
    await recordChecks({ DB: db } as Env, [chk("o/a", 0)], { max: 0, run });
    expect(run).not.toHaveBeenCalled();
    expect(incidents(raw)).toHaveLength(1);
  });
});

describe("runUptime re-check", () => {
  const projects = [{ repo: "o/flaky", url: "https://flaky.test", deps: null }, { repo: "o/dead", url: "https://dead.test", deps: null }];
  it("fetches a failing site twice and records the second result", async () => {
    const hits: string[] = [];
    let flaky = 0;
    vi.stubGlobal("fetch", async (u: string) => {
      hits.push(u);
      if (u.startsWith("https://flaky.test")) return new Response("x", { status: flaky++ ? 200 : 503 });
      return new Response("x", { status: 500 });
    });
    const { db, log } = fakeDb({ "FROM projects": projects });
    await runUptime({ DB: db } as Env);
    expect(hits.filter((u) => u.startsWith("https://flaky.test"))).toHaveLength(2);
    expect(hits.filter((u) => u.startsWith("https://dead.test"))).toHaveLength(2);
    const rows = JSON.parse(log.find((q) => /INTO checks/.test(q.sql))!.args[0] as string) as { p: string; ok: number; s: number }[];
    expect(Object.fromEntries(rows.map((r) => [r.p, [r.ok, r.s]]))).toEqual({ "o/flaky": [1, 200], "o/dead": [0, 500] });
  });
  it("hourly slots re-check at most one site", async () => {
    const hits: string[] = [];
    vi.stubGlobal("fetch", async (u: string) => (hits.push(u), new Response("x", { status: 500 })));
    const { db } = fakeDb({ "FROM projects": projects });
    await runUptime({ DB: db } as Env, true);
    expect(hits.filter((u) => !u.endsWith("/api/v2/status.json"))).toHaveLength(3);
  });
});
