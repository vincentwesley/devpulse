import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";
import commits from "./fixtures/commits.json" with { type: "json" };
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import projects from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// Inbox 566: what a visitor sees when something the hub relies on is slow, silent, broken or gone. A plain message, never
// placeholders that pulse for good, never an empty section. (A failure after a good load is in baddays.spec.ts.)
const bodies: Record<string, unknown> = { projects, heatmap, commits, posts, stats, languages, status };
const SECTIONS = ["tile-pulse", "tile-featured", "tile-contrib", "tile-totals", "tile-langs", "ledger", "activity", "status", "posts"];
type Answer = "never" | { json?: unknown; status?: number; body?: string } | undefined; // undefined: the good answer
const mock = (page: Page, answer: (name: string) => Answer) => page.route("**/api/*", (route: Route) => {
  const name = new URL(route.request().url()).pathname.split("/").pop()!, a = answer(name);
  return a === "never" ? undefined : route.fulfill(a ?? { json: bodies[name] });
});
const loaded = (page: Page) => expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
const note = (page: Page) => page.locator("#offline");
const axe = async (page: Page) => expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze()).violations).toEqual([]);

test.describe("answers", () => {
  test.use({ serviceWorkers: "block" });

  test("nothing answers: the page says it is waiting, then what it couldn't load, and Retry works", async ({ page }) => {
    let up = false;
    await mock(page, () => (up ? undefined : "never"));
    // The browser's own 15-second limit, made short here: page.clock doesn't move AbortSignal.timeout.
    await page.addInitScript(() => { const t = AbortSignal.timeout.bind(AbortSignal); AbortSignal.timeout = (ms) => t(ms === 15_000 ? 7_500 : ms); });
    await page.goto("/");
    await expect(note(page)).toBeHidden(); // an ordinary load says nothing
    await expect(note(page)).toHaveText("The hub is taking longer than usual to answer. Still waiting…", { timeout: 7_000 });
    await loaded(page);
    await expect(note(page)).toBeHidden();
    for (const id of SECTIONS) await expect(page.locator(`#${id} .empty--err`), id).toContainText("couldn't load");
    await expect(page.locator(".skel:visible")).toHaveCount(0);
    await expect(page.locator("#verdict")).toHaveText("Status unavailable");
    up = true;
    await page.locator("#ledger").getByRole("button", { name: "Retry" }).click();
    await expect(page.locator("#ledger .lg-table")).toBeVisible();
    await expect(page.locator(".empty--err")).toHaveCount(0);
  });

  test("one answer never comes: the others are not held up for good", async ({ page }) => {
    await mock(page, (n) => (n === "status" ? "never" : undefined));
    await page.addInitScript(() => { const t = AbortSignal.timeout.bind(AbortSignal); AbortSignal.timeout = (ms) => t(ms === 15_000 ? 1_000 : ms); });
    await page.goto("/");
    await loaded(page);
    await expect(page.locator("#ledger .lg-table")).toBeVisible();
    await expect(page.locator("#tile-pulse .pulse")).toBeVisible();
    await expect(page.locator("#status .empty--err")).toContainText("couldn't load");
  });

  for (const [what, json] of [["an error object", { error: "x" }], ["null", null], ["a list of nothing useful", [null, {}]]] as const) {
    test(`a 200 with ${what}: says it couldn't load, not that there is no data`, async ({ page }) => {
      await mock(page, () => ({ json }));
      await page.goto("/");
      await loaded(page);
      for (const id of SECTIONS) await expect(page.locator(`#${id}`), id).toContainText("couldn't load");
      await expect(page.getByText("no data yet")).toHaveCount(0);
    });
  }

  test("one broken item among good ones: the rest shows, no section goes blank", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const spoil = (v: unknown): unknown => (Array.isArray(v) ? [null, {}, ...v] : Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, Array.isArray(x) && k !== "weekdayTotals" ? [null, {}, ...x] : x])));
    await mock(page, (n) => ({ json: spoil(bodies[n]) }));
    await page.goto("/");
    await loaded(page);
    await expect(page.locator("#ledger tr.proj")).toHaveCount(projects.length);
    for (const id of SECTIONS) await expect(page.locator(`#${id} > .body`), id).toBeVisible();
    await expect(page.locator("main")).not.toContainText(/NaN|Invalid Date|undefined/);
    expect(errors).toEqual([]);
  });

  test("a broken answer after a good load keeps what was there", async ({ page }) => {
    await page.clock.install();
    let broken = false;
    await mock(page, () => (broken ? { json: { error: "x" } } : undefined));
    await page.goto("/");
    await loaded(page);
    broken = true;
    await page.clock.fastForward("06:00");
    await expect(note(page)).toContainText("Couldn't reach the hub just now");
    await expect(page.locator("#ledger tr.proj")).toHaveCount(projects.length);
  });
});

