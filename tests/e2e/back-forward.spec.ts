import { expect, test } from "@playwright/test";
import projects from "./fixtures/projects.json" with { type: "json" };

// Back / Forward can bring a page back from the browser's memory (the back/forward cache) exactly as it was left. A theme
// chosen on another page meanwhile must show: the page loads fresh when the stored look changed. (Headless Chromium keeps
// no such cache, so the browser's own events are sent by hand here.)
test.use({ serviceWorkers: "block" });
test.beforeEach(async ({ page }) => {
  await page.route("**/api/*", (r) => r.fulfill({ json: new URL(r.request().url()).pathname.endsWith("/projects") ? projects : [] }));
});

test("a theme chosen on another page shows after Back", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const reloaded = page.waitForEvent("load");
  await page.evaluate(() => {
    dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    localStorage.setItem("theme", "light"); // chosen on the other page
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await reloaded;
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("nothing changed: the page comes back from memory as it was, without loading again", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => ((window as unknown as { kept: boolean }).kept = true));
  await page.evaluate(() => {
    dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true);
});
