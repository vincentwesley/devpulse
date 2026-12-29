import { expect, test, type Page } from "@playwright/test";
import commits from "./fixtures/commits.json" with { type: "json" };
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import projects from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// Design pass (22 Dec): the Featured buttons' size, the header verdict on small phones, the logo size control.
test.use({ serviceWorkers: "block" });
const bodies: Record<string, unknown> = { projects, heatmap, commits, posts, stats, languages, status };
async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.route("**/api/*", (r) => r.fulfill({ json: bodies[new URL(r.request().url()).pathname.split("/").pop()!] ?? [] }));
  await page.goto("/");
  await expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
}

for (const width of [320, 375, 1280]) {
  test(`Featured buttons are 44-48px tall and share one row at ${width}`, async ({ page }) => {
    await open(page, width);
    const boxes = await page.locator(".ft__acts a").evaluateAll((as) => as.map((a) => a.getBoundingClientRect()).map((r) => ({ top: Math.round(r.top), h: Math.round(r.height) })));
    expect(boxes.length).toBe(3);
    for (const b of boxes) expect(b.h).toBeGreaterThanOrEqual(44), expect(b.h).toBeLessThanOrEqual(48);
    expect(new Set(boxes.map((b) => b.top)).size).toBe(1);
  });
}

test("the header verdict shows in full at 320 (wraps, isn't cut off)", async ({ page }) => {
  await open(page, 320);
  const t = page.locator(".verdict__t");
  await expect(t).toContainText("needs attention");
  expect(await t.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

for (const width of [320, 1280]) {
  test(`the logo size label sits next to its buttons at ${width}`, async ({ page }) => {
    await open(page, width);
    const group = page.getByRole("radiogroup", { name: "Logo size" });
    await expect(group).toBeVisible();
    const label = await page.locator("#logo-size-h").boundingBox();
    const box = await group.boundingBox();
    // Same row (label left of the buttons, close by) or directly above them; never at the far end of another line.
    const sameRow = Math.abs(label!.y + label!.height / 2 - (box!.y + box!.height / 2)) < 8 && box!.x - (label!.x + label!.width) < 24;
    const above = label!.y + label!.height <= box!.y + 1 && box!.y - (label!.y + label!.height) < 16 && Math.abs(label!.x - box!.x) < 4;
    expect(sameRow || above).toBe(true);
  });
}

// Design pass (23 Dec): the Featured tile's empty band above its buttons now holds stage, last push and uptime.
for (const width of [375, 1280]) {
  test(`Featured shows stage, last push and uptime above its buttons, inside its tile, at ${width}`, async ({ page }) => {
    await open(page, width);
    const facts = page.locator("#tile-featured .ft__facts");
    await expect(facts.locator("dt")).toHaveText(["Stage", "Last push", "Uptime 30d"]);
    await expect(facts.locator("dd").first()).toHaveText("Building");
    await expect(facts.locator("dd").nth(2)).toHaveText("99.87%");
    const f = (await facts.boundingBox())!;
    const acts = (await page.locator(".ft__acts").boundingBox())!;
    const tile = (await page.locator("#tile-featured").boundingBox())!;
    expect(f.y + f.height).toBeLessThanOrEqual(acts.y);
    expect(acts.y + acts.height).toBeLessThanOrEqual(tile.y + tile.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
