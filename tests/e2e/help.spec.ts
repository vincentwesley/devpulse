import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import commits from "./fixtures/commits.json" with { type: "json" };
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import projects from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// The `?` help and the README's keyboard line list the same keys, and every key in the help does what it says.
// (j / k / f and Esc on the pane and the phone page are also covered in hub.spec.ts and mobile.spec.ts.)
test.use({ serviceWorkers: "block" });

const bodies: Record<string, unknown> = { projects, heatmap, commits, posts, stats, languages, status };
async function open(page: Page) {
  await page.route("**/api/*", (r) => r.fulfill({ json: bodies[new URL(r.request().url()).pathname.split("/").pop()!] ?? [] }));
  await page.goto("/");
  await expect(page.locator(".proj")).not.toHaveCount(0);
  await page.locator("body").click({ position: { x: 2, y: 2 } });
}
const pal = (page: Page) => page.locator("dialog.pal");
const README = readFileSync(new URL("../../README.md", import.meta.url), "utf8");

test("help lists every key, and the README's keyboard line names the same ones", async ({ page }) => {
  await open(page);
  await page.keyboard.press("?");
  const keys = await pal(page).locator(".pal__keys dt").allTextContents();
  expect(keys).toEqual(["/ or Ctrl+K (⌘K on a Mac)", "?", "Up / Down", "j / k", "f", "v", "Enter", "Arrow keys, Home / End", "Esc"]);
  const line = README.split("\n").find((l) => l.startsWith("Keyboard:"))!;
  for (const k of ["`/`", "Ctrl/Cmd+K", "`?`", "Up/Down", "`j`/`k`", "`f`", "`v`", "Enter", "arrow keys", "Home/End", "Esc"]) expect(line).toContain(k);
  await page.keyboard.press("Escape");
  await expect(pal(page)).toBeHidden();
});

test("palette keys: / and ⌘K open it, Up / Down move, Enter runs the result, Esc closes", async ({ page }) => {
  await open(page);
  await page.keyboard.press("/");
  await expect(pal(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pal(page)).toBeHidden();
  await page.keyboard.press("Meta+k");
  await expect(pal(page)).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(pal(page).getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowUp");
  await expect(pal(page).getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.type("toggle theme");
  await page.keyboard.press("Enter");
  await expect(pal(page)).toBeHidden();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("chart keys: arrows and Home / End in the contributions and uptime charts", async ({ page }) => {
  await open(page);
  const cells = page.locator("#tile-contrib .heat rect");
  const n = await cells.count();
  await cells.last().focus();
  await page.keyboard.press("ArrowUp");
  await expect(cells.nth(n - 2)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(cells.nth(n - 9)).toBeFocused();
  await page.keyboard.press("Home");
  await expect(cells.first()).toBeFocused();
  await expect(cells.first()).toHaveAttribute("tabindex", "0");
  await page.keyboard.press("End");
  await expect(cells.last()).toBeFocused();
  await expect(cells.first()).toHaveAttribute("tabindex", "-1");

  const strip = page.locator("#status .st__bars").filter({ has: page.locator(".st__bar") }).first();
  const bars = strip.locator(".st__bar");
  const m = await bars.count();
  expect(m).toBeGreaterThan(1);
  await bars.last().focus();
  await page.keyboard.press("ArrowLeft");
  await expect(bars.nth(m - 2)).toBeFocused();
  await page.keyboard.press("Home");
  await expect(bars.first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(bars.nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(bars.last()).toBeFocused();
});

for (const width of [320, 390]) {
  test(`help at ${width}: opens at its title, each key on one line above what it does`, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    await open(page);
    await page.keyboard.press("?");
    await expect(pal(page).getByRole("button", { name: "Close" })).toBeFocused();
    await expect(pal(page).getByRole("heading", { name: "Keyboard shortcuts" })).toBeInViewport();
    for (const row of await pal(page).locator(".pal__keys > div").all()) {
      const [dt, dd] = [(await row.locator("dt").boundingBox())!, (await row.locator("dd").boundingBox())!];
      const line = await row.locator("dt").evaluate((e) => parseFloat(getComputedStyle(e).lineHeight) || parseFloat(getComputedStyle(e).fontSize) * 1.3);
      expect(dt.height, await row.locator("dt").innerText()).toBeLessThan(line * 1.5); // the key never breaks
      expect(dd.y).toBeGreaterThanOrEqual(dt.y + dt.height - 1); // what it does sits under it
      expect(Math.abs(dd.x - dt.x)).toBeLessThan(2); // both start at the left
    }
  });
}

test("the palette closes on a press outside, never on its own edge or when a text selection ends outside", async ({ page }) => {
  await open(page);
  await page.keyboard.press("/");
  const input = pal(page).getByRole("combobox");
  await input.fill("theme");
  await pal(page).evaluate((d) => Promise.all(d.getAnimations().map((x) => x.finished))); // it slides in: measured on the way, its edge would be off by a few pixels
  const box = (await input.boundingBox())!, edge = (await pal(page).boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(3, box.y + box.height / 2, { steps: 5 }); // selects back to the start of the word
  await page.mouse.up();
  await expect(pal(page)).toBeVisible();
  await page.mouse.click(edge.x + 5, edge.y + 5);
  await expect(pal(page)).toBeVisible();
  await expect(input).toHaveValue("theme");
  await page.mouse.click(3, 3);
  await expect(pal(page)).toBeHidden();
});

test("palette: Enter that finishes a word in an input method runs nothing; screen readers hear an empty list as closed", async ({ page }) => {
  await open(page);
  await page.keyboard.press("/");
  const input = pal(page).getByRole("combobox");
  await input.fill("theme");
  await expect(input).toHaveAttribute("aria-expanded", "true");
  await input.evaluate((i) => i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true })));
  await expect(pal(page)).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await input.fill("zzzz");
  await expect(input).toHaveAttribute("aria-expanded", "false");
});

test("two copies in a row: the first message's timer doesn't take the second one away", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  await page.clock.install();
  const copy = async (what: string) => {
    await page.keyboard.press("/");
    await pal(page).getByRole("combobox").fill(what);
    await page.keyboard.press("Enter");
  };
  await copy("copy feed");
  await expect(page.locator(".pal__toast")).toHaveText("Feed URL copied");
  await page.clock.runFor(2000);
  await copy("copy status");
  await expect(page.locator(".pal__toast")).toHaveText("Status summary copied");
  await page.clock.runFor(1000);
  await expect(page.locator(".pal__toast")).toHaveText("Status summary copied");
  await page.clock.runFor(2000);
  await expect(page.locator(".pal__toast")).toBeHidden();
});
