import { describe, expect, it } from "vitest";
import { decodeEntities, readmeExcerpt, readmeLead } from "../../src/worker/lib/github-parse";

// A README written partly in HTML (a profile README's link bar, Greek letters in Lenia Atlas's notes) showed "&nbsp;" and
// "&mu;" as written on the hub: the tags were taken out, their character references weren't.
describe("README text with HTML character references", () => {
  it("shows the characters", () => {
    expect(decodeEntities("centre &mu;, width &sigma; &amp; T &#8212; 3&nbsp;steps &#x2192; done")).toBe("centre μ, width σ & T — 3 steps → done");
    expect(decodeEntities("&unknownname; &#0; &#xD800; &#99999999;")).toBe("&unknownname; &#0; &#xD800; &#99999999;"); // left as written
  });

  it("decodes after the tags are gone, so an escaped tag stays text", () => {
    const md = "<p align=\"center\"><a href=\"https://example.com\">Website</a>&nbsp;· <a href=\"x\">Projects</a>&nbsp;· <a href=\"y\">Résumé</a>&nbsp;· <a href=\"z\">LinkedIn</a></p>\n\nA compiler you can watch work, &lt;b&gt; and all: tokens &rarr; tree &rarr; bytecode.";
    const ex = readmeExcerpt(md)!;
    expect(ex).not.toMatch(/&[a-z]+;/);
    expect(ex).toContain("A compiler you can watch work, <b> and all: tokens → tree → bytecode.");
    // the link bar is a menu, not a sentence about the project: the lead is the next paragraph
    expect(readmeLead(ex)).toBe("A compiler you can watch work, <b> and all: tokens → tree → bytecode.");
  });

  it("still takes a sentence that only has a dot in it as the lead", () => {
    expect(readmeLead("Runs in your browser · no uploads, no account, no tracking at all")).toBe("Runs in your browser · no uploads, no account, no tracking at all");
  });
});
