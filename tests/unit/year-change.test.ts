import { describe, expect, it } from "vitest";
import type { Commit, Project } from "../../src/web/api";
import { isoWeek } from "../../src/worker/psi";
import { computeStats } from "../../src/worker/lib/stats";
import { fmtDay, windowDays } from "../../src/web/heatmap";
import { changesSince, nextVisit, sinceText } from "../../src/web/since";
import { tickSide, timeAxis } from "../../src/web/views";
import { updatedAgo } from "../../src/web/ui";
import { weekOf } from "../../src/web/week";

// 31 Dec 2026 -> 1 Jan 2027. The hub counts days in UTC, as GitHub's calendar it shows does, so Singapore's midnight
// (16:00 UTC) changes nothing and the hub's year turns at 08:00 Singapore time. Each moment is checked.
const SGT_2350 = Date.parse("2026-12-31T15:50:00Z"); // 31 Dec 23:50 in Singapore
const SGT_0010 = Date.parse("2026-12-31T16:10:00Z"); // 1 Jan 00:10 in Singapore
const UTC_0010 = Date.parse("2027-01-01T00:10:00Z"); // 1 Jan 08:10 in Singapore: the hub's new year
const JAN_5 = Date.parse("2027-01-05T03:00:00Z");

const cal = (from: string, counts: number[]) =>
  counts.map((count, i) => ({ date: new Date(Date.parse(from) + i * 864e5).toISOString().slice(0, 10), count }));
// GitHub's calendar has every day: 9 on 18 Dec, none on 19 Dec, then 2 a day from 20 Dec 2026 to 5 Jan 2027
const days = cal("2026-12-18", [9, 0, ...Array(17).fill(2)]);

describe("the year change on the hub", () => {
  it("ISO weeks: 2026 has a week 53, and 1 to 3 January 2027 still belong to it", () => {
    expect(isoWeek(new Date("2026-12-28T00:00:00Z"))).toBe("2026-W53");
    expect(isoWeek(new Date(SGT_2350))).toBe("2026-W53");
    expect(isoWeek(new Date(UTC_0010))).toBe("2026-W53");
    expect(isoWeek(new Date("2027-01-03T23:59:00Z"))).toBe("2026-W53");
    expect(isoWeek(new Date("2027-01-04T00:00:00Z"))).toBe("2027-W01");
    // the weekly Lighthouse prune keeps a cutoff in week 53 sorting before week 1 (string order)
    expect("2026-W53" < "2027-W01").toBe(true);
  });

  it("streaks run on across the year; 'This year' counts 2026 until the hub's new year, then 2027 only", () => {
    const before = computeStats(days, new Date(SGT_0010));
    expect(before.streak.current).toBe(12); // 20 to 31 Dec
    expect(before.contributionsThisYear).toBe(9 + 12 * 2);
    const after = computeStats(days, new Date(UTC_0010));
    expect(after.streak.current).toBe(13); // across 1 Jan
    expect(after.contributionsThisYear).toBe(2);
    const later = computeStats(days, new Date(JAN_5));
    expect(later.streak).toEqual({ current: 17, longest: 17 });
    expect(later.contributionsThisYear).toBe(5 * 2);
    expect(later.weekdayTotals.reduce((a, b) => a + b)).toBe(9 + 17 * 2);
  });

  it("the contributions map: 1 January says its year, and a full year's map has no two cells with the same name", () => {
    expect(fmtDay("2027-01-01")).toBe("1 Jan 2027");
    expect(fmtDay("2026-12-31")).toBe("31 Dec 2026");
    const year = cal("2026-01-01", Array(366).fill(1)); // 1 Jan 2026 to 1 Jan 2027, as the hub asks GitHub for
    expect(new Set(year.map((d) => fmtDay(d.date))).size).toBe(year.length);
    const w = windowDays(year, 26);
    expect(w.at(-1)!.date).toBe("2027-01-01");
    expect(new Date(w[0].date + "T00:00:00Z").getUTCDay()).toBe(0);
  });

  it("'this week' on 3 January takes in the last days of December", () => {
    const p = { name: "devpulse", repo: "vincentwesley/devpulse", pushedAt: "2026-12-30T10:00:00Z", release: { tag: "v2", at: "2027-01-01T02:00:00Z" }, stage: null, stageUpdated: null, commitCount: 2 } as unknown as Project;
    const commits = [{ repo: "vincentwesley/devpulse", sha: "b", message: "New year", ts: "2027-01-01T01:00:00Z" }, { repo: "vincentwesley/devpulse", sha: "a", message: "Old year", ts: "2026-12-30T10:00:00Z" }] as unknown as Commit[];
    const w = weekOf([p], commits, null, Date.parse("2027-01-03T12:00:00Z"));
    expect(w.rows).toHaveLength(1);
    expect(w.rows[0].commits.map((c) => c.message)).toEqual(["New year", "Old year"]);
    expect(w.rows[0].release).toBe("v2");
    expect(w.from).toBe("2026-12-27T12:00:00.000Z");
  });

  it("'Since your last visit' and 'Updated' count time, not calendar years", () => {
    const visit = nextVisit({ base: null, at: new Date(SGT_2350).toISOString() }, UTC_0010);
    expect(visit.base).toBe(new Date(SGT_2350).toISOString());
    const s = changesSince([{ name: "a", pushedAt: "2027-01-01T00:05:00Z", release: null } as unknown as Project], visit.base)!;
    expect(sinceText(s, UTC_0010)).toBe("Since your last visit 8 hours ago: 1 project got new commits.");
    expect(updatedAgo(new Date(SGT_2350).toISOString(), SGT_0010)).toBe("Updated 20m ago");
    expect(updatedAgo("2026-12-30T00:10:00Z", UTC_0010)).toBe("Updated 2d ago");
  });

  it("the timeline's axis gets a 2027 tick on 1 January", () => {
    const span = { start: Date.parse("2026-02-01T00:00:00Z"), end: JAN_5, release: null };
    const a = timeAxis([span], JAN_5);
    expect(a.ticks.map((t) => t.label)).toEqual(["Apr 2026", "Jul 2026", "Oct 2026", "Jan 2027"]);
    expect(a.to).toBeGreaterThanOrEqual(JAN_5);
    // that tick sits right at today, so its label ends at its mark instead of running off the edge (320px, wide spacing)
    expect(a.ticks.map((t, i) => tickSide(t.at, a, i === 0))).toEqual(["start", "mid", "mid", "end"]);
  });
});
