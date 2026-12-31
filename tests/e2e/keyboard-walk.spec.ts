import { expect, test, type Page } from "@playwright/test";
import commits from "./fixtures/commits.json" with { type: "json" };
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import projects from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// Keyboard only, in a laptop window zoomed to 200% (640x400) and on a phone: Tab and Shift+Tab round the whole page, and
// whatever has the focus is in sight (not under the sticky header or the ledger's sticky column headings) with a ring.
// Before the fix, Shift+Tab put the first project's name under the column headings, and a weekday with no commits showed
// no ring at all (its bar has no height, so the bar's outline drew nothing).
test.use({ serviceWorkers: "block" });

const bodies: Record<string, unknown> = { projects, heatmap, commits, posts, stats, languages, status };
async function open(page: Page, url = "/", over: Record<string, unknown> = {}) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const all = { ...bodies, ...over };
  await page.route("**/api/*", (r) => r.fulfill({ json: all[new URL(r.request().url()).pathname.split("/").pop()!] ?? [] }));
  await page.goto(url);
  await expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
}

const problem = (page: Page) =>
  page.evaluate(() => {
    const e = document.activeElement;
    if (!e || e === document.body) return "";
    const b = e.getBoundingClientRect();
    const drawn = (x: Element | null) => {
      if (!x) return false;
      const c = getComputedStyle(x);
      return (c.outlineStyle !== "none" && parseFloat(c.outlineWidth) > 0) || c.boxShadow !== "none";
    };
    // SVG parts show focus with a stroke on a shape that has a size
    const stroked = e instanceof SVGElement && [...e.querySelectorAll("rect, path, circle")].some((s) => {
      const r = s.getBoundingClientRect();
      return getComputedStyle(s).stroke !== "none" && parseFloat(getComputedStyle(s).strokeWidth) > 0 && r.width > 1 && r.height > 1;
    });
    const ring = stroked || [e, e.parentElement, e.closest("label"), e.nextElementSibling].some(drawn);
    const seen = [[0.5, 0.5], [0.1, 0.2], [0.9, 0.8], [0.1, 0.8], [0.9, 0.2]].some(([x, y]) => {
      const o = document.elementFromPoint(b.left + b.width * x!, b.top + b.height * y!);
      return !!o && (e.contains(o) || (o.contains(e) && !o.matches("body, html")));
    });
    const name = `${e.tagName} ${(e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 30)}`;
    if (!seen) return `${name}: hidden at ${Math.round(b.top)}`;
    return ring ? "" : `${name}: no ring`;
  });

for (const size of [{ width: 640, height: 400 }, { width: 360, height: 700 }])
  for (const key of ["Tab", "Shift+Tab"])
    test(`${key} at ${size.width}x${size.height}: the focus is always in sight with a ring`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize(size);
      await open(page);
      const bad: string[] = [];
      let stops = 0;
      for (; stops < 200; stops++) {
        await page.keyboard.press(key);
        if (stops && (await page.evaluate(() => document.activeElement === document.body))) break; // once round
        if (!(await problem(page))) continue;
        await page.waitForTimeout(300); // a smooth scroll may still be bringing it in
        const still = await problem(page);
        if (still) bad.push(still);
      }
      expect(bad).toEqual([]);
      expect(stops).toBeGreaterThan(20);
    });

test("an uptime bar on the screen's bottom edge comes fully into sight with its ring when it gets the focus (Firefox left it out of sight)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  await open(page);
  const bar = page.locator(".st__bar[tabindex='0']").first();
  // Put the bar's top exactly on the bottom edge, where Firefox counted it as already on screen and didn't scroll.
  await bar.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - innerHeight));
  expect(await bar.evaluate((el) => parseFloat(getComputedStyle(el).scrollMarginBottom))).toBeGreaterThanOrEqual(8);
  await bar.focus();
  const b = (await bar.boundingBox())!;
  expect(b.y + b.height).toBeLessThanOrEqual(700 - 4); // room for the 2px ring and its offset
});

test("every day of the weekday chart shows a ring when focused, days with no commits too", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  // two days without a commit (Sunday and Saturday)
  await open(page, "/", { stats: { ...stats, weekdayTotals: [0, 5, 9, 3, 7, 2, 0] } });
  const first = page.locator("svg.wk .wk-col").first();
  await first.scrollIntoViewIfNeeded();
  await first.focus();
  await page.keyboard.press("ArrowRight"); // keyboard focus, so :focus-visible applies
  await page.keyboard.press("ArrowLeft");
  for (let i = 0; i < 7; i++) {
    expect(await problem(page), `day ${i + 1}`).toBe("");
    await page.keyboard.press("ArrowRight");
  }
});
