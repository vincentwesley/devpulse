import { describe, expect, it } from "vitest";
import type { Project, Status } from "../../src/web/api";
import { failing, quietRepo, rowState } from "../../src/web/hubutil";
import { verdict } from "../../src/web/shell";
import { hubGaps } from "../../src/worker/lib/github-parse";

// Finished (Shipped) and put-aside (Paused) projects stay quiet (Inbox 367): an old red check or resting notes there is noise Vin
// can't act on. They stay listed, with their uptime, and a site that is down still counts.
const NOW = Date.parse("2026-12-25T00:00:00Z");
const ago = (d: number) => new Date(NOW - d * 864e5).toISOString();
const P = (name: string, stage: string | null, pushedDaysAgo: number, o: Partial<Project> = {}) =>
  ({ name, repo: `o/${name}`, stage, pushedAt: ago(pushedDaysAgo), ciState: "FAILURE", ci: null, url: null, up: null, ...o }) as unknown as Project;

describe("quiet projects in the web hub", () => {
  it("a red check on a Shipped or Paused project is not 'needs attention', also right after a push (Dependabot's count too)", () => {
    for (const stage of ["Shipped", "Paused"]) for (const days of [0, 40]) {
      const p = P("done", stage, days);
      expect(quietRepo(p)).toBe(true);
      expect(failing(p)).toBe(false);
    }
  });
  it("a project still being worked on, or one with no notes: a red check still counts", () => {
    expect(failing(P("building", "Building", 40))).toBe(true);
    expect(failing(P("no-notes", null, 40))).toBe(true);
    expect(failing(P("in-review", "In review", 40))).toBe(true);
  });
  it("the header and the ledger: before, 3 of 4 needed attention; now 1 of 4, and a quiet project's site that is down still counts", () => {
    const now = Date.now();
    const d = (n: number) => new Date(now - n * 864e5).toISOString();
    const ps = [
      { ...P("shipped-red", "Shipped", 0), pushedAt: d(30), url: "https://a.example", up: true },
      { ...P("paused-red", "Paused", 0), pushedAt: d(90) },
      { ...P("building-red", "Building", 0), pushedAt: d(30) },
      { ...P("shipped-down", "Shipped", 0), pushedAt: d(30), ciState: "SUCCESS", url: "https://b.example", up: false },
    ] as Project[];
    const v = verdict(ps, { sites: [], incidents: [] } as unknown as Status);
    expect(v.names).toEqual(["building-red", "shipped-down"]);
    expect(v.text).toBe("2 need attention");
    expect(ps.map((p) => rowState(p))).toEqual(["ok", "none", "attn", "attn"]);
  });
});

describe("quiet projects in /api/health's to-do lists", () => {
  const day = (d: number) => new Date(NOW - d * 864e5).toISOString();
  const repo = (name: string, stage: string, updated: string) => ({
    name, full_name: `o/${name}`, description: "d", showcase: { featured: false, tagline: null, image: null, links: [] }, stage, stage_updated: updated,
    pushed_at: day(1), commits: [1, 3, 9, 20, 40].map((d, k) => ({ repo: `o/${name}`, sha: `${name}${k}`, message: "m", author: "a", ts: day(d), url: "" })),
  });
  const pub = [repo("building", "Building", "2026-10-01"), repo("shipped", "Shipped", "2026-10-01"), repo("paused", "Paused", "2026-10-01")] as unknown as Parameters<typeof hubGaps>[0];
  const dpSince = { "o/building": "2026-09-01", "o/shipped": "2026-09-01", "o/paused": "2026-09-01" };
  it("stale stage and maybe stale list only projects still being worked on", () => {
    const g = hubGaps(pub, undefined, { now: NOW, dpSince });
    expect(g.staleStage).toEqual(["building"]);
    expect(g.maybeStale).toEqual(["building"]);
  });
});
