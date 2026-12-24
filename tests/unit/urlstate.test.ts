import { describe, expect, it } from "vitest";
import { DEFAULT_VIEW, parseUrl, toHash, toSearch } from "../../src/web/urlstate";

describe("url state", () => {
  it("parses filters and the dialog hash", () => {
    const s = parseUrl("?q=al&sort=stars&lang=Go&status=up&topic=vite", "#p/Beta%20%3Cb%3Ex%3C%2Fb%3E");
    expect(s).toEqual({ q: "al", sort: "stars", lang: "Go", status: "live", topic: "vite", layout: "list", group: "", p: "Beta <b>x</b>" }); // legacy status=up maps to live
    expect(parseUrl("?status=down", "").status).toBe("failing");
    expect(parseUrl("?status=wip&sort=uptime", "")).toMatchObject({ status: "wip", sort: "uptime" });
  });
  it("falls back on junk", () => {
    expect(parseUrl("?sort=zzz&status=nope", "#p/%E0%A4%A")).toMatchObject({ sort: "showcase", status: "all", p: "" });
    expect(parseUrl("", "#projects").p).toBe("");
  });
  it("round-trips and omits defaults", () => {
    expect(toSearch({ q: "", sort: "showcase", lang: "", status: "all", topic: "", layout: "list", group: "" })).toBe("");
    expect(toSearch({ q: "", sort: "active", lang: "", status: "all", topic: "", layout: "list", group: "" })).toBe("?sort=active"); // Last push is no longer the default
    const v = { q: "a b", sort: "name" as const, lang: "C++", status: "failing" as const, topic: "x", layout: "timeline" as const, group: "" as const };
    const { p, ...back } = parseUrl(toSearch(v), toHash("My App"));
    expect(back).toEqual(v);
    expect(p).toBe("My App");
    expect(toHash("")).toBe("");
  });
  it("reads ?view= for the board and timeline, list otherwise", () => {
    expect(parseUrl("?view=board", "").layout).toBe("board");
    expect(parseUrl("?view=timeline&q=x", "").layout).toBe("timeline");
    expect(parseUrl("?view=list", "").layout).toBe("list");
    expect(parseUrl("?view=<script>", "").layout).toBe("list");
    expect(toSearch({ q: "", sort: "showcase", lang: "", status: "all", topic: "", layout: "board", group: "" })).toBe("?view=board");
  });
  it("keeps the grouping, and ignores one it doesn't know", () => {
    expect(parseUrl("?view=board&group=series", "")).toMatchObject({ layout: "board", group: "series" });
    expect(parseUrl("?group=stage", "").group).toBe("");
    expect(toSearch({ ...DEFAULT_VIEW, group: "series" })).toBe("?group=series");
  });
});
