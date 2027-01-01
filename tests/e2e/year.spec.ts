import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import commits from "./fixtures/commits.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import projects from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// /year: one calendar year from the answers the hub already loads, with a picture to share.
test.use({ serviceWorkers: "block" });
const NOW = "2027-01-02T04:00:00Z"; // the first days of January still show the year that ended
const days = Array.from({ length: 366 }, (_, i) => new Date(Date.UTC(2026, 0, 2) + i * 864e5).toISOString().slice(0, 10)).map((date) => ({ date, count: date.startsWith("2027") ? 99 : date >= "2026-09-14" ? 4 : 0 }));
const named = (projects as { name: string }[]).map((p) => (p.name === "Alpha" ? { ...p, createdAt: "2026-10-01T00:00:00Z" } : { ...p, createdAt: "2024-01-01T00:00:00Z" }));
const bodies: Record<string, unknown> = { projects: named, heatmap: { days }, commits, posts, languages, status, stats: { ...stats, totals: { ...stats.totals, repos: projects.length + 2 } } };
async function open(page: Page, path: string, over: Record<string, unknown> = {}, now = NOW) {
  await page.clock.setFixedTime(new Date(now));
  await page.route("**/api/*", (r) => { const k = new URL(r.request().url()).pathname.split("/").pop()!; return over[k] === null ? r.fulfill({ status: 500, body: "" }) : r.fulfill({ json: { ...bodies, ...over }[k] }); });
  await page.goto(path);
  await expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
}
const year = (page: Page) => page.locator(".yr");

for (const width of [320, 1280]) for (const theme of ["dark", "light"]) {
  test(`from the hub at ${width} px (${theme}): numbers, axe clean, no sideways scroll, and back again`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
    await open(page, "/");
    const link = page.getByRole("link", { name: "The year in code" });
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await link.click();
    await expect(page).toHaveURL(/\/year$/);
    await expect(page).toHaveTitle(/^The year in code · /);
    await expect(page.getByRole("heading", { level: 1, name: "2026 in code" })).toBeFocused();
    await expect(year(page).locator(".yr-facts dd")).toHaveText(["436", "109", "109", "1"]); // January 2027 isn't in them
    await expect(year(page).locator(".yr-months li")).toHaveCount(5);
    await expect(year(page).locator(".yr-weeks li").first()).toContainText("28 contributions");
    await expect(year(page).locator(".yr-p")).toHaveCount(1);
    await expect(year(page)).toContainText("2 private projects are counted in the totals only.");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity));
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.goBack();
    await expect(year(page)).toHaveCount(0);
    await expect(link).toBeFocused();
  });
}

test("the picture says the same numbers and saves as a 1200 x 630 PNG", async ({ page }) => {
  await open(page, "/year");
  await expect(year(page).getByRole("img", { name: "2026 in code: 436 contributions, 109 active days, 109 days in a row, 1 project started" })).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save picture" }).click()]);
  expect(file.suggestedFilename()).toBe("2026-in-code.png");
  const png = readFileSync(await file.path());
  expect([png.toString("latin1", 1, 4), png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual(["PNG", 1200, 630]);
  await expect(year(page).locator(".yr-said")).toHaveText("Picture saved.");
});

test("a year with nothing in it, and a count that doesn't load, say so; the rest of the hub stays", async ({ page }) => {
  await open(page, "/year", { heatmap: { days: [{ date: "2026-05-01", count: 0 }] } });
  await expect(year(page)).toContainText("no data yet");
  await page.unrouteAll();
  await open(page, "/year", { heatmap: null });
  await expect(year(page)).toContainText("couldn't load");
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator("#ledger tr.proj").first()).toBeVisible();
});
