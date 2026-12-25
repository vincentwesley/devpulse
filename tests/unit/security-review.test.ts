import { describe, expect, it } from "vitest";
import { mapRepos, parseShowcase, siteUrl, type GqlRepo } from "../../src/worker/lib/github-parse";
import { renderBadge, wellFormed, xml } from "../../src/worker/routes/badge";
import { renderCard } from "../../src/worker/routes/card";

// docs/SECURITY-REVIEW.md, 25 Dec 2026: each test here holds one finding fixed.
const node = (o: Partial<GqlRepo> = {}): GqlRepo => ({ nameWithOwner: "o/a", name: "a", isPrivate: false, ...o });

describe("security review 25 Dec 2026", () => {
  it("S1: a cut emoji never makes a card, badge or feed text invalid XML", () => {
    const tagline = "x".repeat(69) + "🙂 and more"; // the card cuts at 70: half of the emoji was left
    const svg = renderCard({ name: "a", description: null, stars: 1, ci_state: null, url: null, tagline }, [], null, null);
    expect(svg).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    expect(svg).toContain("\uFFFD…");
    expect(xml("🙂".slice(0, 1))).toBe("\uFFFD");
    expect(() => encodeURI(wellFormed(`post:https://x.test/${"🙂".slice(1)}`))).not.toThrow();
    expect(wellFormed("ok 🙂")).toBe("ok 🙂"); // whole characters stay
    expect(renderBadge("a", "Building", "ok")).not.toContain("\uFFFD");
  });

  it("S2: a tagline or link label with characters that reorder or hide text is not used", () => {
    const s = parseShowcase(JSON.stringify({ showcase: { tagline: "safe\u202Eevil", links: [{ label: "Docs\u2066x\u2069", url: "https://x.test/" }, { label: "Site", url: "https://y.test/" }] } }));
    expect(s.tagline).toBeNull();
    expect(s.links).toEqual([{ label: "Site", url: "https://y.test/" }]);
    expect(parseShowcase(JSON.stringify({ showcase: { tagline: "Zero\u200Bwidth" } })).tagline).toBeNull();
    expect(parseShowcase(JSON.stringify({ showcase: { tagline: "Plain words, 日本語 and émoji 🙂" } })).tagline).toBe("Plain words, 日本語 and émoji 🙂");
  });

  it("S2: GitHub's description, commit headline and author lose those characters", () => {
    const { pub } = mapRepos([node({
      description: "A tool\u202E that works",
      defaultBranchRef: { target: { history: { totalCount: 1, nodes: [{ oid: "abc", messageHeadline: "Fix\u2067 it", committedDate: "2026-12-01T00:00:00Z", author: { name: "\u202Eme" } }] } } },
    })]);
    expect(pub[0].description).toBe("A tool that works");
    expect(pub[0].commits[0]).toMatchObject({ message: "Fix it", author: "me" });
  });

  it("S3: a non-https Website field is never kept, not even where nothing reads it", () => {
    const { pub } = mapRepos([node({ homepageUrl: "javascript:alert(1)" })]);
    expect(pub[0].homepage).toBeNull();
    expect(siteUrl(pub[0])).toBeNull();
    const withSite = mapRepos([node({ homepageUrl: "http://plain.test", object: { text: JSON.stringify({ showcase: { site: "https://live.test/" } }) } })]);
    expect(withSite.pub[0].homepage).toBe("https://live.test/");
  });
});
