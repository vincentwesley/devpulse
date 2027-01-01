import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import commits from "./fixtures/commits.json" with { type: "json" };
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import projects from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// Board (by stage) and Timeline views of the project list: ?view=board|timeline, same filters as the table.
test.use({ serviceWorkers: "block" });
const bodies: Record<string, unknown> = { projects, heatmap, commits, posts, stats, languages, status };
const mock = (page: Page) => page.route("**/api/*", (r) => r.fulfill({ json: bodies[new URL(r.request().url()).pathname.split("/").pop()!] }));
const open = async (page: Page, path = "/") => {
  await mock(page);
  await page.goto(path);
  await expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
};
const viewBtn = (page: Page, name: string) => page.locator("#ledger").getByRole("group", { name: "View as" }).getByRole("button", { name, exact: true });
const settled = (page: Page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity));

test("Board groups projects by stage, opens one in the pane, follows the filters and keeps its view on Clear", async ({ page }) => {
  await open(page);
  await expect(viewBtn(page, "List")).toHaveAttribute("aria-pressed", "true");
  await viewBtn(page, "Board").click();
  await expect(page).toHaveURL(/\?view=board$/);
  await expect(viewBtn(page, "Board")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#ledger .lg-table")).toBeHidden();
  const cols = page.locator(".vw-col");
  await expect(cols.locator("h3")).toHaveText(["Building1", "No stage yet3"]);
  await expect(cols.first().getByRole("heading")).toHaveAccessibleName("Building 1 project");
  await expect(page.locator(".vw-card")).toHaveCount(4);
  await expect(page.locator(".vw-card", { hasText: "Alpha" })).toContainText("Alpha ships tiny tools fast");
  await expect(page.locator(".vw-card", { hasText: "Alpha" })).toContainText("v1.2.0");
  await expect(page.locator("#hub-sort")).toBeVisible(); // no column headers: the Sort select shows

  await page.locator(".vw-card", { hasText: "NoSite" }).click({ position: { x: 200, y: 50 } }); // anywhere on the card
  await expect(page).toHaveURL(/\/p\/NoSite\?view=board$|\/p\/NoSite$/);
  await expect(page.locator("#detail-pane").getByRole("heading", { level: 3 })).toHaveText("NoSite");
  await expect(page.locator(".vw-card", { hasText: "NoSite" })).toHaveAttribute("data-sel", "");
  await page.keyboard.press("Escape");
  await expect(page.locator("#detail-pane")).toBeHidden();

  await page.locator("#ledger").getByRole("button", { name: /^Failing/ }).click();
  await expect(page.locator(".vw-card")).toHaveCount(1);
  await expect(page.locator(".vw-col h3")).toHaveText(["No stage yet1"]);
  await page.getByRole("searchbox", { name: "Search projects" }).fill("zzz");
  await expect(page.locator("#ledger .lg-none")).toHaveText("no projects match");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.locator(".vw-card")).toHaveCount(4);
  await expect(viewBtn(page, "Board")).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/\?view=board$/);

  await viewBtn(page, "List").click();
  await expect(page.locator("#ledger tr.proj")).toHaveCount(4);
  await expect(page.locator(".vw-card")).toHaveCount(0);
  expect(new URL(page.url()).search).toBe("");
});

test("Timeline: one bar per project from creation to last push, the release marked, a deep link opens it", async ({ page }) => {
  await open(page, "/?view=timeline");
  await expect(viewBtn(page, "Timeline")).toHaveAttribute("aria-pressed", "true");
  const rows = page.locator(".vw-row");
  await expect(rows).toHaveCount(4);
  const alpha = rows.filter({ hasText: "Alpha" });
  await expect(alpha.getByRole("img")).toHaveAccessibleName("Alpha: started 1 Jan 2025, last push 18 Oct 2026, release v1.2.0 on 1 Oct 2026");
  await expect(alpha.locator(".vw-when")).toHaveText("Jan 2025 – Oct 2026 · v1.2.0");
  await expect(alpha.locator(".vw-relmark")).toHaveCount(1);
  await expect(page.locator(".vw-tick").first()).toBeVisible();
  // bars sit inside their track, in date order: Alpha starts where its track starts
  const track = await alpha.locator(".vw-track").boundingBox(), bar = await alpha.locator(".vw-bar").boundingBox();
  expect(bar!.x).toBeGreaterThanOrEqual(track!.x - 1);
  expect(bar!.x + bar!.width).toBeLessThanOrEqual(track!.x + track!.width + 1);

  // j / k walk the timeline's projects; Enter opens one
  await page.locator("body").click({ position: { x: 2, y: 2 } });
  await page.keyboard.press("j");
  await expect(alpha.getByRole("link", { name: "Alpha" })).toBeFocused();
  await page.keyboard.press("j");
  await expect(rows.nth(1).locator("a.lg-name")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#detail-pane")).toBeVisible();
});

test("the palette switches the view and brings the list into sight", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Control+k");
  await page.keyboard.type("timeline");
  await expect(page.getByRole("dialog", { name: "Command palette" }).getByRole("option").first()).toContainText("Show projects as a timeline");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\?view=timeline$/);
  await expect(page.locator(".vw-row")).toHaveCount(4);
  await expect(viewBtn(page, "Timeline")).toBeFocused();
  await expect(viewBtn(page, "Timeline")).toBeInViewport();
});

