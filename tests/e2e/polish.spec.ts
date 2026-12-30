import { expect, test, type Page } from "@playwright/test";
import commits from "./fixtures/commits.json" with { type: "json" };
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import projects from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// Design/UX polish: mobile sort select, empty columns, verdict shortcut, attention chips, README toggle, heatmap range.
test.use({ serviceWorkers: "block" });

const bodies: Record<string, unknown> = { projects, heatmap, commits, posts, stats, languages, status };
async function open(page: Page, url = "/", over: Record<string, unknown> = {}) {
  await page.route("**/api/*", (r) => {
    const name = new URL(r.request().url()).pathname.split("/").pop()!;
    return r.fulfill({ json: over[name] ?? bodies[name] ?? [] });
  });
  await page.goto(url);
  await expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
}
const names = (page: Page) => page.locator(".proj a.lg-name").allTextContents();

test("390: one Sort select replaces the headers; rows have no dashes and a full-row link", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page);
  await expect(page.locator(".lg-table thead")).toBeHidden();
  const sel = page.getByLabel("Sort", { exact: true });
  await expect(sel).toBeVisible();
  expect((await sel.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  await sel.selectOption("name");
  expect(await names(page)).toEqual(["Alpha", "Beta <b>x</b>", "Gamma", "NoSite"]);
  expect(page.url()).toContain("sort=name");
  for (const r of await page.locator(".proj").all()) {
    for (const td of await r.locator("td").all()) {
      if (await td.isVisible()) await expect(td).not.toHaveText(/^\s*—\s*(no data)?\s*$/);
    }
    await r.evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
    const row = (await r.boundingBox())!;
    const hit = await r.locator("a.lg-name").evaluate((a, p) => document.elementFromPoint(p.x, p.y) === a, { x: row.x + row.width - 20, y: row.y + row.height - 6 });
    expect(hit).toBe(true); // tapping the far corner of the row hits the project link
  }
});

test("1280: the sort select is hidden on desktop and the Activity/Uptime columns drop when empty", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, "/", {
    projects: (projects as Record<string, unknown>[]).map((p) => ({ ...p, codeFreq: [], url: null })),
    status: { ...status, sites: [], incidents: [] },
  });
  await expect(page.getByLabel("Sort", { exact: true })).toBeHidden();
  await expect(page.getByRole("columnheader", { name: "Activity" })).toBeHidden();
  await expect(page.getByRole("columnheader", { name: /Uptime/ })).toBeHidden();
  await expect(page.getByRole("columnheader", { name: "Last push" })).toBeVisible();
});

test("1280: columns with data stay", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page);
  await expect(page.getByRole("columnheader", { name: "Activity" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /Uptime/ })).toBeVisible();
  await expect(page.locator(".proj .lg-spark").first()).toBeVisible(); // data present: a sparkline, not a dash
});

test("verdict pill is a button that applies the Failing filter and scrolls to the ledger", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page);
  const pill = page.locator("#verdict").getByRole("button", { name: /needs? attention/ });
  await pill.focus();
  await page.keyboard.press("Enter");
  expect(await page.locator(".proj").count()).toBeGreaterThan(0);
  await expect(page.getByRole("button", { name: /^Failing/ })).toHaveAttribute("aria-pressed", "true");
  expect(page.url()).toContain("status=failing");
  await expect.poll(() => page.locator("#projects").evaluate((e) => e.getBoundingClientRect().top < 400)).toBe(true);
  await expect(page.locator("#updated-m")).toContainText(/Updated/);
});

test("pulse lists attention repos by name (max 3, then +N)", async ({ page }) => {
  await open(page);
  const chips = page.locator("#tile-pulse .pulse__chip");
  await expect(chips.first()).toContainText("Beta");
  await expect(chips.first()).toHaveAttribute("href", /^\/p\//);
  const bad = (projects as Record<string, unknown>[]).map((p) => ({ ...p, ciState: "FAILURE" }));
  await page.unroute("**/api/*");
  await open(page, "/", { projects: bad });
  await expect(page.locator("#tile-pulse .pulse__chip")).toHaveCount(3);
  const more = page.locator("#tile-pulse .pulse__more");
  await expect(more).toHaveText("+1 more");
  await more.click(); // same as the header pill: Failing filter, then the ledger
  await expect(page.getByRole("button", { name: /^Failing/ })).toHaveAttribute("aria-pressed", "true");
  expect(page.url()).toContain("status=failing");
});

test("phone ledger: a row with no CI badge keeps its date under the name", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const ps = (projects as Record<string, unknown>[]).map((p) => (p.name === "Gamma" ? { ...p, pushedAt: "2026-10-01T00:00:00Z" } : p));
  await open(page, "/", { projects: ps });
  const x = async (name: string, cell: string) => (await page.locator(".proj", { hasText: name }).locator(cell).boundingBox())!.x;
  const nameX = await x("Gamma", ".lg-name");
  expect(Math.abs((await x("Alpha", ".c-ci")) - nameX)).toBeLessThan(2); // badge row: badge first
  expect(Math.abs((await x("Gamma", ".c-push")) - nameX)).toBeLessThan(2); // no badge: the date takes its place
});

test("mobile: Pulse comes before Featured; the placeholder cover is capped", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page);
  const p = (await page.locator("#tile-pulse").boundingBox())!, f = (await page.locator("#tile-featured").boundingBox())!;
  expect(p.y).toBeLessThan(f.y);
  const tile = page.locator("#tile-featured .ft__tile");
  if (await tile.count()) expect((await tile.boundingBox())!.height).toBeLessThanOrEqual(130);
  expect(f.height).toBeLessThan(520);
});

