import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

// "Type to search…" once reached the page as "searchâ€¦": a file saved with the wrong encoding. Every text file the site
// is built from is checked for that kind of garbling.
it("no text the site is built from is garbled (UTF-8 read as something else)", () => {
  const files = ["index.html", ...readdirSync("src", { recursive: true, encoding: "utf8" }).map((f) => `src/${f}`), ...readdirSync("public", { encoding: "utf8" }).map((f) => `public/${f}`)]
    .filter((f) => /\.(ts|js|css|html|txt|json|svg|webmanifest)$/.test(f));
  expect(files.length).toBeGreaterThan(60);
  expect(files.filter((f) => /\u00e2[\u20ac\u0080\u201a]|\u00c3[\u0080-\u00bf]|\u00c2[\u00a0-\u00bf]|\ufffd/.test(readFileSync(f, "utf8")))).toEqual([]);
});
