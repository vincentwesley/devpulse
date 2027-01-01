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

// Taking "everything between < and >" out as a tag ate the text between "(includes n < N)" and the next ">" 700 letters later
// (MetaLens VGC), and "/go/<name>" lost its name (Social Hub). Little SQL's wrapped list items stopped at the end of their first line.
describe("README text with < in it, and list items over several lines", () => {
  it("keeps a < that starts no tag, and one in inline code", () => {
    expect(readmeExcerpt('Smaller samples are flagged ("includes n < N"), never hidden.\n\nPages load in <strong>under 1 s</strong> with > 90 points.')).toBe('Smaller samples are flagged ("includes n < N"), never hidden.\n\nPages load in under 1 s with > 90 points.');
    expect(readmeExcerpt("Short links (`/go/<name>`) and a `<b>` tag; <kbd>K</kbd> opens search.")).toBe("Short links (/go/<name>) and a <b> tag; K opens search.");
  });
  it("still takes out real tags, comments and links in angle brackets", () => {
    expect(readmeExcerpt('<p align="center">\n  <img src="a.png" alt="x">\n</p>\n\nOne <!-- not\nthis --> two <a\n href="x">three</a><br/>.')).toBe("One two three.");
  });
  it("joins a list item written over several lines, up to the next item, gap or heading", () => {
    expect(readmeExcerpt("- One long item\n  that goes on\n- Two\n\nA paragraph after\nthe list.\n\n1. First\n## Next")).toBe("- One long item that goes on\n- Two\n\nA paragraph after the list.\n\n- First");
  });
});
