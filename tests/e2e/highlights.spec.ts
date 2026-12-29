import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import base from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };

// "Highlights": one button beside All that keeps only the Lead and Strong projects (tiers.ts). The tier names never show.
test.use({ serviceWorkers: "block" });
const NAMES = ["mosspdf", "editelier", "metalensvgc", "little-sql", "black-hole", "something-new"];
const projects = NAMES.map((name, i) => ({ ...base[0], name, repo: `vincentwesley/${name}`, url: null, tagline: `About ${name}`, pushedAt: `2026-10-1${i}T10:00:00Z`, cover: null }));
const bodies: Record<string, unknown> = { projects, heatmap, commits: [], posts, stats, languages, status: { sites: [], incidents: [] } };
const open = async (page: Page, path = "/") => {
  await page.route("**/api/*", (r) => r.fulfill({ json: bodies[new URL(r.request().url()).pathname.split("/").pop()!] }));
  await page.goto(path);
  await expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
};
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const settled = (page: Page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity));
const HIGHLIGHTS = ["editelier", "mosspdf", "metalensvgc"]; // Lead first (newest push first within a tier), then Strong

for (const width of [320, 768, 1280]) {
  test(`highlights at ${width} px: beside All, by keyboard, kept in the address, no tier names, axe clean`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    const ledger = page.locator("#ledger"), show = ledger.getByRole("group", { name: "Show" });
    const btn = show.getByRole("button", { name: /^Highlights/ });
    await expect(show.getByRole("button")).toHaveText([/^All/, /^Highlights/, /^Live/, /^Failing/, /^WIP/]);
    await expect(btn).toHaveAttribute("aria-pressed", "false");
    await expect(btn).toHaveText("Highlights 3");
    await expect(ledger.locator("a.lg-name")).toHaveCount(6);
    await btn.focus();
    await page.keyboard.press("Enter");
    await expect(btn).toHaveAttribute("aria-pressed", "true");
    await expect(btn).toBeFocused();
    await expect(show.getByRole("button", { name: /^All/ })).toHaveAttribute("aria-pressed", "true"); // a filter on top of the status chips
    await expect(page).toHaveURL(/\?highlights=1$/);
    await expect(ledger.locator("a.lg-name")).toHaveText(HIGHLIGHTS);
    await expect(ledger.locator(".lg-count")).toHaveText("3 of 6 projects");
    await expect(ledger).not.toContainText(/\b(Lead|Strong|Middle|Tier)\b/);
    expect(await fits(page)).toBe(true);
    await settled(page);
    expect((await new AxeBuilder({ page }).include("#ledger").analyze()).violations).toEqual([]);
    await page.keyboard.press("Space");
    await expect(btn).toHaveAttribute("aria-pressed", "false");
    await expect(ledger.locator("a.lg-name")).toHaveCount(6);
    await expect(page).not.toHaveURL(/highlights/);
  });
}

test("a shared address opens on Highlights; it works with search, the board and Clear filters", async ({ page }) => {
  await open(page, "/?highlights=1");
  const ledger = page.locator("#ledger"), btn = ledger.getByRole("button", { name: /^Highlights/ });
  await expect(btn).toHaveAttribute("aria-pressed", "true");
  await expect(ledger.locator("a.lg-name")).toHaveText(HIGHLIGHTS);
  await ledger.getByRole("searchbox").fill("moss");
  await expect(ledger.locator("a.lg-name")).toHaveText(["mosspdf"]);
  await expect(btn).toHaveText("Highlights 1");
  await ledger.getByRole("searchbox").fill("little");
  await expect(ledger.locator(".lg-none")).toHaveText("no projects match");
  await ledger.getByRole("searchbox").fill("");
  await ledger.getByRole("group", { name: "View as" }).getByRole("button", { name: "Board", exact: true }).click();
  await expect(page).toHaveURL(/\?highlights=1&view=board$/);
  await expect(ledger.locator(".lg-alt .vw-item")).toHaveCount(3);
  await ledger.getByRole("button", { name: "Clear filters" }).click();
  await expect(btn).toHaveAttribute("aria-pressed", "false");
  await expect(ledger.locator(".lg-alt .vw-item")).toHaveCount(6);
  await expect(page).toHaveURL(/\?view=board$/);
});
