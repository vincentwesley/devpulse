import { describe, expect, it } from "vitest";
import { sortFilter } from "../../src/web/hubutil";
import { TIERS, tierOf, tierRank } from "../../src/web/tiers";
import { HIDDEN_REPOS } from "../../src/worker/config";
import { isHidden } from "../../src/worker/lib/github-parse";
import type { Project } from "../../src/web/api";

const P = (name: string, o: Partial<Project> = {}) => ({ repo: `vincentwesley/${name}`, name, up: null, stars: 0, language: null, pushedAt: null, featured: false, ...o }) as Project;

describe("showcase tiers", () => {
  it("looks up owner/name or name, any case", () => {
    expect(tierOf("vincentwesley/MetaLensVGC")).toEqual({ tier: 2 });
    expect(tierOf("Glass-Compiler")).toEqual({ tier: 3, order: 1 });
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
  it("Hidden: composition-coach is never listed", () => {
    expect(HIDDEN_REPOS).toContain("composition-coach");
    expect(isHidden("vincentwesley/composition-coach")).toBe(true);
    expect(tierOf("composition-coach")).toBeUndefined();
  });
});
