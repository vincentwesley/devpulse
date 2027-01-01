import { describe, expect, it } from "vitest";
import { mapRepos, readmeLead, type GqlRepo } from "../../src/worker/lib/github-parse";
import { tierOf } from "../../src/web/tiers";

// Vin makes a repo from vincentwesley/starters, the first run builds it, and he makes it public. The hub lists every public,
// non-fork, non-archived repo it can read, so the new one must show with no edit to DevPulse or the tracker. Each fixture is
// what the first run leaves (starters CLAUDE.md "First run"): the README's top rewritten for the project, the Status block
// filled in docs/next-session.md, and a root .devpulse.json with the tagline. No GitHub description: that is Vin's setting.
const STARTERS = ["vite-ts", "vite-react", "astro-static", "mv3-extension", "worker-proxy"] as const;
const notes = (s: string) =>
  `> Update at the end of any session that changed state.\n\n## Status\n- Status: Building\n- Updated: 2026-12-25\n- This session: first run, made from the ${s} starter.\n- Next step: the project's first milestone.\n- Waiting on Vin: nothing\n`;
const node = (name: string, files: { dp?: string; readme?: string; notes?: string }, extra: Partial<GqlRepo> = {}): GqlRepo => ({
  nameWithOwner: `vincentwesley/${name}`, name, isPrivate: false, isArchived: false, description: null, homepageUrl: null,
  pushedAt: "2026-12-25T03:00:00Z", createdAt: "2026-12-25T02:00:00Z", primaryLanguage: { name: "TypeScript" },
  object: files.dp ? { text: files.dp } : null, readme: files.readme ? { text: files.readme } : null, notes: files.notes ? { text: files.notes } : null,
  defaultBranchRef: { target: { history: { totalCount: 1, nodes: [{ oid: "a".repeat(40), messageHeadline: "First run", committedDate: "2026-12-25T03:00:00Z" }] } } },
  ...extra,
});

describe("a new public repo from each starter shows on the hub by itself", () => {
  for (const s of STARTERS) {
    it(s, () => {
      const name = `new-${s}`;
      const { pub } = mapRepos([node(name, {
        dp: JSON.stringify({ showcase: { tagline: `A small ${s} project that does one useful thing.` } }),
        readme: `# ${name}\n\nA small ${s} project that does one useful thing, built by Vin's Atelier.\n\n## Run it\n\n\`\`\`bash\nnpm ci\n\`\`\`\n`,
        notes: notes(s),
      })]);
      expect(pub.map((p) => p.name)).toEqual([name]);
      const [p] = pub;
      expect(p.stage).toBe("Building");
      expect(p.stage_updated).toBe("2026-12-25");
      expect(p.showcase.tagline).toBe(`A small ${s} project that does one useful thing.`);
      expect(p.language).toBe("TypeScript");
      expect(p.commits).toHaveLength(1);
      expect(tierOf(name)).toBeUndefined(); // no tier yet: it lists after the tiered projects until Vin gives it one
    });
  }

  it("with none of the files, it still shows: name, language and commits, no stage, no made-up text", () => {
    const { pub } = mapRepos([node("bare-new", {})]);
    expect(pub).toHaveLength(1);
    expect(pub[0]).toMatchObject({ stage: null, stage_updated: null, readme: null, description: null });
    expect(pub[0].showcase).toMatchObject({ tagline: null, image: null, site: null, links: [] });
  });

  it("a README top still holding a template slot is skipped, so starter text never becomes the project's line", () => {
    const readme = "# {{PROJECT}}\n\nAstro static site starter. Fill the `{{ }}` placeholders.\n\nA map of every hawker centre's opening hours.\n";
    const { pub } = mapRepos([node("from-template", { readme, notes: notes("astro-static") })]);
    expect(pub[0].readme).toBe("A map of every hawker centre's opening hours.");
    expect(readmeLead(pub[0].readme)).toBe("A map of every hawker centre's opening hours.");
  });

  it("the template's Status block before its first run gives a stage and no date (YYYY-MM-DD is not a date)", () => {
    const { pub } = mapRepos([node("unfilled", { notes: notes("vite-ts").replace("2026-12-25", "YYYY-MM-DD") })]);
    expect(pub[0].stage).toBe("Building");
    expect(pub[0].stage_updated).toBeNull();
  });
});
