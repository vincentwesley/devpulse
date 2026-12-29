import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import base from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };

// "By series": related projects sit together in the list, board and timeline, and can be picked in the activity feed.
test.use({ serviceWorkers: "block" });
const NAMES = ["mosspdf", "black-hole", "little-sql", "editelier", "earth-through-time", "something-new"];
const projects = NAMES.map((name, i) => ({ ...base[0], name, repo: `vincentwesley/${name}`, url: null, tagline: `About ${name}`, pushedAt: `2026-10-1${i}T10:00:00Z`, cover: null }));
const commits = ["black-hole", "earth-through-time", "mosspdf"].map((n, i) => ({ repo: `vincentwesley/${n}`, sha: `abc000${i}`, message: `Work on ${n}`, author: "vin", ts: `2026-10-1${i}T10:00:00Z`, url: `https://github.com/vincentwesley/${n}/commit/${i}` }));
const bodies: Record<string, unknown> = { projects, heatmap, commits, posts, stats, languages, status: { sites: [], incidents: [] } };
const open = async (page: Page, path = "/") => {
  await page.route("**/api/*", (r) => r.fulfill({ json: bodies[new URL(r.request().url()).pathname.split("/").pop()!] }));
  await page.goto(path);
  await expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
};
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const settled = (page: Page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity));

for (const width of [320, 1280]) {
  test(`by series at ${width} px: list, board and timeline, by keyboard, kept in the address, axe clean`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    const ledger = page.locator("#ledger"), btn = ledger.getByRole("button", { name: "By series" });
    await expect(btn).toHaveAttribute("aria-pressed", "false");
    await expect(ledger.locator("a.lg-name").first()).toHaveText("editelier"); // same tier: the newest push first
    await btn.focus();
    await page.keyboard.press("Enter");
    await expect(btn).toHaveAttribute("aria-pressed", "true");
    await expect(btn).toBeFocused();
    await expect(page).toHaveURL(/\?group=series$/);
    await expect(ledger.locator(".lg-gh")).toHaveText(["Local-First Tools2", "Cosmos2", "Proven by Tests1", "No series yet1"]);
    await expect(ledger.locator("a.lg-name")).toHaveText(["editelier", "mosspdf", "earth-through-time", "black-hole", "little-sql", "something-new"]);
    expect(await fits(page)).toBe(true);
    await settled(page);
    expect((await new AxeBuilder({ page }).include("#ledger").analyze()).violations).toEqual([]);

    // j steps over the headings, from project to project
    await ledger.locator("a.lg-name").nth(1).focus();
    await page.keyboard.press("j");
    await expect(ledger.locator("a.lg-name", { hasText: "earth-through-time" })).toBeFocused();

    for (const view of ["Board", "Timeline"]) {
      await ledger.getByRole("group", { name: "View as" }).getByRole("button", { name: view, exact: true }).click();
      await expect(ledger.locator(".lg-alt h3")).toHaveText(["Local-First Tools2", "Cosmos2", "Proven by Tests1", "No series yet1"]);
      expect(await fits(page)).toBe(true);
      await settled(page);
      expect((await new AxeBuilder({ page }).include("#ledger").analyze()).violations).toEqual([]);
    }
    await expect(page).toHaveURL(/\?view=timeline&group=series$/);
    await ledger.getByRole("searchbox").fill("earth");
    await expect(ledger.locator(".lg-alt h3")).toHaveText(["Cosmos1"]);
    await ledger.getByRole("button", { name: "Clear filters" }).click();
    await expect(btn).toHaveAttribute("aria-pressed", "true"); // clearing filters keeps the grouping
    await btn.click();
    await expect(ledger.locator(".lg-alt h3")).toHaveCount(0);
    await expect(page).toHaveURL(/\?view=timeline$/);
  });
}

test("a shared address opens grouped, and Next on a project page follows the grouped order", async ({ page }) => {
  await open(page, "/?group=series");
  await expect(page.locator("#ledger .lg-gh").first()).toContainText("Local-First Tools");
  await page.locator("#ledger a.lg-name", { hasText: "mosspdf" }).click();
  await expect(page.locator("#detail-pane")).toContainText("earth-through-time"); // the next one in the grouped list
});

test("the activity feed can show one series", async ({ page }) => {
  await open(page);
  const pick = page.locator("#act-pick"), feed = page.locator("#activity");
  await expect(pick.locator("optgroup[label='Series'] option")).toHaveText(["Cosmos (2)"]);
  await pick.selectOption("series:Cosmos");
  await expect(feed.locator(".act__msg")).toHaveText(["Work on earth-through-time", "Work on black-hole"]);
  await expect(feed.locator(".act-count")).toHaveText("2 of 3");
  await pick.selectOption("mosspdf");
  await expect(feed.locator(".act__msg")).toHaveText(["Work on mosspdf"]);
});
