import { describe, expect, it } from "vitest";
import { band, linear, quantize } from "../../src/web/scale";
import { totalsItems } from "../../src/web/hero";
import { pct } from "../../src/web/languages";
import { barCls, dayText, fmtDuration } from "../../src/web/status";
import { windowDays } from "../../src/web/heatmap";
import { updatedAgo } from "../../src/web/ui";
import { ciFromState, initialOf, tileColors } from "../../src/web/hubutil";
import type { Stats } from "../../src/web/api";

// Pure front-end helpers that had no unit test (Builder Inbox Order 95). The DOM around them is covered by e2e.

describe("chart scales", () => {
  it("linear maps the domain onto the range, and a flat domain doesn't divide by zero", () => {
    const y = linear([0, 10], [100, 0]);
    expect(y(0)).toBe(100);
    expect(y(5)).toBe(50);
    expect(y(10)).toBe(0);
    expect(linear([3, 3], [0, 50])(3)).toBe(0);
    expect(Number.isFinite(linear([3, 3], [0, 50])(7))).toBe(true);
  });
  it("quantize puts values in equal buckets and clamps both ends", () => {
    const q = quantize([1, 5], ["a", "b", "c", "d"]);
    expect([1, 2, 3, 4, 4.99].map(q)).toEqual(["a", "b", "c", "d", "d"]);
    expect(q(-10)).toBe("a");
    expect(q(99)).toBe("d");
  });
  it("band spaces n bars evenly inside the range", () => {
    const b = band(4, [0, 100], 0.2);
    const xs = [0, 1, 2, 3].map(b.x);
    expect(xs[0]).toBeGreaterThanOrEqual(0);
    expect(xs[3] + b.width).toBeLessThanOrEqual(100 + 1e-9);
    expect(xs[1] - xs[0]).toBeCloseTo(xs[3] - xs[2]);
    expect(b.width).toBeGreaterThan(0);
    const one = band(1, [0, 100], 0.2);
    expect(one.x(0)).toBeGreaterThanOrEqual(0);
    expect(one.x(0) + one.width).toBeLessThanOrEqual(100 + 1e-9);
  });
});

describe("totals tile", () => {
  const S = (o: Partial<Stats>) => ({ totals: { repos: 21, commits: 3456, loc: 123456 }, contributionsThisYear: 812, approx: false, ...o }) as Stats;
  it("hides zero and missing figures instead of showing 0", () => {
    expect(totalsItems(S({ totals: { repos: 21, commits: 0, loc: null } as never, contributionsThisYear: 0 })).map((i) => i[0])).toEqual(["Repos"]);
    expect(totalsItems(S({ totals: undefined as never, contributionsThisYear: undefined as never }))).toEqual([]);
  });
  it("marks approximate totals: repos with a trailing +, the rest with a leading ≈", () => {
    const items = totalsItems(S({ approx: true }));
    const text = Object.fromEntries(items.map(([k, n, f]) => [k, f(n)]));
    expect(text).toEqual({ Repos: "21+", Commits: "≈3.5K", "Lines (est.)": "≈123.5K", "This year": "812" });
    const exact = Object.fromEntries(totalsItems(S({})).map(([k, n, f]) => [k, f(n)]));
    expect(exact.Repos).toBe("21");
  });
});

describe("small formatters", () => {
  it("language share: one decimal under 10%, whole numbers above", () => {
    expect(pct(5)).toBe("5.0%");
    expect(pct(9.96)).toBe("10.0%");
    expect(pct(55.4)).toBe("55%");
  });
  it("uptime bar class follows the 99.9 and 95 lines", () => {
    expect([null, 100, 99.9, 99.89, 95, 94.99].map(barCls)).toEqual(["none", "ok", "ok", "warn", "warn", "bad"]);
  });
  it("a day's readout names an outage or a dip, not only a colour", () => {
    expect(dayText({ date: "2026-12-01", up: 96, total: 96 })).toBe("1 Dec · 100% (96/96 checks)");
    expect(dayText({ date: "2026-12-01", up: 93, total: 96 })).toContain("▲ degraded");
    expect(dayText({ date: "2026-12-01", up: 10, total: 96 })).toContain("▲ outage");
    expect(dayText({ date: "2026-12-01", up: 0, total: 0 })).toBe("1 Dec · no checks");
  });
  it("incident length in days and hours, and ongoing ones say so", () => {
    expect(fmtDuration("2026-12-01T00:00:00Z", "2026-12-03T05:00:00Z")).toBe("2 d 5 h");
    expect(fmtDuration("2026-12-01T00:00:00Z", "2026-12-02T00:10:00Z")).toBe("1 d");
    expect(fmtDuration("2026-12-01T00:00:00Z", null, Date.parse("2026-12-01T00:30:00Z"))).toBe("ongoing, 30 min");
    expect(fmtDuration("2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z")).toBe("1 min");
    expect(fmtDuration("nope", null)).toBe("");
  });
  it("'Updated …' wording", () => {
    const now = Date.parse("2026-12-22T12:00:00Z");
    expect(updatedAgo("2026-12-22T11:59:40Z", now)).toBe("Updated just now");
    expect(updatedAgo("2026-12-22T11:15:00Z", now)).toBe("Updated 45m ago");
    expect(updatedAgo("2026-12-22T02:00:00Z", now)).toBe("Updated 10h ago");
    expect(updatedAgo("2026-12-19T12:00:00Z", now)).toBe("Updated 3d ago");
    expect(updatedAgo("2026-12-22T12:05:00Z", now)).toBe("Updated just now"); // clock skew never reads as negative
    expect(updatedAgo(null, now)).toBe("");
    expect(updatedAgo("garbage", now)).toBe("");
  });
});

describe("heatmap window", () => {
  it("keeps short or empty data whole", () => {
    expect(windowDays([], 26)).toEqual([]);
    const few = [{ date: "2026-12-20", count: 1 }, { date: "2026-12-21", count: 0 }];
    expect(windowDays(few, 26)).toEqual(few);
  });
});

describe("CI chip and cover tile", () => {
  it("maps GitHub's rollup states, errors read as failure", () => {
    expect(ciFromState(null)).toBeNull();
    expect(ciFromState("SUCCESS")?.cls).toBe("success");
    expect(ciFromState("ERROR")?.cls).toBe("failure");
    expect(ciFromState("EXPECTED")?.cls).toBe("pending");
  });
  it("tile colours accept only #rrggbb, and the initial skips symbols", () => {
    expect(tileColors([{ color: "#3178c6" }, { color: "red; background:url(x)" }])).toEqual(["#3178c6", "var(--accent)"]);
    expect(tileColors(undefined)).toEqual(["var(--accent)", "var(--fx-2)"]);
    expect(initialOf("_my-tool")).toBe("M");
    expect(initialOf("ñandu")).toBe("Ñ");
    expect(initialOf("--")).toBe("?");
  });
});
