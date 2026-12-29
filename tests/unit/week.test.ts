import { describe, expect, it } from "vitest";
import type { Commit, Project, Status } from "../../src/web/api";
import { lasted, outageText, weekOf, weekSummary } from "../../src/web/week";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const P = (name: string, over: Record<string, unknown> = {}) => ({ name, repo: `vin/${name}`, pushedAt: null, release: null, stage: null, stageUpdated: null, commitCount: 50, ...over }) as unknown as Project;
const C = (name: string, ts: string, message = "fix: a thing\n\nlong body") => ({ repo: `vin/${name}`, project: name, name, ts, message, url: `https://github.com/vin/${name}/commit/1` }) as unknown as Commit;
const S = (...incidents: { name: string; start: string; end: string | null }[]) => ({ incidents }) as unknown as Status;

describe("this week", () => {
  it("lists only projects with something new in seven days, the newest first, and counts the quiet ones", () => {
    const w = weekOf([P("old", { pushedAt: "2026-12-16T00:00:00Z" }), P("pushed", { pushedAt: "2026-12-20T00:00:00Z" }), P("released", { release: { tag: "v1.2/a", at: "2026-12-23T00:00:00Z" } }), P("staged", { stage: "Shipped", stageUpdated: "2026-12-22" }), P("none")], [], null, NOW);
    expect(w.rows.map((r) => r.name)).toEqual(["released", "staged", "pushed"]);
    expect(w.quiet).toBe(2);
    expect(w.rows[0].releaseUrl).toBe("https://github.com/vin/released/releases/tag/v1.2%2Fa");
    expect(weekSummary(w)).toBe("3 projects changed, with 1 new release. No site is down right now.");
  });
  it("a site that went down, came back or is still down belongs to the week; one back up before it does not", () => {
    const w = weekOf([P("a", { url: "https://a.dev" }), P("b"), P("c")], [], S({ name: "a", start: "2026-12-10T00:00:00Z", end: "2026-12-18T00:00:00Z" }, { name: "b", start: "2026-12-24T10:00:00Z", end: null }, { name: "c", start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" }), NOW);
    expect(w.rows.map((r) => r.name)).toEqual(["b", "a"]);
    expect(weekSummary(w)).toBe("2 projects changed. 1 site is down right now.");
    expect(outageText(w.rows[0].outages[0])).toMatch(/^Site is down since Thu,? 24 Dec$/);
    expect(outageText(w.rows[1].outages[0])).toMatch(/^Site was down for 8 days on Thu,? 10 Dec, back up now$/);
    expect(outageText(weekOf([P("a", { url: null })], [], S({ name: "a", start: "2026-12-20T00:00:00Z", end: "2026-12-21T00:00:00Z" }), NOW).rows[0].outages[0])).toMatch(/^Site was down for 24 hours on Sun,? 20 Dec$/); // its site is gone: not "back up"
  });
  it("how long, in whole words", () => {
    expect([1000, 45 * 6e4, 89 * 6e4, 3 * 36e5, 47 * 36e5, 72 * 36e5].map(lasted)).toEqual(["1 minute", "45 minutes", "89 minutes", "3 hours", "47 hours", "3 days"]);
  });
  it("says so when nothing changed, and dates from the future or none at all do no harm", () => {
    const w = weekOf([P("a", { pushedAt: "not a date" }), P("b", { pushedAt: "2027-06-01T00:00:00Z" })], [], S(), NOW);
    expect(w.rows).toEqual([]);
    expect(weekSummary(w)).toBe("Nothing changed in the last seven days.");
  });
  it("five kept commits mean there may be more", () => {
    const five = Array.from({ length: 5 }, (_, i) => C("a", `2026-12-2${i}T00:00:00Z`));
    expect(weekOf([P("a")], five, null, NOW).rows[0].more).toBe(true);
    expect(weekOf([P("a", { commitCount: 5 })], five, null, NOW).rows[0].more).toBe(false);
  });
});
