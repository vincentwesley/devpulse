import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import commits from "./fixtures/commits.json" with { type: "json" };
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import projects from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// /week: what changed in the last seven days, from the answers the hub already loads.
test.use({ serviceWorkers: "block" });
const NOW = "2026-10-20T12:00:00Z"; // Alpha was pushed on 18 Oct
const more = [{ repo: "alpha", sha: "aaa1111", message: "<img src=x onerror=alert(1)> in a commit\n\nbody not shown", author: "vin", ts: "2026-10-18T10:00:00Z", url: "https://github.com/o/alpha/commit/aaa1111" }];
const bodies: Record<string, unknown> = { projects, heatmap, commits: [...more, ...commits], posts, stats, languages, status: { ...status, incidents: [{ name: "Alpha", start: "2026-10-19T08:00:00Z", end: "2026-10-19T11:00:00Z" }] } };
const loaded = (page: Page) => expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
async function open(page: Page, path: string, over: Record<string, unknown> = {}, now = NOW) {
  await page.clock.setFixedTime(new Date(now));
  await page.route("**/api/*", (r) => r.fulfill({ json: { ...bodies, ...over }[new URL(r.request().url()).pathname.split("/").pop()!] }));
  await page.goto(path);
  await loaded(page);
}
const week = (page: Page) => page.locator(".week");

for (const width of [320, 1280]) {
  test(`from the hub at ${width} px: what changed, axe clean, no sideways scroll, and back again`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await open(page, "/");
    // in the header where it fits; on a phone beside the Projects heading, so the header's verdict keeps its room
    const link = page.getByRole("link", { name: width < 640 ? "What changed this week" : "This week", exact: true });
    await expect(page.locator("a[href='/week']:visible")).toHaveCount(1);
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); // the header still fits
    await link.click();
    await expect(page).toHaveURL(/\/week$/);
    await expect(page).toHaveTitle(/^This week · /);
    await expect(page.getByRole("heading", { level: 1, name: "This week" })).toBeFocused();
    await expect(week(page).locator(".tw__sum")).toHaveText("1 project changed. No site is down right now.");
    const [list, all] = await Promise.all([week(page).locator(".tw").first().boundingBox(), week(page).boundingBox()]);
    expect(Math.abs(list!.width - all!.width)).toBeLessThan(2); // each block spans the page
    await expect(week(page)).toContainText(/Site was down for 3 hours on Mon,? 19 Oct, back up now/);
    await expect(week(page)).toContainText("<img src=x onerror=alert(1)> in a commit"); // words, never markup
    await expect(week(page)).not.toContainText("body not shown");
    await expect(week(page).locator("img")).toHaveCount(0);
    await expect(week(page)).toContainText("3 other projects had a quiet week.");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity));
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.goBack();
    await expect(week(page)).toHaveCount(0);
    await expect(page.locator("#ledger tr.proj").first()).toBeVisible();
  });
}

test("opened by its address; a project's name leads to its page; Escape goes home", async ({ page }) => {
  await open(page, "/week");
  await week(page).getByRole("link", { name: "Alpha", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/Alpha$/);
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "This week" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/$/);
});

test("a quiet week and a failed load say so", async ({ page }) => {
  await open(page, "/week", {}, "2027-03-01T00:00:00Z");
  await expect(week(page)).toContainText("Nothing changed in the last seven days.");
  await page.unrouteAll();
  await page.route("**/api/*", (r) => r.fulfill({ status: 500, body: "" }));
  await page.reload();
  await expect(week(page)).toContainText(/couldn't load|try again|busy/i, { timeout: 30_000 });
});

test("across the year change (31 Dec 23:50 to 1 Jan 00:10 in Singapore, and 1 Jan 08:10): the hub and this week stay right", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  // a year of days ending on 1 Jan 2027, and a commit on each side of Singapore's midnight
  const yearDays = Array.from({ length: 366 }, (_, i) => ({ date: new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10), count: i % 4 }));
  const late = [
    { repo: "alpha", sha: "bbb2222", message: "Last of 2026", author: "vin", ts: "2026-12-31T15:45:00Z", url: "https://github.com/o/alpha/commit/bbb2222" },
    { repo: "alpha", sha: "ccc3333", message: "First of 2027", author: "vin", ts: "2026-12-31T16:05:00Z", url: "https://github.com/o/alpha/commit/ccc3333" },
  ];
  const alpha = (projects as { name: string }[]).map((p) => (p.name === "Alpha" ? { ...p, pushedAt: "2026-12-31T16:05:00Z" } : p));
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const now of ["2026-12-31T15:50:00Z", "2026-12-31T16:10:00Z", "2027-01-01T00:10:00Z"]) {
    await open(page, "/", { heatmap: { days: yearDays }, commits: [...late, ...commits], projects: alpha }, now);
    const last = page.locator("#tile-contrib svg.heat rect").last();
    await last.focus();
    await expect(page.locator("#tile-contrib .tile-readout").first()).toContainText("1 Jan 2027"); // says its year: 1 Jan 2026 is on the map too
    await page.goto("/week");
    await loaded(page);
    await expect(week(page).locator(".tw").first()).toContainText("Alpha");
    await expect(week(page).locator(".tw").first()).toContainText("new commits");
  }
  expect(errors).toEqual([]);
});