test.describe("a part of the page is gone (the hub was updated while it was open)", () => {
  test.use({ serviceWorkers: "block" });
  const gone = (page: Page, file: RegExp) => page.route(file, (r) => r.fulfill({ status: 404, body: "" }));

  for (const [width, path, title] of [[390, "/p/Alpha", "Alpha"], [1280, "/p/Alpha", "Alpha"], [390, "/week", "This week"]] as const) {
    test(`${path} at ${width}: says so with a Reload button, and a reload brings the page`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await mock(page, () => undefined);
      await gone(page, /\/assets\/(detail|week)-.*\.js/);
      await page.goto(path);
      await loaded(page);
      const box = page.locator(path === "/p/Alpha" && width === 1280 ? "#detail-pane" : "#pp");
      await expect(box.getByRole("heading", { name: title })).toBeVisible();
      await expect(box).toContainText("This page didn't load. Reload it to try again.");
      await expect(box.locator(".skel")).toHaveCount(0);
      await expect(note(page)).toContainText("A part of this page didn't load. The hub may have just been updated.");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await axe(page);
      await page.unroute(/\/assets\/(detail|week)-.*\.js/);
      await box.getByRole("button", { name: "Reload page" }).click();
      await expect(box.getByRole("heading", { name: title })).toBeVisible();
      await expect(page.getByText("This page didn't load")).toHaveCount(0);
      await expect(note(page)).toBeHidden();
    });
  }

  test("the command palette: the button and the shortcut say so instead of doing nothing", async ({ page }) => {
    await mock(page, () => undefined);
    await gone(page, /\/assets\/palette-.*\.js/);
    await page.goto("/");
    await loaded(page);
    await expect(note(page)).toBeHidden(); // nobody asked for it yet
    await page.keyboard.press("/");
    await expect(note(page)).toContainText("A part of this page didn't load.");
    await expect(note(page).getByRole("button", { name: "Reload page" })).toBeVisible();
  });

  test("the hub's own script: no endless placeholders, the page says it didn't load", async ({ page }) => {
    await gone(page, /\/assets\/index-.*\.js/);
    await page.goto("/");
    await expect(note(page)).toHaveText("The hub didn't load properly.Reload page");
    await expect(page.locator(".skel:visible")).toHaveCount(0);
    await expect(page.locator("#verdict")).toHaveText("Not loaded");
    await axe(page);
    await page.unroute(/\/assets\/index-.*\.js/);
    await mock(page, () => undefined);
    await note(page).getByRole("button", { name: "Reload page" }).click();
    await loaded(page);
    await expect(page.locator("#ledger .lg-table")).toBeVisible();
  });
});

test("offline with nothing saved: says so, never 'showing saved data'", async ({ page, context }) => {
  await page.route("**/api/*", (r) => r.abort());
  await page.goto("/");
  await context.setOffline(true);
  await expect(note(page)).toHaveText("You're offline.");
});

test.describe("the service worker", () => {
  test.use({ serviceWorkers: "allow" });
  const answer = (context: BrowserContext) => context.route("**/api/*", (r) => r.fulfill({ json: bodies[new URL(r.request().url()).pathname.split("/").pop()!] }));
  test("only ever on a project page: offline it still opens, from the saved copy, with the chosen logo size", async ({ page, context }) => {
    await answer(context);
    await page.addInitScript(() => localStorage.setItem("logo-form", "short"));
    await page.goto("/p/Alpha");
    await loaded(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); // the worker answers from here on
    await loaded(page);
    await context.unroute("**/api/*");
    await context.setOffline(true);
    await page.goto("/p/Alpha");
    await expect(page.locator("#detail-pane")).toContainText("Alpha");
    await expect(page.locator("html")).toHaveAttribute("data-logo", "short");
    await expect(note(page)).toHaveText("Offline: showing saved data.");
  });
  test("a connection that hangs on everything: one 8 second wait, then the whole saved page", async ({ page, context }) => {
    await answer(context);
    await page.goto("/");
    await loaded(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await loaded(page);
    await context.route("**/*", () => {}); // never answers
    const t = Date.now();
    await page.goto("/");
    await expect(page.locator("#ledger .lg-table")).toBeVisible();
    expect(Date.now() - t).toBeLessThan(13_000); // was: the page, its first script and the data each waited their turn
  });
  test("a server that takes forever: the saved copy shows after 8 seconds, with a note", async ({ page, context }) => {
    let up = true;
    await context.route("**/api/*", (r) => (up ? r.fulfill({ json: bodies[new URL(r.request().url()).pathname.split("/").pop()!] }) : undefined));
    await page.goto("/");
    await loaded(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await loaded(page);
    up = false;
    const t = Date.now();
    await page.reload();
    await expect(page.locator("#ledger .lg-table")).toBeVisible({ timeout: 14_000 });
    expect(Date.now() - t).toBeGreaterThan(7_000);
    await expect(note(page)).toHaveText("The hub isn't answering, so this is data saved on this device.");
    await expect(page.locator(".empty--err")).toHaveCount(0);
  });
});