test("a view switch animates in once; reduced motion shows everything at once", async ({ page }) => {
  await open(page);
  await viewBtn(page, "Timeline").click();
  await expect(page.locator(".lg-alt")).toHaveClass(/vw-enter/);
  await expect(page.locator(".lg-alt")).not.toHaveClass(/vw-enter/, { timeout: 4000 });
  const p2 = await page.context().newPage();
  await p2.emulateMedia({ reducedMotion: "reduce" });
  await open(p2, "/?view=board");
  await viewBtn(p2, "Timeline").click();
  expect(await p2.evaluate(() => document.getAnimations().filter((a) => (a.effect as KeyframeEffect | null)?.target instanceof Element && ((a.effect as KeyframeEffect).target as Element).closest(".lg-alt")).length)).toBe(0);
  await expect(p2.locator(".vw-bar").first()).toBeVisible();
});

for (const theme of ["dark", "light"]) {
  for (const width of [375, 1280]) {
    test(`board and timeline at ${width} ${theme}: fit the screen, axe clean`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      if (theme === "light") await page.addInitScript(() => localStorage.setItem("theme", "light"));
      for (const v of ["board", "timeline"]) {
        await open(page, `/?view=${v}`);
        await page.locator("#projects").scrollIntoViewIfNeeded();
        await settled(page);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        const box = await page.locator("#ledger").boundingBox();
        for (const b of await page.locator(v === "board" ? ".vw-card" : ".vw-row").all()) {
          const r = await b.boundingBox();
          expect(r!.x + r!.width).toBeLessThanOrEqual(box!.x + box!.width + 1);
          expect(r!.height).toBeGreaterThanOrEqual(43.5); // the whole card or row is the tap target
        }
        expect((await new AxeBuilder({ page }).include("#projects").analyze()).violations).toEqual([]);
      }
    });
  }
}

test.describe("Previous / Next project", () => {
  test("phone page: flips through the list in its order; Back returns", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await open(page, "/p/Alpha");
    const step = page.getByRole("navigation", { name: "Other projects" });
    await expect(step.getByRole("link", { name: /^Previous project/ })).toHaveCount(0); // first in the list
    await step.getByRole("link", { name: "Next project Beta <b>x</b>" }).click();
    await expect(page).toHaveURL(/\/p\/Beta/);
    await expect(page.locator("#pp h1")).toHaveText("Beta <b>x</b>");
    await expect(page.locator("#pp h1")).toBeFocused();
    await expect(step.getByRole("link", { name: "Previous project Alpha" })).toBeVisible();
    await expect(step.getByRole("link", { name: "Next project NoSite" })).toBeVisible();
    await page.goBack();
    await expect(page.locator("#pp h1")).toHaveText("Alpha");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).include("#pp").analyze()).violations).toEqual([]);
  });

  test("desktop pane: follows the board's order, swaps in place and focuses the new title", async ({ page }) => {
    await open(page, "/?view=board");
    await page.locator(".vw-card", { hasText: "Alpha" }).click({ position: { x: 150, y: 50 } });
    const pane = page.locator("#detail-pane");
    await expect(pane.getByRole("heading", { level: 3 })).toHaveText("Alpha");
    // board order: Building (Alpha), then No stage yet (Beta, NoSite, Gamma)
    await pane.getByRole("link", { name: "Next project Beta <b>x</b>" }).click();
    await expect(pane.getByRole("heading", { level: 3 })).toHaveText("Beta <b>x</b>");
    await expect(pane.locator(".dt-title")).toBeFocused();
    await expect(page.locator(".vw-card", { hasText: "Beta" })).toHaveAttribute("data-sel", "");
    await page.keyboard.press("Escape");
    await expect(pane).toBeHidden();
    // a filter that leaves one project: no neighbours, no links
    await page.locator("#ledger").getByRole("button", { name: /^Failing/ }).click();
    await page.locator(".vw-card", { hasText: "Beta" }).click({ position: { x: 150, y: 50 } });
    await expect(pane.getByRole("heading", { level: 3 })).toHaveText("Beta <b>x</b>");
    await expect(pane.getByRole("navigation", { name: "Other projects" })).toHaveCount(0);
  });
});

