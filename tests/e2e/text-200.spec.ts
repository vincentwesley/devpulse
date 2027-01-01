import { expect, test, type Page } from "@playwright/test";
import commits from "./fixtures/commits.json" with { type: "json" };
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import projects from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// A phone with its text size at 200% (Android's largest): browser text at 32px on a 360px screen.
// Nothing may run past the screen's edge, and the page must not scroll sideways.
test.use({ serviceWorkers: "block", viewport: { width: 360, height: 780 }, launchOptions: { args: ["--blink-settings=defaultFontSize=32"] } });

const bodies: Record<string, unknown> = { projects, heatmap, commits, posts, stats, languages, status };
async function open(page: Page, url = "/") {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/*", (r) => r.fulfill({ json: bodies[new URL(r.request().url()).pathname.split("/").pop()!] ?? [] }));
  await page.goto(url);
  await expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
}
const cutOff = (page: Page) =>
  page.evaluate(() => {
    const edge = document.documentElement.clientWidth + 2;
    const clipped = (el: Element) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== "visible") return true;
      return false;
    };
    return [...document.querySelectorAll("body *")]
      .filter((el) => !el.closest(".sr-only, .visually-hidden") && getComputedStyle(el).position !== "fixed")
      .filter((el) => el.checkVisibility() && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().right > edge && !clipped(el))
      .map((el) => `${el.tagName}.${typeof el.className === "string" ? el.className : ""}: ${(el.textContent ?? "").trim().slice(0, 40)}`);
  });

for (const url of ["/", "/?view=active", "/?view=gallery", "/?highlights=1"])
  test(`200% text stays on a phone's screen: ${url}`, async ({ page }) => {
    await open(page, url);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe("32px");
    expect(await page.evaluate(() => document.scrollingElement!.scrollWidth)).toBeLessThanOrEqual(360);
    expect(await cutOff(page)).toEqual([]);
  });
