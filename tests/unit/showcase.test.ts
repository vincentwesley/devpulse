import { describe, expect, it } from "vitest";
import type { Project } from "../../src/web/api";
import { skyline } from "../../src/web/art";
import { readmeBlocks, sortFilter, tileBackground, tileColors } from "../../src/web/hubutil";
import { parseProjectPath, toProjectPath } from "../../src/web/urlstate";

const mk = (name: string, featured: boolean, pushedAt: string | null) => ({ name, featured, pushedAt, stars: 0, topics: [], up: true }) as unknown as Project;

describe("tile helpers", () => {
  it("uses the top two language colours, strict hex only", () => {
    expect(tileColors([{ color: "#3178c6" }, { color: "#00ADD8" }])).toEqual(["#3178c6", "#00ADD8"]);
    expect(tileColors([{ color: "red; background:url(x)" }, { color: null }])).toEqual(["var(--accent)", "var(--accent)"]);
    expect(tileColors([{ color: "#3178c6" }])).toEqual(["#3178c6", "var(--fx-2)"]);
    expect(tileColors([])).toEqual(["var(--accent)", "var(--fx-2)"]);
    expect(tileColors(undefined)[0]).toBe("var(--accent)");
  });
  it("builds a gradient from them", () => {
    expect(tileBackground(["#111111", "#222222"])).toMatch(/^linear-gradient\(135deg, color-mix\(in srgb, #111111 55%.*#222222 30%/);
  });
  it("draws the weeks of work as a skyline: square root, small weeks still seen, nothing from too little", () => {
    const wk = (...n: number[]) => n.map((add, i) => ({ week: i, add, del: 0 }));
    const first = (n: number) => Array(n).fill(0);
    expect(skyline(wk(100, 0, 25, 1))).toEqual([...first(12), 100, 0, 50, 10]); // a young project: its weeks at the right end
    expect(skyline([{ week: 1, add: 5, del: 4 }, { week: 2, add: 1_000_000, del: 0 }])).toEqual([...first(14), 6, 100]);
    expect(skyline(wk(...Array(26).fill(9)))).toEqual(Array(26).fill(100));
    for (const none of [undefined, [], wk(0, 0), wk(0, 7), wk(-3, -4)]) expect(skyline(none)).toEqual([]);
  });
});

describe("readmeBlocks", () => {
  it("splits lines into paragraphs and list items, skipping blanks", () => {
    expect(readmeBlocks("Intro line\n\n- one\n* two\n3. three\n• four\r\nplain")).toEqual([
      { kind: "p", text: "Intro line" },
      { kind: "li", text: "one" },
      { kind: "li", text: "two" },
      { kind: "li", text: "three" },
      { kind: "li", text: "four" },
      { kind: "p", text: "plain" },
    ]);
  });
  it("keeps markup as inert text and handles empty input and the cap", () => {
    expect(readmeBlocks("<img src=x onerror=alert(1)>")).toEqual([{ kind: "p", text: "<img src=x onerror=alert(1)>" }]);
    expect(readmeBlocks(null)).toEqual([]);
    expect(readmeBlocks("-dash")).toEqual([{ kind: "p", text: "-dash" }]);
    expect(readmeBlocks("a\nb\nc", 2)).toHaveLength(2);
  });
});

describe("project path", () => {
  it("parses and round-trips /p/<name>", () => {
    expect(parseProjectPath("/p/Alpha")).toBe("Alpha");
    expect(parseProjectPath("/p/Alpha/")).toBe("Alpha");
    expect(parseProjectPath(toProjectPath("Beta <b>x</b>"))).toBe("Beta <b>x</b>");
    expect(toProjectPath("a b")).toBe("/p/a%20b");
  });
  it("rejects everything else", () => {
    for (const p of ["/", "/p", "/p/", "/p/a/b", "/x/p/a", "/p/%E0%A4%A"]) expect(parseProjectPath(p), p).toBeNull();
  });
});

describe("featured sorts first under the default sort", () => {
  const ps = [mk("new", false, "2026-10-20T00:00:00Z"), mk("old-featured", true, "2026-01-01T00:00:00Z"), mk("legacy", false, null)];
  it("default sort", () => expect(sortFilter(ps, "showcase", "", "all").map((p) => p.name)).toEqual(["old-featured", "new", "legacy"]));
  it("last push ignores it", () => expect(sortFilter(ps, "active", "", "all").map((p) => p.name)).toEqual(["new", "old-featured", "legacy"]));
  it("other sorts ignore it", () => expect(sortFilter(ps, "name", "", "all").map((p) => p.name)).toEqual(["legacy", "new", "old-featured"]));
});
