import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

// Size budget for what the hub loads up front (the e2e web server builds dist/ first). Lazy chunks (palette, detail,
// motion) aren't counted: they load after first paint. Measured 21 Dec 2026: JS 31.6 KB, CSS 11.7 KB gzipped.
// Raise a budget only on purpose, and say why in the PR.
const BUDGET_KB = { js: 40, css: 15 };

test("initial JS and CSS stay inside the size budget (gzip)", () => {
  const dist = join(process.cwd(), "dist");
  const html = readFileSync(join(dist, "index.html"), "utf8");
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(js|css))"/g)].map((m) => ({ path: m[1], kind: m[2] as "js" | "css" }));
  expect(assets.some((a) => a.kind === "js")).toBe(true);
  for (const kind of ["js", "css"] as const) {
    const kb = assets.filter((a) => a.kind === kind)
      .reduce((n, a) => n + gzipSync(readFileSync(join(dist, a.path))).length, 0) / 1024;
    expect(kb, `${kind}: ${kb.toFixed(1)} KB gzipped`).toBeLessThanOrEqual(BUDGET_KB[kind]);
  }
});
