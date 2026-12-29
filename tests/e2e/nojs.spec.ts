import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { injectNoJs, noJsList, type NoJsRow } from "../../src/worker/routes/page";
import projects from "./fixtures/projects.json" with { type: "json" };
import commits from "./fixtures/commits.json" with { type: "json" };
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// JavaScript off (Inbox 333): the Worker writes the project list into the page's <noscript> (routes/page.ts). The preview server
// here has no Worker, so the test serves the built page with that same function's output in it.
type P = { name: string; repo?: string; tagline?: string | null; description?: string | null; stage?: string | null; url?: string | null; pushedAt?: string | null };
const rows: NoJsRow[] = (projects as P[]).map((p) => ({ repo: p.repo ?? `vincentwesley/${p.name}`, name: p.name, tagline: p.tagline ?? null, description: p.description ?? null, stage: p.stage ?? null, url: p.url ?? null, pushed_at: p.pushedAt ?? null }));
const page$ = (inner: string) => injectNoJs(readFileSync("dist/index.html", "utf8"), () => inner);

test.describe("JavaScript off", () => {
  test.use({ javaScriptEnabled: false, serviceWorkers: "block" });
  for (const width of [390, 1280]) {
    test(`hub at ${width}: every project and its links are there and readable, no placeholders, axe clean`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.route("**/", (r) => (r.request().resourceType() === "document" ? r.fulfill({ contentType: "text/html", body: page$(noJsList(rows)) }) : r.continue()));
      await page.goto("/");
      const items = page.locator(".nojs-list li");
      await expect(items).toHaveCount(rows.length);
      for (const r of rows) await expect(page.locator(`.nojs-list a[href="/p/${encodeURIComponent(r.name)}"]`)).toBeVisible();
      await expect(page.locator(".nojs-note")).toBeVisible();
      await expect(page.locator("#ledger")).toBeHidden(); // the endless skeleton would read as "still loading"
      await expect(page.locator(".skel:visible")).toHaveCount(0);
      for (const li of await items.all()) expect((await li.boundingBox())!.x + (await li.boundingBox())!.width).toBeLessThanOrEqual(width); // nothing runs off the side
    });
  }
  test("a project page shows that project with its links", async ({ page }) => {
    const one = rows[0];
    await page.route(`**/p/${one.name}`, (r) => r.fulfill({ contentType: "text/html", body: page$(noJsList([one], true)) }));
    await page.goto(`/p/${one.name}`);
    await expect(page.locator(".nojs-list strong")).toHaveText(one.name);
    await expect(page.locator(".nojs-list a", { hasText: "Code on GitHub" })).toHaveAttribute("href", `https://github.com/${one.repo}`);
  });
});

// axe needs scripts, so it reads the same markup and styles with the <noscript> wrapper turned into a plain block and the
// page's own scripts left out: what a visitor with JavaScript off sees.
test.describe("JavaScript off, checked by axe", () => {
  test.use({ serviceWorkers: "block" });
  for (const width of [390, 1280]) {
    test(`hub at ${width}: axe clean`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const html = page$(noJsList(rows)).replace(/<script\b[\s\S]*?<\/script>/g, "").replace("<noscript>", '<div class="nojs">').replace("</noscript>", "</div>");
      await page.route("**/", (r) => (r.request().resourceType() === "document" ? r.fulfill({ contentType: "text/html", body: html }) : r.continue()));
      await page.goto("/");
      await expect(page.locator(".nojs-list li")).toHaveCount(rows.length);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze()).violations).toEqual([]);
    });
  }
});

test.describe("slow network", () => {
  test.use({ serviceWorkers: "block" });
  test("on a throttled 3G profile the list arrives, with placeholders holding its place until then", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "network throttling is a Chromium DevTools feature");
    const bodies: Record<string, unknown> = { projects, heatmap, commits, posts, stats, languages, status };
    await page.route("**/api/*", async (r) => { await new Promise((ok) => setTimeout(ok, 400)); return r.fulfill({ json: bodies[new URL(r.request().url()).pathname.split("/").pop()!] ?? [] }); });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 400, downloadThroughput: (400 * 1024) / 8, uploadThroughput: (400 * 1024) / 8 });
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto("/", { waitUntil: "commit" });
    await expect(page.locator("#ledger .skel")).toBeVisible({ timeout: 30_000 }); // the page draws its frame before the data
    await expect(page.locator(".proj").first()).toBeVisible({ timeout: 60_000 });
  });
});
