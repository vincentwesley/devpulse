import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import commits from "./fixtures/commits.json" with { type: "json" };
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import projects from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// Thin and odd projects (Builder Inbox Order 91): a very long name and tagline, a project with nothing filled in,
// one project only, 100 projects. Fixtures only. Each must fit the screen with no sideways scroll and stay axe clean.
// Reduced motion: list rows fade in, and axe would read their colours mid-fade.
test.use({ serviceWorkers: "block", reducedMotion: "reduce" });

type P = Record<string, unknown>;
const base = projects as P[];
const blank = (name: string): P => ({ ...base[3], repo: `vincentwesley/${name.toLowerCase()}`, name, url: null, up: null, uptime30d: null, latencyMs: [], ci: null, ciState: null,
  lighthouse: null, deps: [], description: null, topics: [], language: null, stars: 0, forks: 0, pushedAt: null, release: null, license: null, commitCount: null, loc: null,
  languages: [], codeFreq: [], tagline: null, featured: false, cover: null, readme: null, links: [], stage: null, stageUpdated: null });
const LONG = "an-unusually-long-repository-name-with-no-spaces-at-all-for-testing";
const long: P = { ...base[0], repo: `vincentwesley/${LONG}`, name: LONG, featured: true,
  tagline: "A tagline that keeps going well past what fits on one line, because some repos describe themselves in a whole paragraph of text instead of a few words, and the hub has to cope with it",
  description: "x".repeat(140), topics: Array.from({ length: 20 }, (_, i) => `a-rather-long-topic-${i}`),
  links: Array.from({ length: 8 }, (_, i) => ({ label: `A long link label number ${i}`, url: `https://example.com/${"p".repeat(60)}/${i}` })),
  release: { tag: "v2026.12.22-release-candidate-with-a-long-tag", at: "2026-12-01T00:00:00Z" }, stage: "Building", stageUpdated: "2026-12-20" };
const many: P[] = Array.from({ length: 100 }, (_, i) => ({ ...(i % 2 ? base[0] : base[2]), repo: `vincentwesley/p${i}`, name: `Project ${String(i).padStart(3, "0")}`, featured: i < 3 }));

// GitHub's longest name, with nowhere to break, on a project whose check fails: it is named in "Needs attention" too.
const SOLID = "Unbroken_".repeat(11) + "x";
const solid: P = { ...base[0], repo: `vincentwesley/${SOLID}`, name: SOLID, ci: "failure", ciState: "FAILURE", stage: "Building" };

const CASES: Record<string, { list: P[]; open: string }> = {
  long: { list: [long, ...base.slice(1)], open: LONG },
  solid: { list: [solid, base[1]], open: SOLID },
  bare: { list: [blank("Bare"), base[0]], open: "Bare" },
  single: { list: [blank("Solo")], open: "Solo" },
  many: { list: many, open: "Project 042" },
};

async function open(page: Page, list: P[], url: string, light: boolean) {
  if (light) await page.addInitScript(() => localStorage.setItem("theme", "light"));
  const bodies: Record<string, unknown> = { projects: list, heatmap, commits, posts, stats, languages, status };
  await page.route("**/api/*", (r) => r.fulfill({ json: bodies[new URL(r.request().url()).pathname.split("/").pop()!] ?? [] }));
  await page.route("**/img/*", (r) => r.fulfill({ status: 404, body: "" }));
  await page.goto(url);
  await expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
}
/** Visible text boxes whose content is wider than the box and not meant to scroll or clip on purpose. */
const spills = (page: Page) => page.evaluate(() => {
  const out: string[] = [];
  for (const e of document.querySelectorAll<HTMLElement>("main *")) {
    const s = getComputedStyle(e);
    if (!e.offsetParent || s.overflowX === "auto" || s.overflowX === "scroll" || s.textOverflow === "ellipsis") continue;
    const r = e.getBoundingClientRect();
    if (r.right > innerWidth + 1) out.push(`${e.tagName.toLowerCase()}.${e.className} right=${Math.round(r.right)}`);
  }
  return out.slice(0, 5);
});

for (const [name, c] of Object.entries(CASES)) {
  for (const width of [320, 375, 768, 1280]) {
    for (const light of [false, true]) {
      const theme = light ? "light" : "dark";
      test(`${name} at ${width} ${theme}: hub and project fit, axe clean`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await open(page, c.list, "/", light);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        expect(await spills(page)).toEqual([]);
        if (width === 375 || width === 1280) {
          const axe = await new AxeBuilder({ page }).include("main").analyze();
          expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ") + " " + (n.failureSummary ?? "").split("\n").slice(-1)[0]).join(" | ")}`)).toEqual([]);
        }
        await page.goto(`/p/${encodeURIComponent(c.open)}`);
        // Below 1024px /p/<name> is its own page; on desktop it opens the side pane.
        await expect(page.locator("#pp h1, #detail-pane h3").first()).toContainText(c.open.slice(0, 20));
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        expect(await spills(page)).toEqual([]);
        if (width === 375 || width === 1280) {
          const axe = await new AxeBuilder({ page }).include("main").analyze();
          expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ") + " " + (n.failureSummary ?? "").split("\n").slice(-1)[0]).join(" | ")}`)).toEqual([]);
        }
      });
    }
  }
}