test("search highlights its matches in the list, the board and the timeline, and finds a stage", async ({ page }) => {
  await open(page);
  const q = page.getByRole("searchbox", { name: "Search projects" });
  await q.fill("tiny");
  await expect(page.locator("#ledger tr.proj")).toHaveCount(1);
  await expect(page.locator("#ledger tr.proj mark.hl")).toHaveText(["tiny"]);
  await expect(page.locator("#ledger tr.proj").getByRole("link", { name: "Alpha" })).toBeVisible(); // the name stays whole
  await viewBtn(page, "Board").click();
  await expect(page.locator(".vw-card mark.hl")).toHaveText(["tiny"]);
  await q.fill("alp");
  await viewBtn(page, "Timeline").click();
  await expect(page.locator(".vw-row mark.hl")).toHaveText(["Alp"]);
  await q.fill("building");
  await viewBtn(page, "List").click();
  await expect(page.locator("#ledger tr.proj")).toHaveCount(1);
  await expect(page.locator("#ledger tr.proj mark.hl")).toHaveText(["Building"]);
  for (const theme of ["dark", "light"]) {
    if (theme === "light") await page.locator("#theme").click();
    await settled(page);
    expect((await new AxeBuilder({ page }).include("#projects").analyze()).violations).toEqual([]);
  }
});

test("v shows the list as a gallery, a board, a timeline, then a list again; not while typing", async ({ page }) => {
  await open(page);
  await page.locator("body").click({ position: { x: 2, y: 2 } });
  await page.keyboard.press("v");
  await expect(viewBtn(page, "Gallery")).toHaveAttribute("aria-pressed", "true");
  await expect(viewBtn(page, "Gallery")).toBeFocused();
  await page.keyboard.press("v");
  await expect(viewBtn(page, "Board")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("v");
  await expect(viewBtn(page, "Timeline")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("v");
  await expect(viewBtn(page, "List")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("searchbox", { name: "Search projects" }).fill("v");
  await expect(viewBtn(page, "List")).toHaveAttribute("aria-pressed", "true");
});

for (const width of [320, 390]) {
  test(`timeline at ${width}: each name and its dates show in full`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page, "/?view=timeline");
    await page.locator("#projects").scrollIntoViewIfNeeded();
    await settled(page);
    for (const row of await page.locator(".vw-row").all()) {
      for (const sel of [".lg-name", ".vw-when"]) {
        const cut = await row.locator(sel).evaluate((e) => e.scrollWidth > e.clientWidth + 1);
        expect(cut, `${sel} cut short in ${await row.getAttribute("data-name")}`).toBe(false);
      }
      const r = (await row.boundingBox())!, w = (await row.locator(".vw-when").boundingBox())!;
      expect(w.x + w.width).toBeLessThanOrEqual(r.x + r.width + 1);
    }
  });
}

for (const width of [640, 768, 1024, 1280]) {
  test(`timeline axis at ${width}: the labels shown never overlap`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/?view=timeline");
    await page.locator("#projects").scrollIntoViewIfNeeded();
    await settled(page);
    const boxes = await page.locator(".vw-tick").evaluateAll((ticks) => ticks.flatMap((t) => {
      const r = document.createRange();
      r.selectNodeContents(t);
      const b = r.getBoundingClientRect();
      return b.width > 1 ? [{ l: b.left, r: b.right, text: (t as HTMLElement).innerText }] : [];
    }));
    expect(boxes.length).toBeGreaterThan(1);
    for (let i = 1; i < boxes.length; i++) expect(boxes[i].l, `${boxes[i - 1].text} / ${boxes[i].text}`).toBeGreaterThanOrEqual(boxes[i - 1].r + 4);
  });
}

test.describe("the address and the list say the same (found by pressing everything in random order)", () => {
  const rows = (page: Page) => page.locator("#ledger a.lg-name:visible");
  test("reload on an open project, then Back: the filtered list comes back, not all projects under a filtered address", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page, "/?q=alpha");
    await expect(rows(page)).toHaveCount(1);
    await rows(page).first().click();
    await expect(page).toHaveURL(/\/p\/Alpha$/);
    await page.reload();
    await expect(page.locator("#detail-pane .dt-title")).toHaveText("Alpha");
    await expect(rows(page)).toHaveCount(1); // beside the project too
    await page.goBack();
    await expect(page).toHaveURL(/\/\?q=alpha$/);
    await expect(rows(page)).toHaveCount(1);
    await expect(page.locator("#hub-q")).toHaveValue("alpha");
  });
  test("on a phone, 'All projects' keeps the filter and says so in the address", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/?q=alpha");
    await rows(page).first().click();
    await page.locator(".pp-back").first().click();
    await expect(rows(page)).toHaveCount(1);
    await expect(page).toHaveURL(/\/\?q=alpha$/);
  });
  test("a filter changed beside an open project stays after closing it, in the address too; This week's address stays clean", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page, "/");
    const all = await rows(page).count();
    await rows(page).first().click();
    await page.locator("#hub-q").fill("alpha");
    await page.goBack();
    await expect(page).toHaveURL(/\/\?q=alpha$/);
    await expect(rows(page)).toHaveCount(1);
    expect(all).toBeGreaterThan(1);
    await page.locator("#week").click();
    await expect(page).toHaveURL(/\/week$/);
    await page.goBack();
    await expect(rows(page)).toHaveCount(1);
  });
});
