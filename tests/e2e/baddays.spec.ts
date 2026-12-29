import { expect, test, type Page } from "@playwright/test";
import commits from "./fixtures/commits.json" with { type: "json" };
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import projects from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// Bad days: GitHub stops answering the worker, or the hub's own API fails after a good load.
// The page keeps the last good data and says plainly how old it is. Never a blank page, never a word about tokens for a stale sync.
test.use({ serviceWorkers: "block" });

const bodies: Record<string, unknown> = { projects, heatmap, commits, posts, stats, languages, status };
const loaded = (page: Page) => expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
const ago = (min: number) => new Date(Date.now() - min * 6e4).toISOString();
type Job = { ageMin: number | null; ok: boolean; err?: string | null };
const health = (jobs: Record<string, Job>, sinceMin: number | null) => ({ stale: true, since: sinceMin == null ? null : ago(sinceMin), tokenDaysLeft: 200, jobs });

async function mock(page: Page, over: Record<string, unknown> = {}, fail: () => boolean = () => false) {
  await page.route("**/api/*", (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop()!;
    if (fail()) return route.fulfill({ status: 503, body: "down" });
    return route.fulfill({ json: over[name] ?? bodies[name] });
  });
}

test("GitHub stale: banner says how old the data is, in plain words", async ({ page }) => {
  await mock(page, { stats: { ...stats, syncedAt: ago(240), health: health({ github: { ageMin: 240, ok: false, err: "auth" }, uptime: { ageMin: 3, ok: true } }, 240) } });
  await page.goto("/");
  await loaded(page);
  const b = page.locator("#banner");
  await expect(b).toBeVisible();
  await expect(b).toHaveText("Last updated 4 hours ago. GitHub isn't answering right now, so this is the newest data the hub has.");
  await expect(b).not.toContainText(/token|auth/i); // the cause is for Vin's alert, not the public page
  await expect(page.locator("#ledger .lg-table")).toBeVisible(); // the last good data is still there
});

test("GitHub stale for days: whole days, singular for one", async ({ page }) => {
  await mock(page, { stats: { ...stats, health: health({ github: { ageMin: 1500, ok: false, err: "http" } }, 1500) } });
  await page.goto("/");
  await loaded(page);
  await expect(page.locator("#banner")).toHaveText(/^Last updated 1 day ago\. GitHub isn't answering/);
});

test("only the uptime checks are stale: the banner names the site checks, not GitHub", async ({ page }) => {
  await mock(page, { stats: { ...stats, health: health({ github: { ageMin: 20, ok: true }, uptime: { ageMin: 90, ok: false, err: "http" } }, 90) } });
  await page.goto("/");
  await loaded(page);
  const b = page.locator("#banner");
  await expect(b).toHaveText("Site checks last ran 1 hour ago, so up and down may be out of date.");
  await expect(b).not.toContainText("GitHub");
});

test("stale with no job detail falls back to the since time", async ({ page }) => {
  await mock(page, { stats: { ...stats, health: { stale: true, since: ago(180), tokenDaysLeft: null } } });
  await page.goto("/");
  await loaded(page);
  await expect(page.locator("#banner")).toHaveText("Last updated 3 hours ago. This is the newest data the hub has.");
});

test("project page shows the same stale note", async ({ page }) => {
  await mock(page, { stats: { ...stats, health: health({ github: { ageMin: 300, ok: false, err: "rate" } }, 300) } });
  await page.setViewportSize({ width: 390, height: 844 }); // phone: /p/<name> is its own page (desktop shows it in the pane)
  await page.goto("/p/Alpha");
  await expect(page.locator("#banner")).toHaveText(/^Last updated 5 hours ago\. GitHub isn't answering/);
  await expect(page.getByRole("heading", { level: 1, name: "Alpha" })).toBeVisible();
});

test.describe("the hub's own API fails after a good load", () => {
  test("hub keeps every tile, the ledger and the Updated time, and says so with a Try now button", async ({ page }) => {
    await page.clock.install();
    let down = false;
    await mock(page, { stats: { ...stats, syncedAt: ago(2) } }, () => down);
    await page.goto("/");
    await loaded(page);
    const upd = await page.locator("#updated").textContent();
    expect(upd).toMatch(/^Updated/);
    const before = await page.locator("#tile-pulse .body").textContent();

    down = true;
    await page.clock.fastForward("06:00"); // the 5-minute background refresh runs and fails
    const note = page.locator("#offline");
    await expect(note).toBeVisible();
    await expect(note).toContainText(/Couldn't reach the hub just now, so you're seeing what loaded \d+ minutes? ago\./);
    for (const id of ["tile-pulse", "tile-featured", "tile-totals", "tile-contrib", "tile-langs"]) await expect(page.locator(`#${id} .body`), id).toBeVisible();
    await expect(page.locator(`#tile-pulse .body`)).toHaveText(before!);
    await expect(page.locator("#ledger .lg-table")).toBeVisible();
    await expect(page.locator("#updated")).toHaveText(/^Updated/); // the time of the data is kept, not blanked
    await expect(page.locator(".empty--err")).toHaveCount(0);

    down = false;
    await note.getByRole("button", { name: "Try now" }).click();
    await expect(note).toBeHidden();
  });

  test("project page keeps the project, its uptime and the not-updated note", async ({ page }) => {
    await page.clock.install();
    let down = false;
    await mock(page, {}, () => down);
    // Slow, missing cover: the page swaps it for the generated tile (with the project's initial) only when the
    // image fails, which can land after data-loaded. Take the "before" text once the cover has settled.
    await page.route("**/img/*", async (r) => { await new Promise((res) => setTimeout(res, 300)); await r.fulfill({ status: 404, body: "" }); });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/p/Alpha");
    const h = page.getByRole("heading", { level: 1, name: "Alpha" });
    await expect(h).toBeVisible();
    await loaded(page);
    await expect(page.locator("main .sc-tile.sc-media--lg")).toBeVisible();
    const main = await page.locator("main").innerText();

    down = true;
    await page.clock.fastForward("06:00");
    await expect(page.locator("#offline")).toBeVisible();
    await expect(h).toBeVisible();
    await expect(page.getByText("Project unavailable")).toHaveCount(0);
    expect(await page.locator("main").innerText()).toBe(main); // nothing dropped (uptime, incidents, commits)
  });
});

test.describe("service worker answers from its saved copy", () => {
  test.use({ serviceWorkers: "allow" });
  test("server failing after a visit: saved data with a one-line note, not a blank page", async ({ page, context }) => {
    let down = false;
    await context.route("**/api/*", (route) => { // context.route also sees the service worker's own fetches
      const name = new URL(route.request().url()).pathname.split("/").pop()!;
      return down ? route.fulfill({ status: 503, body: "down" }) : route.fulfill({ json: bodies[name] });
    });
    await page.goto("/");
    await loaded(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); // now controlled: the API answers get saved
    await loaded(page);
    await expect(page.locator("#offline")).toBeHidden();

    down = true;
    await page.reload();
    await loaded(page);
    await expect(page.locator("#offline")).toHaveText("The hub isn't answering, so this is data saved on this device.");
    await expect(page.locator("#ledger .lg-table")).toBeVisible();
    await expect(page.locator(".empty--err")).toHaveCount(0);
  });
});
