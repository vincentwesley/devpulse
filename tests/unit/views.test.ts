import { describe, expect, it } from "vitest";
import type { Project } from "../../src/web/api";
import { groupByStage, longDate, spanOf, STAGES, timeAxis } from "../../src/web/views";

const P = (name: string, o: Partial<Project> = {}) => ({ name, repo: `o/${name}`, stage: null, createdAt: null, pushedAt: null, release: null, ...o }) as Project;

describe("board columns", () => {
  it("groups by stage in the order work moves, keeps list order, drops empty columns", () => {
    const cols = groupByStage([P("a", { stage: "Shipped" }), P("b", { stage: "Building" }), P("c"), P("d", { stage: "Shipped" }), P("e", { stage: "Weird" })]);
    expect(cols.map((c) => c.stage)).toEqual(["Building", "Shipped", ""]);
    expect(cols[1].items.map((p) => p.name)).toEqual(["a", "d"]);
    expect(cols[2].items.map((p) => p.name)).toEqual(["c", "e"]); // an unknown stage word joins "No stage yet"
  });
  it("knows every stage the notes reader can give", () => {
    expect(STAGES).toEqual(["Next", "Planning", "Building", "In review", "Shipped", "Paused", ""]);
    expect(groupByStage([])).toEqual([]);
  });
});

describe("timeline", () => {
  const now = Date.parse("2026-12-23T00:00:00Z");
  it("spans creation to last push; a push older than creation keeps creation; bad dates give none", () => {
    expect(spanOf(P("a", { createdAt: "2025-01-01T00:00:00Z", pushedAt: "2026-10-18T10:00:00Z", release: { tag: "v1", at: "2026-10-01T00:00:00Z" } })))
      .toEqual({ start: Date.parse("2025-01-01T00:00:00Z"), end: Date.parse("2026-10-18T10:00:00Z"), release: Date.parse("2026-10-01T00:00:00Z") });
    expect(spanOf(P("b", { createdAt: "2026-05-01T00:00:00Z", pushedAt: "2026-01-01T00:00:00Z" }))!.end).toBe(Date.parse("2026-05-01T00:00:00Z"));
    expect(spanOf(P("c", { createdAt: "2026-05-01T00:00:00Z", release: { tag: "v0", at: null } }))!.release).toBeNull();
    expect(spanOf(P("d"))).toBeNull();
    expect(spanOf(P("e", { createdAt: "nope" }))).toBeNull();
  });
  it("ticks years over a long span, quarters over a short one, all inside the domain", () => {
    const long = timeAxis([{ start: Date.parse("2023-03-10T00:00:00Z"), end: now, release: null }], now);
    expect(long.from).toBe(Date.parse("2023-03-01T00:00:00Z"));
    expect(long.ticks.map((t) => t.label)).toEqual(["2024", "2025", "2026"]);
    const short = timeAxis([{ start: Date.parse("2026-02-14T00:00:00Z"), end: now, release: null }], now);
    expect(short.ticks.map((t) => t.label)).toEqual(["Apr 2026", "Jul 2026", "Oct 2026"]);
    for (const ax of [long, short]) for (const t of ax.ticks) expect(t.at >= ax.from && t.at <= ax.to).toBe(true);
    const jan = timeAxis([{ start: Date.parse("2024-01-01T00:00:00Z"), end: now, release: null }], now);
    expect(jan.ticks[0].label).toBe("2024");
    expect(timeAxis([], now).to).toBe(now); // nothing dated: the last year
  });
  it("writes dates the way GitHub gives them (UTC)", () => {
    expect(longDate(Date.parse("2026-10-18T23:30:00Z"))).toBe("18 Oct 2026");
  });
});
