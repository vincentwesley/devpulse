import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import commits from "./fixtures/commits.json" with { type: "json" };
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import projects from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// "Since your last visit": kept in this browser only (localStorage "devpulse-visit").
test.use({ serviceWorkers: "block" });
const bodies: Record<string, unknown> = { projects, heatmap, commits, posts, stats, languages, status };
const loaded = (page: Page) => expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
const mock = (page: Page) => page.route("**/api/*", (r) => r.fulfill({ json: bodies[new URL(r.request().url()).pathname.split("/").pop()!] }));
/** A last visit long enough ago that this load starts a new visit with `at` as its baseline. */
const lastVisitAt = (page: Page, at: string) => page.addInitScript((v) => localStorage.setItem("devpulse-visit", v), JSON.stringify({ base: null, at }));
const row = (page: Page, name: string) => page.locator("#ledger tr.proj").filter({ has: page.getByRole("link", { name, exact: true }) });

test("lists what changed since the last visit, marks those rows and can show only them", async ({ page }) => {
  await mock(page);
  await lastVisitAt(page, "2026-10-06T00:00:00Z"); // after Alpha's release (1 Oct), before its push (18 Oct) and Beta's (10 Oct)
  await page.goto("/");
  await loaded(page);
  const line = page.locator(".lg-since");
  await expect(line.locator("p")).toHaveText(/^Since your last visit .+ ago: 2 projects got new commits\.$/);
  await expect(row(page, "Alpha").locator(".lg-new")).toHaveText("new since your last visit");
  await expect(row(page, "Beta <b>x</b>").locator(".lg-new")).toHaveCount(1);
  await expect(row(page, "NoSite").locator(".lg-new")).toHaveCount(0);
  await expect(page.locator("#ledger .lg-new")).toHaveCount(2);

  const only = line.getByRole("button", { name: "Show only these" });
  await only.click();
  await expect(only).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#ledger tr.proj")).toHaveCount(2);
  await expect(page.locator("#projects")).toContainText("2 of 4 projects");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(only).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#ledger tr.proj")).toHaveCount(4);

  // the Clear redraw cross-fades (View Transitions): let it finish so axe reads settled colours
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity));
  const axe = await new AxeBuilder({ page }).include("#projects").analyze();
  expect(axe.violations).toEqual([]);
});

test("a release since the last visit is named; nothing new says so and offers no filter", async ({ page }) => {
  await mock(page);
  await lastVisitAt(page, "2026-09-20T00:00:00Z");
  await page.goto("/");
  await loaded(page);
  await expect(page.locator(".lg-since p")).toHaveText(/: 2 projects got new commits and Alpha has a new release\.$/);

  const p2 = await page.context().newPage();
  await mock(p2);
  await lastVisitAt(p2, "2026-11-01T00:00:00Z");
  await p2.goto("/");
  await loaded(p2);
  await expect(p2.locator(".lg-since p")).toHaveText(/^Nothing new since your last visit .+ ago\.$/);
  await expect(p2.locator(".lg-since").getByRole("button")).toBeHidden();
  await expect(p2.locator("#ledger .lg-new")).toHaveCount(0);
});

test("first visit: no line, no marks, and the visit is remembered on this device only", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET") sent.push(r.url()); });
  await mock(page);
  await page.goto("/");
  await loaded(page);
  await expect(page.locator(".lg-since")).toBeHidden();
  await expect(page.locator("#ledger .lg-new")).toHaveCount(0);
  const v = await page.evaluate(() => JSON.parse(localStorage.getItem("devpulse-visit")!));
  expect(v.base).toBeNull();
  expect(Date.parse(v.at)).toBeGreaterThan(Date.now() - 60_000);
  expect(sent).toEqual([]);
});

test("phone: the mark sits in the row and nothing scrolls sideways", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });
  const page = await ctx.newPage();
  await mock(page);
  await lastVisitAt(page, "2026-10-06T00:00:00Z");
  await page.goto("/");
  await loaded(page);
  const mark = row(page, "Alpha").locator(".lg-new");
  await expect(mark).toBeVisible();
  const r = (await row(page, "Alpha").boundingBox())!, m = (await mark.boundingBox())!;
  expect(m.x + m.width).toBeLessThanOrEqual(r.x + r.width + 0.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const b = page.locator(".lg-since").getByRole("button", { name: "Show only these" });
  expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await ctx.close();
});
