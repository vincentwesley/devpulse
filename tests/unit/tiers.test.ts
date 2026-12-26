import { describe, expect, it } from "vitest";
import { sortFilter } from "../../src/web/hubutil";
import { isHighlight, TIERS, tierOf, tierRank } from "../../src/web/tiers";
import { HIDDEN_TAGS } from "../../src/worker/config";
import { isHidden, nameTag } from "../../src/worker/lib/github-parse";
import type { Project } from "../../src/web/api";
import { feedItems, feedSeries } from "../../src/web/activity";
import { groupBySeries } from "../../src/web/views";

const P = (name: string, o: Partial<Project> = {}) => ({ repo: `vincentwesley/${name}`, name, up: null, stars: 0, language: null, pushedAt: null, featured: false, ...o }) as Project;

describe("showcase tiers", () => {
  it("looks up owner/name or name, any case", () => {
    expect(tierOf("vincentwesley/MetaLensVGC")).toEqual({ tier: 2, series: "MetaLens" });
    expect(tierOf("Glass-Compiler")).toEqual({ tier: 3, order: 1, series: "How It Works" });
    expect(tierOf("nope")).toBeUndefined();
    expect(tierRank("nope")[0]).toBe(5);
    expect(tierOf(undefined)).toBeUndefined();
    expect(tierOf("constructor")).toBeUndefined(); // no prototype keys
  });
  it("keys are bare lower-case names with a valid tier", () => {
    for (const [k, v] of Object.entries(TIERS)) {
      expect(k).toBe(k.toLowerCase());
      expect(k).not.toContain("/");
      expect([1, 2, 3, 4]).toContain(v.tier);
      if (v.order !== undefined) expect(Number.isInteger(v.order) && v.order >= 1).toBe(true);
    }
  });
  it("default order: tier, tier order, featured, newest push; untiered last", () => {
    const ps = [
      P("lenia-atlas", { pushedAt: "2026-12-22T00:00:00Z" }), // Back, newest push
      P("bus-board", { pushedAt: "2026-12-01T00:00:00Z" }), // Middle, order 2
      P("unlisted", { featured: true, pushedAt: "2026-12-22T00:00:00Z" }), // no tier: last even when featured
      P("black-hole", { pushedAt: "2026-12-20T00:00:00Z" }), // Middle, no order
      P("glass-compiler", { pushedAt: "2026-11-01T00:00:00Z" }), // Middle, order 1
      P("safe-regex", { pushedAt: "2026-10-01T00:00:00Z" }), // Back, order 1
      P("metalensvgc"), // Strong
      P("mosspdf"), // Lead
      P("sdf-forge", { pushedAt: "2026-12-21T00:00:00Z" }), // Middle, no order, newer than black-hole
    ];
    expect(sortFilter(ps, "showcase", "", "all").map((p) => p.name)).toEqual([
      "mosspdf", "metalensvgc", "glass-compiler", "bus-board", "sdf-forge", "black-hole", "safe-regex", "lenia-atlas", "unlisted",
    ]);
    expect(sortFilter(ps, "active", "", "all").map((p) => p.name).slice(0, 3)).toEqual(["lenia-atlas", "unlisted", "sdf-forge"]); // Last push keeps its plain meaning
  });
  it("a project hidden by tag is never listed, and no tiered project shares a tag", () => {
    const tags = [nameTag("quiet-project")];
    expect(isHidden("vincentwesley/Quiet-Project", [], tags)).toBe(true);
    expect(isHidden("vincentwesley/loud-project", [], tags)).toBe(false);
    expect(HIDDEN_TAGS.every((t) => /^[0-9a-f]{8}$/.test(t))).toBe(true);
    for (const name of Object.keys(TIERS)) expect(isHidden(name), name).toBe(false);
  });
  it("groups by series where each one's first project stands; no series comes last, and nothing is lost", () => {
    const ps = ["mosspdf", "black-hole", "unlisted", "editelier", "earth-through-time", "constructor"].map((n) => P(n));
    const g = groupBySeries(ps);
    expect(g.map((x) => [x.label, x.key, x.items.map((p) => p.name)])).toEqual([
      ["Local-First Tools", "series-local-first-tools", ["mosspdf", "editelier"]],
      ["Cosmos", "series-cosmos", ["black-hole", "earth-through-time"]],
      ["No series yet", "series-none", ["unlisted", "constructor"]],
    ]);
    expect(groupBySeries([])).toEqual([]);
  });
  it("every tiered project has a series, and the feed offers only the ones with two projects or more in it", () => {
    for (const [k, v] of Object.entries(TIERS)) expect(v.series, k).toMatch(/^[A-Z][A-Za-z&\- ]{2,29}$/);
    const c = (n: string, i: number) => ({ repo: `vincentwesley/${n}`, sha: `${n}${i}`, message: "x", ts: `2026-12-2${i}T00:00:00Z`, url: "https://github.com/x", author: "v" });
    const cs = [c("black-hole", 1), c("earth-through-time", 2), c("mosspdf", 3), c("mosspdf", 4)];
    expect(feedSeries(feedItems(cs as never, ["black-hole", "earth-through-time", "mosspdf", "editelier"].map((n) => P(n))))).toEqual([["Cosmos", new Set(["earth-through-time", "black-hole"])]]);
  });
  it("Highlights are the Lead and Strong projects only, by repo or name in any case", () => {
    expect(isHighlight("mosspdf")).toBe(true);
    expect(isHighlight("vincentwesley/DevPulse")).toBe(true);
    expect(isHighlight("little-sql")).toBe(false); // Middle
    expect(isHighlight("lenia-atlas")).toBe(false); // Back
    expect(isHighlight("unlisted")).toBe(false);
    expect(isHighlight("constructor")).toBe(false);
    expect(isHighlight(null)).toBe(false);
    const hl = Object.keys(TIERS).filter((k) => isHighlight(k));
    expect(hl.length).toBeGreaterThan(0);
    expect(hl.every((k) => TIERS[k].tier <= 2)).toBe(true);
  });
});
