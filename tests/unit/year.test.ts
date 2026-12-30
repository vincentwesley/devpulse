import { describe, expect, it } from "vitest";
import type { Project, Stats } from "../../src/web/api";
import { drawn, facts, span, yearFor, yearOf } from "../../src/web/year";

const at = (s: string) => Date.parse(s);
const p = (name: string, createdAt: string, over: Partial<Project> = {}) => ({ name, repo: `o/${name}`, createdAt, url: null, release: null, ...over }) as Project;
const range = (from: string, to: string, count: (d: string) => number) => {
  const out: { date: string; count: number }[] = [];
  for (let t = at(`${from}T00:00:00Z`); t <= at(`${to}T00:00:00Z`); t += 864e5) { const date = new Date(t).toISOString().slice(0, 10); out.push({ date, count: count(date) }); }
  return out;
};
const stats = (repos: number) => ({ totals: { repos, commits: 0, loc: 0 } }) as Stats;

describe("the year in code", () => {
  it("shows the running year, and the one that just ended all through January", () => {
    expect([yearFor(at("2026-12-31T23:59:00Z")), yearFor(at("2027-01-01T00:00:00Z")), yearFor(at("2027-01-31T23:59:00Z")), yearFor(at("2027-02-01T00:00:00Z"))]).toEqual([2026, 2026, 2026, 2027]);
  });

  it("adds up only that year's days", () => {
    const days = range("2025-12-30", "2027-01-05", (d) => (d === "2025-12-31" || d === "2027-01-01" ? 500 : d >= "2026-09-14" && d <= "2026-09-20" ? 10 : d === "2026-11-02" ? 33 : 0));
    const y = yearOf(2026, days, [], null, at("2027-01-05T12:00:00Z"));
    expect(y).toMatchObject({ total: 103, active: 8, streak: 7, first: "2026-09-14", last: "2026-11-02", since: null, best: { date: "2026-11-02", count: 33 } });
    expect(y.months.map((m) => m.count)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 70, 0, 33, 0]);
    expect(y.weeks.map((w) => [w.from, w.to, w.count])).toEqual([["2026-09-14", "2026-09-20", 70], ["2026-11-02", "2026-11-08", 33]]);
    expect(y.weeks.map(span)).toEqual(["14 to 20 Sept", "2 to 8 Nov"].map((s) => s.replace("Sept", new Date(at("2026-09-20T00:00:00Z")).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }))));
  });

  it("the months start one before the first with work", () => {
    const from = (d: string) => drawn(yearOf(2026, range("2026-01-01", "2026-12-31", (x) => (x >= d ? 1 : 0)), [], null, at("2026-12-31T12:00:00Z"))).map((m) => m.i);
    expect(from("2026-09-14")).toEqual([7, 8, 9, 10, 11]);
    expect(from("2026-01-01")).toHaveLength(12);
    expect(from("2026-12-30")).toEqual([8, 9, 10, 11]); // never fewer than four
  });

  it("weeks are cut at the year's ends, and a running year stops at today", () => {
    const y = yearOf(2026, range("2025-12-29", "2026-12-31", () => 1), [], null, at("2026-03-10T08:00:00Z"));
    expect(y.total).toBe(31 + 28 + 10);
    expect(y.months.map((m) => m.ahead)).toEqual([false, false, false, ...Array(9).fill(true)]);
    const end = yearOf(2026, range("2026-12-28", "2027-01-03", () => 5), [], null, at("2027-01-03T08:00:00Z"));
    expect(end.weeks).toEqual([{ from: "2026-12-28", to: "2026-12-31", count: 20 }]);
    expect(end.since).toBe("2026-12-28"); // the kept history starts after 1 January: the page says so
  });

  it("names public projects only; private ones are a number", () => {
    const ps = [p("b", "2026-10-02T00:00:00Z", { url: "https://b.dev" }), p("a", "2026-09-15T00:00:00Z", { release: { tag: "v1", at: "2026-12-01T00:00:00Z" } }), p("old", "2024-01-01T00:00:00Z", { url: "https://old.dev" }), p("none", "", { createdAt: null })];
    const y = yearOf(2026, range("2026-09-15", "2026-09-15", () => 3), ps, stats(9), at("2026-12-31T00:00:00Z"));
    expect(y.started.map((x) => x.name)).toEqual(["a", "b"]);
    expect([y.live, y.released, y.hidden]).toEqual([2, 1, 5]);
    expect(yearOf(2026, [], ps, null, at("2026-12-31T00:00:00Z")).hidden).toBe(0);
  });

  it("leaves a zero out of the headline numbers", () => {
    expect(facts(yearOf(2026, range("2026-05-01", "2026-05-01", () => 1200), [], null, at("2026-06-01T00:00:00Z")))).toEqual([["1,200", "contributions"], ["1", "active day"]]);
  });
});
