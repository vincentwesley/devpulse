import { expect, test, type Page } from "@playwright/test";
import commits from "./fixtures/commits.json" with { type: "json" };
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import projects from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// Reading-help settings and extensions (dyslexia, low vision) widen spacing on every site; these are WCAG 1.4.12's values.
// 320px is the narrowest screen a page must still work at. Before the fix, the header's "1 needs attention" became
// "attentio" there: the word was wider than its box and the box cut it.
const SPACING = `*:not(svg *){line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}`;
test.use({ serviceWorkers: "block", viewport: { width: 320, height: 700 } });

const bodies: Record<string, unknown> = { projects, heatmap, commits, posts, stats, languages, status };
async function open(page: Page, url = "/") {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/*", (r) => r.fulfill({ json: bodies[new URL(r.request().url()).pathname.split("/").pop()!] ?? [] }));
  await page.goto(url);
  await expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
  await page.addStyleTag({ content: SPACING });
}

for (const url of ["/", "/?view=gallery", "/?view=board", "/?view=timeline", "/?highlights=1"])
  test(`wide text spacing at 320px: nothing cut or off the screen: ${url}`, async ({ page }) => {
    await open(page, url);
    expect(await page.evaluate(() => document.scrollingElement!.scrollWidth)).toBeLessThanOrEqual(320);
    // Text in a box that hides what spills over (not an ellipsis) must fit that box.
    const cut = await page.evaluate(() =>
      [...document.querySelectorAll("body *")]
        .filter((el) => el.checkVisibility() && !el.closest(".sr-only, .visually-hidden"))
        .filter((el) => {
          const cs = getComputedStyle(el);
          return cs.overflowX === "hidden" && cs.textOverflow !== "ellipsis" && cs.clipPath === "none" && (el.textContent ?? "").trim().length > 1 && el.scrollWidth > el.clientWidth + 3;
        })
        .map((el) => `${el.tagName}.${typeof el.className === "string" ? el.className : ""}: ${(el.textContent ?? "").trim().slice(0, 40)}`),
    );
    expect(cut).toEqual([]);
  });

// From 1 January the timeline's last tick ("2027") sits right at today: its label once ran 3px off a 320px screen.
for (const at of ["2027-01-01T04:00:00Z", "2027-03-31T12:00:00Z", "2026-12-20T04:00:00Z"]) {
  test(`the timeline's last tick stays on a 320px screen with wide spacing on ${at.slice(0, 10)}`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(at));
    await open(page, "/?view=timeline");
    expect(await page.evaluate(() => document.scrollingElement!.scrollWidth)).toBeLessThanOrEqual(320);
    const right = await page.locator(".vw-tick").evaluateAll((els) => Math.max(...els.map((e) => e.getBoundingClientRect().right)));
    expect(right).toBeLessThanOrEqual(320);
  });
}
