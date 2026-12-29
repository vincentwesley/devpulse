import { expect, test, type Page } from "@playwright/test";
import commits from "./fixtures/commits.json" with { type: "json" };
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import projects from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// Small experience touches: share a project, tiles fade in once, the theme cross-fades for real users.
test.use({ serviceWorkers: "block" });
const bodies: Record<string, unknown> = { projects, heatmap, commits, posts, stats, languages, status };
const loaded = (page: Page) => expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
const mock = (page: Page) => page.route("**/api/*", (r) => r.fulfill({ json: bodies[new URL(r.request().url()).pathname.split("/").pop()!] }));
/** Look like a real visitor (main.ts turns motion on only when navigator.webdriver is false). */
const asVisitor = (page: Page) => page.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));

test.describe("share a project", () => {
  test("desktop pane: copies the project's own link and says so, the buttons don't move", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await mock(page);
    await page.goto("/p/Alpha");
    await loaded(page);
    const b = page.locator("#detail-pane").getByRole("button", { name: "Share a link to Alpha" });
    await expect(b).toHaveText("Share");
    const w = (await b.boundingBox())!.width;
    await b.click();
    await expect(b).toHaveText("Link copied");
    await expect(page.locator("#detail-pane [role=status]").filter({ hasText: "Link copied" })).toHaveCount(1);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(new URL("/p/Alpha", page.url()).href);
    expect((await b.boundingBox())!.width).toBeCloseTo(w, 0); // reserved width: the label change moves nothing
    await expect(b).toHaveText("Share", { timeout: 4000 });
  });

  test("phone: opens the share sheet with the project's link", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      (window as unknown as { shared: unknown[] }).shared = [];
      Object.defineProperty(navigator, "share", { value: (d: unknown) => { (window as unknown as { shared: unknown[] }).shared.push(d); return Promise.resolve(); } });
    });
    await mock(page);
    await page.goto("/p/Alpha");
    await loaded(page);
    await page.getByRole("button", { name: "Share a link to Alpha" }).click();
    const shared = await page.evaluate(() => (window as unknown as { shared: { url: string; title: string }[] }).shared);
    expect(shared).toEqual([{ title: "Alpha · DevPulse", url: new URL("/p/Alpha", page.url()).href }]);
    await expect(page.getByRole("button", { name: "Share a link to Alpha" })).toHaveText("Share"); // the sheet says what happened
    await ctx.close();
  });

  test("phone: a refused share copies the link instead; closing the sheet says nothing", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: "block", permissions: ["clipboard-read", "clipboard-write"] });
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "share", { value: () => Promise.reject(new DOMException("no", (window as unknown as { why?: string }).why ?? "AbortError")) });
    });
    await mock(page);
    await page.goto("/p/Alpha");
    await loaded(page);
    const b = page.getByRole("button", { name: "Share a link to Alpha" });
    await b.click();
    await page.waitForTimeout(200);
    await expect(b).toHaveText("Share");
    await page.evaluate(() => { (window as unknown as { why: string }).why = "NotAllowedError"; });
    await b.click();
    await expect(b).toHaveText("Link copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(new URL("/p/Alpha", page.url()).href);
    await ctx.close();
  });

  test("a name with spaces or symbols gets an encoded link", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const odd = (projects as { name: string }[]).map((p, i) => (i === 0 ? { ...p, name: "Alpha Two/#?" } : p));
    await page.route("**/api/*", (r) => { const n = new URL(r.request().url()).pathname.split("/").pop()!; return r.fulfill({ json: n === "projects" ? odd : bodies[n] }); });
    await page.goto("/p/" + encodeURIComponent("Alpha Two/#?"));
    await loaded(page);
    await page.locator("#detail-pane").getByRole("button", { name: /Share a link to Alpha Two/ }).click();
    const url = await page.evaluate(() => navigator.clipboard.readText());
    expect(url.endsWith("/p/Alpha%20Two%2F%23%3F")).toBe(true);
  });
});

test.describe("motion", () => {
  test("bento tiles fade in once on the first load, not on background refreshes", async ({ page }) => {
    await page.clock.install();
    await asVisitor(page);
    await mock(page);
    await page.goto("/");
    await loaded(page);
    for (const id of ["tile-pulse", "tile-featured", "tile-totals", "tile-contrib", "tile-langs"]) await expect(page.locator(`#${id} > .body.fade-in`), id).toHaveCount(1);
    expect(await page.locator("#tile-totals > .body").evaluate((e) => getComputedStyle(e).animationName)).toBe("dp-fade");
    expect(await page.locator("#tile-contrib .heat").evaluate((e) => getComputedStyle(e).animationName)).toBe("dp-sweep");
    expect(await page.locator("#tile-contrib .wk .bar").first().evaluate((e) => getComputedStyle(e).animationName)).toBe("dp-grow");
    await page.clock.fastForward("06:00"); // background refresh redraws the tiles
    await expect(page.locator("#tile-totals > .body")).toHaveCount(1);
    await expect(page.locator(".fade-in")).toHaveCount(0);
  });

  test("reduced motion: no tile fade", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await asVisitor(page);
    await mock(page);
    await page.goto("/");
    await loaded(page);
    expect(await page.locator("#tile-totals > .body").evaluate((e) => getComputedStyle(e).animationName)).toBe("none");
    expect(await page.locator("#tile-contrib .heat").evaluate((e) => getComputedStyle(e).animationName)).toBe("none");
    expect(await page.locator("#tile-contrib .wk .bar").first().evaluate((e) => getComputedStyle(e).animationName)).toBe("none");
  });

  test("theme switch cross-fades for visitors, and switches at once under reduced motion", async ({ page }) => {
    await asVisitor(page);
    await page.addInitScript(() => {
      const w = window as unknown as { vt: number };
      w.vt = 0;
      const orig = document.startViewTransition?.bind(document);
      if (orig) document.startViewTransition = ((cb: () => void) => { w.vt++; return orig(cb); }) as typeof document.startViewTransition;
    });
    await mock(page);
    await page.goto("/");
    await loaded(page);
    await page.getByRole("button", { name: "Light mode" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    expect(await page.evaluate(() => (window as unknown as { vt: number }).vt)).toBe(1);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByRole("button", { name: "Dark mode" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await page.evaluate(() => (window as unknown as { vt: number }).vt)).toBe(1);
  });
});
