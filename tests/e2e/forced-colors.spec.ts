import { expect, test, type Page } from "@playwright/test";
import commits from "./fixtures/commits.json" with { type: "json" };
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import projects from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// Windows high contrast (forced colours) and 200% zoom (a 1280 screen at 200% is 640 CSS px wide): every keyboard stop
// on the hub, the desktop pane and the phone project page shows where focus is, and nothing scrolls sideways.
// (320 px reflow is covered in edge.spec.ts.)
test.use({ serviceWorkers: "block" });

const bodies: Record<string, unknown> = { projects, heatmap, commits, posts, stats, languages, status };
async function open(page: Page, url: string, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page.route("**/api/*", (r) => r.fulfill({ json: bodies[new URL(r.request().url()).pathname.split("/").pop()!] ?? [] }));
  await page.goto(url);
  await expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
}
const highlight = (page: Page) => page.evaluate(() => {
  const d = document.createElement("div");
  d.style.color = "Highlight";
  document.body.appendChild(d);
  const c = getComputedStyle(d).color;
  d.remove();
  return c;
});

for (const [width, url] of [[1280, "/"], [1280, "/p/Alpha"], [640, "/"], [640, "/p/Alpha"], [375, "/p/Alpha"], [768, "/?view=board"], [768, "/?view=timeline"], [640, "/?view=board"], [640, "/?view=timeline"], [1280, "/?view=gallery"], [640, "/?view=gallery"]] as const) {
  test(`forced colours at ${width}px, ${url}: every Tab stop shows focus, no sideways scroll`, async ({ page }) => {
    test.setTimeout(90_000);
    await open(page, url, width);
    const hl = await highlight(page);
    await page.locator("body").click({ position: { x: 1, y: 1 } });
    const seen = new Set<string>(), missing: string[] = [];
    for (let i = 0; i < 120; i++) {
      await page.keyboard.press("Tab");
      const r = await page.evaluate((hl) => {
        const e = document.activeElement as HTMLElement | null;
        if (!e || e === document.body) return null;
        const s = getComputedStyle(e), b = e.getBoundingClientRect();
        const name = (e.getAttribute("aria-label") || e.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40);
        // SVG chart columns show focus with a stroke on their bar, in the system highlight colour.
        const stroked = [...e.querySelectorAll("rect")].some((r) => getComputedStyle(r).stroke === hl);
        const ok = (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || stroked;
        return { key: `${e.tagName}|${name}|${Math.round(b.top + scrollY)}`, ok, name };
      }, hl);
      if (!r) continue;
      if (seen.has(r.key)) break;
      seen.add(r.key);
      if (!r.ok) missing.push(r.name);
    }
    expect(seen.size).toBeGreaterThan(10);
    expect(missing).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
}
