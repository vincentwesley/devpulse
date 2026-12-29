import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_SITES } from "../../src/worker/config";
import { runPsi } from "../../src/worker/psi";
import { pickSites } from "../../src/worker/uptime";
import type { Env } from "../../src/worker/env";
import { fakeDb } from "./_db";

afterEach(() => vi.unstubAllGlobals());

// Inbox 325 (25 Dec 2026): the free plan allows MAX_SITES checks a run. With more live sites than that, the ones pushed to
// least (often finished projects) were never checked or measured again. Now every site takes its turn.
const rows = (n: number, checked: (i: number) => number | null = () => null) =>
  Array.from({ length: n }, (_, i) => ({ repo: `o/r${i}`, url: `https://r${i}.test`, checked: checked(i) }));

describe("sites take turns when there are more than one run may check", () => {
  it("up to MAX_SITES: every site, newest push first, as before", () => {
    expect(pickSites(rows(MAX_SITES)).map((r) => r.repo)).toEqual(rows(MAX_SITES).map((r) => r.repo));
    expect(pickSites([{ url: null, checked: null }, ...rows(2)])).toHaveLength(2);
  });

  it("60 sites: the 30 checked longest ago, never-checked first; two slots cover them all", () => {
    const all = rows(60, (i) => (i < 30 ? 1000 + i : null)); // the newest 30 were checked last slot, the older 30 never
    const first = pickSites(all);
    expect(first.map((r) => r.repo)).toEqual(all.slice(30).map((r) => r.repo));
    const next = all.map((r) => (first.includes(r) ? { ...r, checked: 2000 } : r));
    expect(new Set([...first, ...pickSites(next)].map((r) => r.repo)).size).toBe(60);
  });

  it("Lighthouse: with 40 sites, the 10 not measured last week go first next week", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (u: string) => {
      asked.push(new URL(u).searchParams.get("url")!);
      return new Response(JSON.stringify({ lighthouseResult: { categories: { performance: { score: 1 }, accessibility: { score: 1 }, "best-practices": { score: 1 }, seo: { score: 1 } } } }));
    });
    const sites = Array.from({ length: 40 }, (_, i) => ({ repo: `o/r${i}`, url: `https://r${i}.test`, last: i < 30 ? "2026-W51" : null }));
    await runPsi({ DB: fakeDb({ "FROM projects": sites }).db } as unknown as Env, new Date("2026-12-28T01:00:00Z"));
    expect(asked).toHaveLength(MAX_SITES);
    for (let i = 30; i < 40; i++) expect(asked).toContain(`https://r${i}.test`);
  });
});
