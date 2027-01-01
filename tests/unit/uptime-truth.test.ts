import { afterEach, describe, expect, it, vi } from "vitest";
import { runUptime } from "../../src/worker/uptime";
import type { Env } from "../../src/worker/env";
import { route } from "../../src/worker/routes/status";
import { sqliteDb } from "./_sqlite";

vi.mock("../../src/worker/config", async (orig) => ({ ...(await orig<typeof import("../../src/worker/config")>()), UPTIME_RECHECK_DELAY_MS: 0 }));
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

// Weeks of made-up site states through the real 15-minute job, recounted by hand next to it, and compared with what /api/status says.
const rng = (a: number) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const START = Date.parse("2026-12-01T22:00:00Z"), SLOT = 15 * 60_000;
const world = (n: number) => {
  const { db, raw } = sqliteDb(), env = { DB: db } as unknown as Env;
  const names = Array.from({ length: n }, (_, i) => `s${i}`);
  for (const s of names) raw.exec(`INSERT INTO projects (repo,name,url) VALUES ('o/${s}','${s}','https://${s}.test')`);
  const down = new Set<string>(), blip = new Set<string>(); // blip: fails once, passes when asked again
  vi.stubGlobal("fetch", async (u: string) => { const s = new URL(u).host.split(".")[0]; return new Response("", { status: down.has(s) || blip.delete(s) ? 503 : 200 }); });
  vi.useFakeTimers({ toFake: ["Date"] });
  const at = async (ms: number, job: () => Promise<void>) => { vi.setSystemTime(ms); await job(); };
  const status = async () => (await (await route(new Request("http://x/api/status"), env, "/api/status"))!.json()) as { sites: { name: string; up: boolean; uptime90d: number; days: { date: string; up: number; total: number }[] }[]; incidents: { name: string; start: string; end: string | null }[] };
  return { env, raw, names, down, blip, at, status };
};
const iso = (ms: number) => new Date(ms).toISOString();

describe("uptime numbers against a plain recount", () => {
  it.each([1, 2, 3])("percentages, day bars and outages are what really happened (seed %i)", { timeout: 30_000 }, async (seed) => {
    const r = rng(seed), w = world(3); // three at most fail at once, so each new failure gets its second try (UPTIME_RECHECK_MAX)
    const days = new Map<string, { up: number; total: number }>(), outages: { name: string; start: string; end: string | null }[] = [];
    let end = START;
    for (let i = 0; i < 600; i++) {
      if (r() < 0.03) continue; // a run that never happened: no check, no guess
      end = START + i * SLOT;
      for (const s of w.names) { if (w.down.has(s) ? r() < 0.1 : r() < 0.01) { if (!w.down.delete(s)) w.down.add(s); } }
      const flick = w.names.find((s) => !w.down.has(s) && !outages.some((o) => o.name === s && !o.end) && r() < 0.02); // a site known to be down gets no second try
      if (flick) w.blip.add(flick);
      await w.at(end, () => runUptime(w.env));
      expect(w.blip.size).toBe(0);
      for (const s of w.names) {
        const k = `${s} ${iso(end).slice(0, 10)}`, d = days.get(k) ?? { up: 0, total: 0 }, open = outages.find((o) => o.name === s && !o.end);
        days.set(k, { up: d.up + (w.down.has(s) ? 0 : 1), total: d.total + 1 });
        if (w.down.has(s) && !open) outages.push({ name: s, start: iso(end), end: null });
        if (!w.down.has(s) && open) open.end = iso(end);
      }
    }
    const got = await w.status();
    for (const s of got.sites) {
      const mine = [...days].filter(([k]) => k.startsWith(`${s.name} `)).map(([k, v]) => ({ date: k.split(" ")[1], ...v }));
      expect(s.days).toEqual(mine);
      expect(s.up).toBe(!w.down.has(s.name));
      const up = mine.reduce((n, d) => n + d.up, 0), total = mine.reduce((n, d) => n + d.total, 0), pct = Math.floor((up / total) * 10000 + 1e-6) / 100;
      expect(s.uptime90d).toBe(pct);
      expect(w.raw.prepare("SELECT uptime30d AS p FROM uptime_summary WHERE project=?").get(`o/${s.name}`)?.p).toBe(pct);
    }
    const sorted = (l: typeof outages) => l.map((o) => `${o.name} ${o.start} ${o.end}`).sort();
    expect(got.incidents.length).toBe(Math.min(30, outages.length));
    if (outages.length <= 30) expect(sorted(got.incidents.map(({ name, start, end: e }) => ({ name, start, end: e })))).toEqual(sorted(outages));
  });

  it("one failed check in a month is never 100%", async () => {
    const w = world(1);
    w.raw.exec("INSERT INTO daily_uptime VALUES ('o/s0','2026-11-20',2800,2801)");
    await w.at(START, () => runUptime(w.env));
    expect((await w.status()).sites[0].uptime90d).toBe(99.96);
    expect(w.raw.prepare("SELECT uptime30d AS p FROM uptime_summary").get()?.p).toBe(99.96);
  });

  it("a site taken off its project while down: the outage ends at the last check, at the next run", async () => {
    const w = world(2);
    w.down.add("s0");
    await w.at(START, () => runUptime(w.env));
    await w.at(START + 4 * SLOT, () => runUptime(w.env));
    w.raw.exec("UPDATE projects SET url=NULL WHERE repo='o/s0'");
    await w.at(START + 9 * SLOT, () => runUptime(w.env));
    expect((await w.status()).incidents).toMatchObject([{ name: "s0", start: iso(START), end: iso(START + 4 * SLOT) }]);
  });
});
