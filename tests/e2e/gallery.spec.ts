import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import commits from "./fixtures/commits.json" with { type: "json" };
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import projects from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// Gallery (?view=gallery): the filtered list as large cards with a cover, one line, Live and Repo. And no bare letter where a cover is missing.
test.use({ serviceWorkers: "block" });
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const bodies: Record<string, unknown> = { projects, heatmap, commits, posts, stats, languages, status };
const open = async (page: Page, path = "/") => {
  await page.route("**/api/*", (r) => r.fulfill({ json: bodies[new URL(r.request().url()).pathname.split("/").pop()!] }));
  await page.route("**/img/*", (r) => (r.request().url().includes("/img/alpha") ? r.fulfill({ contentType: "image/png", body: PNG }) : r.fulfill({ status: 404, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 21" width="40" height="21"/>' })));
  await page.goto(path);
  await expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
};
const viewBtn = (page: Page, name: string) => page.locator("#ledger").getByRole("group", { name: "View as" }).getByRole("button", { name, exact: true });
const cards = (page: Page) => page.locator("#ledger .gl-card");
const settled = (page: Page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity));

test("one card per project: cover, one line, Live and Repo; the address keeps the view and the filters apply", async ({ page }) => {
  await open(page);
  await viewBtn(page, "Gallery").click();
  await expect(page).toHaveURL(/\?view=gallery$/);
  await expect(cards(page)).toHaveCount(4);
  await expect(page.locator("#ledger .lg-table")).toBeHidden();
  const alpha = cards(page).filter({ hasText: "Alpha" });
  await expect(alpha.locator("img")).toHaveAttribute("src", /^\/img\/alpha\?v=/);
  await expect(alpha.locator("img")).toHaveAttribute("loading", "lazy");
  await expect(alpha).toContainText("Alpha ships tiny tools fast");
  await expect(alpha).toContainText("Building");
  await expect(alpha.getByRole("link", { name: "Live: Alpha" })).toHaveAttribute("href", "https://alpha.example.com");
  await expect(alpha.getByRole("link", { name: "Repo: Alpha" })).toHaveAttribute("href", "https://github.com/vincentwesley/alpha");
  await expect(alpha.getByRole("link", { name: "Repo: Alpha" })).toHaveAttribute("rel", "noopener noreferrer");
  await expect(cards(page).filter({ hasText: "NoSite" }).getByRole("link", { name: /^Live/ })).toHaveCount(0); // no live site, no button

  await page.getByRole("searchbox", { name: "Search projects" }).fill("tiny");
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).locator("mark.hl")).toHaveText(["tiny"]);
  await page.getByRole("searchbox", { name: "Search projects" }).fill("zzz");
  await expect(page.locator("#ledger .lg-none")).toHaveText("no projects match");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(cards(page)).toHaveCount(4);
  await expect(viewBtn(page, "Gallery")).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(cards(page)).toHaveCount(4);
});

test("a project without a picture, or whose picture is gone, gets its name drawn on its colours, never one letter", async ({ page }) => {
  await open(page, "/?view=gallery");
  for (const c of await cards(page).all()) await c.scrollIntoViewIfNeeded();
  const beta = cards(page).filter({ hasText: "Beta" }); // its cover answers 404
  await expect(beta.locator(".art .art__name")).toHaveText("Beta <b>x</b>");
  await expect(beta.locator("img")).toHaveCount(0);
  await expect(beta.locator(".art__bars rect")).toHaveCount(26);
  const gamma = cards(page).filter({ hasText: "Gamma" }); // no cover, no history
  await expect(gamma.locator(".art__name")).toHaveText("Gamma");
  await expect(gamma.locator(".art__bars")).toHaveCount(0);
  await expect(gamma.locator(".art")).toHaveAttribute("aria-hidden", "true");
  await page.goto("/p/Gamma"); // the project page draws the same cover
  await expect(page.locator(".sc-media--lg .art__name")).toHaveText("Gamma");
});

test("a click anywhere on a card opens the project; its buttons don't; j and Enter work too", async ({ page }) => {
  await open(page, "/?view=gallery");
  const nosite = cards(page).filter({ hasText: "NoSite" });
  const repo = nosite.getByRole("link", { name: "Repo: NoSite" });
  await repo.evaluate((a) => a.addEventListener("click", (e) => { e.preventDefault(); a.dataset.hit = "1"; })); // no real tab here
  await repo.click();
  await expect(repo).toHaveAttribute("data-hit", "1"); // the button is on top of the card's own link
  await expect(page.locator("#detail-pane")).toBeHidden();
  await nosite.click({ position: { x: 24, y: 24 } }); // on the cover
  await expect(page.locator("#detail-pane .dt-title")).toHaveText("NoSite");
  await expect(nosite).toHaveAttribute("data-sel", "");
  await page.keyboard.press("Escape");
  await expect(page.locator("#detail-pane")).toBeHidden();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press("j");
  await expect(cards(page).first().locator("a.lg-name")).toBeFocused();
});

test("By series puts a heading above each group", async ({ page }) => {
  await open(page, "/?view=gallery&group=series");
  await expect(page.locator(".gl-sec h3")).toHaveText(["No series yet4"]);
  await expect(cards(page)).toHaveCount(4);
});

test("covers coming in never move the page", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page, "/?view=gallery");
  await page.evaluate(() => {
    (window as { cls?: number }).cls = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries() as (PerformanceEntry & { value: number })[]) (window as { cls?: number }).cls! += e.value; }).observe({ type: "layout-shift" });
  });
  for (const c of await cards(page).all()) { await c.scrollIntoViewIfNeeded(); await page.waitForTimeout(80); }
  expect(await page.evaluate(() => (window as { cls?: number }).cls)).toBeLessThan(0.01);
});

test("if the gallery's file doesn't come, the page says so, and the list still works", async ({ page }) => {
  await page.route("**/assets/gallery-*.js", (r) => r.abort());
  await open(page);
  await expect(page.locator("#offline")).toBeHidden(); // fetched ahead in the background: no note about something nobody opened
  await viewBtn(page, "Gallery").click();
  await expect(page.locator("#offline")).toContainText("A part of this page didn't load");
  await viewBtn(page, "List").click();
  await expect(page.locator("#ledger tr.proj")).toHaveCount(4);
});

for (const theme of ["dark", "light"])
  for (const width of [320, 375, 768, 1280])
    test(`gallery at ${width} ${theme}: fits the screen, pictures keep their shape, axe clean`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      if (theme === "light") await page.addInitScript(() => localStorage.setItem("theme", "light"));
      await open(page, "/?view=gallery");
      for (const c of await cards(page).all()) await c.scrollIntoViewIfNeeded();
      await settled(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const box = (await page.locator("#ledger").boundingBox())!;
      for (const c of await cards(page).all()) {
        const r = (await c.boundingBox())!, m = (await c.locator(".sc-media").boundingBox())!;
        expect(r.x + r.width).toBeLessThanOrEqual(box.x + box.width + 1);
        expect(m.width / m.height).toBeCloseTo(40 / 21, 1);
      }
      // the four views stand on one row
      const ys = await page.locator(".lg-views .lg-chip").evaluateAll((bs) => bs.map((b) => Math.round(b.getBoundingClientRect().top)));
      expect(new Set(ys).size).toBe(1);
      expect((await new AxeBuilder({ page }).include("#projects").analyze()).violations).toEqual([]);
    });
