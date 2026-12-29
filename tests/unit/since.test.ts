import { describe, expect, it } from "vitest";
import type { Project } from "../../src/web/api";
import { ago, changesSince, GAP_MS, nextVisit, parseVisit, sinceText } from "../../src/web/since";

const P = (name: string, pushedAt: string | null, rel: string | null = null) => ({ name, pushedAt, release: rel ? { tag: "v1", at: rel } : null }) as unknown as Project;
const NOW = Date.parse("2026-12-23T12:00:00Z");

describe("since your last visit", () => {
  it("parseVisit keeps only well-formed values", () => {
    expect(parseVisit(null)).toBeNull();
    expect(parseVisit("not json")).toBeNull();
    expect(parseVisit('{"at":"nope","base":null}')).toBeNull();
    expect(parseVisit('{"at":"2026-12-01T00:00:00Z","base":5}')).toBeNull();
    expect(parseVisit('"2026-12-01"')).toBeNull();
    expect(parseVisit('{"at":"2026-12-01T00:00:00Z","base":null}')).toEqual({ at: "2026-12-01T00:00:00Z", base: null });
  });

  it("nextVisit starts a new visit after 30 quiet minutes and keeps the baseline within one", () => {
    expect(nextVisit(null, NOW)).toEqual({ base: null, at: new Date(NOW).toISOString() });
    const prev = { base: "2026-12-20T00:00:00Z", at: new Date(NOW - GAP_MS - 1000).toISOString() };
    expect(nextVisit(prev, NOW).base).toBe(prev.at); // new visit: last visit's time
    const recent = { base: "2026-12-20T00:00:00Z", at: new Date(NOW - 60_000).toISOString() };
    expect(nextVisit(recent, NOW).base).toBe(recent.base); // same visit (a refresh)
    const future = { base: "2026-12-20T00:00:00Z", at: new Date(NOW + 3_600_000).toISOString() };
    expect(nextVisit(future, NOW).base).toBe(future.base); // clock went back
  });

  it("changesSince lists pushes and releases after the baseline", () => {
    const ps = [P("a", "2026-12-22T00:00:00Z"), P("b", "2026-12-01T00:00:00Z", "2026-12-22T00:00:00Z"), P("c", "2026-12-01T00:00:00Z"), P("d", null)];
    expect(changesSince(ps, null)).toBeNull();
    const s = changesSince(ps, "2026-12-21T00:00:00Z")!;
    expect(s.pushed).toEqual(["a"]);
    expect(s.released).toEqual(["b"]);
    expect([...s.names]).toEqual(["a", "b"]);
  });

  it("ago uses whole words that read inside a sentence", () => {
    const t = (sec: number) => ago(new Date(NOW - sec * 1000).toISOString(), NOW);
    expect(t(10)).toBe("just now");
    expect(t(45 * 60)).toBe("45 minutes ago");
    expect(t(3600)).toBe("1 hour ago");
    expect(t(40 * 86_400)).toBe("1 month ago");
    expect(t(800 * 86_400)).toBe("2 years ago");
    expect(ago(new Date(NOW + 5000).toISOString(), NOW)).toBe("just now");
  });

  it("sinceText reads as one plain sentence", () => {
    const base = new Date(NOW - 2 * 86_400_000).toISOString();
    expect(sinceText({ base, pushed: [], released: [], names: new Set() }, NOW)).toBe("Nothing new since your last visit 2 days ago.");
    expect(sinceText({ base, pushed: ["a", "b"], released: [], names: new Set(["a", "b"]) }, NOW)).toBe("Since your last visit 2 days ago: 2 projects got new commits.");
    expect(sinceText({ base, pushed: ["a"], released: ["b"], names: new Set(["a", "b"]) }, NOW)).toBe("Since your last visit 2 days ago: 1 project got new commits and b has a new release.");
    expect(sinceText({ base, pushed: [], released: ["a", "b"], names: new Set(["a", "b"]) }, NOW)).toBe("Since your last visit 2 days ago: 2 projects have a new release.");
  });
});