test("project page: a summary taken from the README's first paragraph isn't said twice", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const with_ = (o: object) => ({ projects: (projects as Record<string, unknown>[]).map((p) => (p.name === "Alpha" ? { ...p, tagline: null, ...o } : p)) });
  await open(page, "/p/Alpha", with_({ description: "Alpha is a test project.", readme: "Alpha is a test project.\n\nSecond paragraph." }));
  await expect(page.locator("#pp .hub-desc")).toHaveText("Alpha is a test project.");
  await expect(page.locator("#pp .pp-read")).toHaveText("Second paragraph.");
  await open(page, "/p/Alpha", with_({ description: "Alpha is a test project.", readme: "Alpha is a test project." }));
  await expect(page.locator("#pp .hub-desc")).toHaveText("Alpha is a test project.");
  await expect(page.locator("#pp .pp-read")).toHaveCount(0); // nothing left to add: no empty README section
});

test("README is clamped with a Read more toggle", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const long = Array.from({ length: 12 }, (_, i) => `Line ${i} of a longer readme paragraph.`).join("\n");
  await open(page, "/p/Alpha", { projects: (projects as Record<string, unknown>[]).map((p) => (p.name === "Alpha" ? { ...p, readme: long } : p)) });
  const read = page.locator("#detail-pane .pp-read");
  const more = page.locator("#detail-pane").getByRole("button", { name: "Read more" });
  await expect(read).toHaveAttribute("data-clamped", "");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  const h = (await read.boundingBox())!.height;
  await more.click();
  await expect(read).not.toHaveAttribute("data-clamped", "");
  const less = page.locator("#detail-pane").getByRole("button", { name: "Show less" });
  await expect(less).toHaveAttribute("aria-expanded", "true");
  expect((await read.boundingBox())!.height).toBeGreaterThan(h);
});

test("heatmap range: two pressed-state buttons; month labels never overlap", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page);
  const grp = page.getByRole("group", { name: "Heatmap range" });
  await grp.getByRole("button", { name: "Full year" }).click();
  await expect(grp.getByRole("button", { name: "Full year" })).toHaveAttribute("aria-pressed", "true");
  const xs = await page.locator("#tile-contrib .months").evaluateAll((ts) => ts.map((t) => (t as unknown as SVGTextElement).getBBox()).map((b) => [b.x, b.x + b.width]));
  for (let i = 1; i < xs.length; i++) expect(xs[i][0]).toBeGreaterThanOrEqual(xs[i - 1][1]);
});

test("palette input shows a single focus ring", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Control+k");
  const s = await page.locator(".pal__in").evaluate((e) => { const c = getComputedStyle(e); return [c.outlineWidth, c.boxShadow]; });
  expect(s).toEqual(["2px", "none"]);
});

test("1280: project links have a 44px hit area", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page);
  const a = page.locator("a.lg-name").first();
  expect((await a.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
});

const clsOf = (page: Page) => page.evaluate(() => new Promise<number>((res) => {
  let s = 0;
  new PerformanceObserver((l) => { for (const e of l.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!e.hadRecentInput) s += e.value; })
    .observe({ type: "layout-shift", buffered: true });
  setTimeout(() => res(s), 300);
}));

for (const w of [375, 768, 1024]) {
  test(`${w}: a direct /p/<name> load doesn't shift the page (credits stay below, the list waits beside the pane)`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: 900 });
    await page.route("**/api/*", async (r) => {
      await new Promise((s) => setTimeout(s, 150)); // data lands after the first paint, like on a real network
      const name = new URL(r.request().url()).pathname.split("/").pop()!;
      return r.fulfill({ json: bodies[name] ?? [] });
    });
    await page.goto("/p/Alpha");
    await expect(page.locator(".dt-title:visible")).toHaveText("Alpha");
    await page.waitForTimeout(500);
    expect(await clsOf(page)).toBeLessThan(0.01);
  });
}

for (const w of [600, 768, 1024]) {
  test(`${w}: the hub doesn't shift when data lands, cover or no cover`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: 900 });
    await page.route("**/api/*", async (r) => {
      await new Promise((s) => setTimeout(s, 150));
      const name = new URL(r.request().url()).pathname.split("/").pop()!;
      return r.fulfill({ json: bodies[name] ?? [] });
    });
    await page.goto("/");
    await expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
    await page.waitForTimeout(500);
    expect(await clsOf(page)).toBeLessThan(0.01);
  });
}

test("768: the project page puts short sections two to a row and ends with a way back", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1000 });
  await open(page, "/p/Alpha");
  const halves = page.locator("#pp .dt-sec--half");
  expect(await halves.count()).toBeGreaterThanOrEqual(2);
  const [a, b] = [await halves.nth(0).boundingBox(), await halves.nth(1).boundingBox()];
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(2); // side by side
  expect(b!.x).toBeGreaterThan(a!.x + 100);
  const readme = await page.locator("#pp .pp-read").boundingBox();
  expect(readme!.width).toBeGreaterThan(600); // long sections keep the full width
  const chart = await page.locator("#pp .hub-chart").boundingBox();
  expect(chart!.width).toBeLessThanOrEqual(32 * 16 + 1); // axis text doesn't grow past its size at 32rem
  await page.getByRole("link", { name: "← Back to all projects" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("375: the project page stays one column", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page, "/p/Alpha");
  const halves = page.locator("#pp .dt-sec--half");
  const [a, b] = [await halves.nth(0).boundingBox(), await halves.nth(1).boundingBox()];
  expect(b!.y).toBeGreaterThan(a!.y + a!.height - 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
