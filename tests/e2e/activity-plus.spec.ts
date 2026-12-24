import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import commits from "./fixtures/commits.json" with { type: "json" };
import heatmap from "./fixtures/heatmap.json" with { type: "json" };
import posts from "./fixtures/posts.json" with { type: "json" };
import languages from "./fixtures/languages.json" with { type: "json" };
import projects from "./fixtures/projects.json" with { type: "json" };
import stats from "./fixtures/stats.json" with { type: "json" };
import status from "./fixtures/status.json" with { type: "json" };

// Activity: each project's latest release joins its commits, the project name opens it on the hub, a select narrows it.
test.use({ serviceWorkers: "block" });
// Alpha released v1.2.0 on 1 Oct; these commits run from 8 Oct back to 28 Sep, so the release falls inside the window.
const feed = [
  ...commits,
  { repo: "alpha", sha: "aaa0001", message: "Old alpha work", author: "v", ts: "2026-09-28T10:00:00Z", url: "https://github.com/o/alpha/commit/aaa0001" },
  { repo: "elsewhere", sha: "eee0001", message: "Not on the hub", author: "v", ts: "2026-10-02T10:00:00Z", url: "https://github.com/o/elsewhere/commit/eee0001" },
];
const bodies: Record<string, unknown> = { projects, heatmap, commits: feed, posts, stats, languages, status };
const open = async (page: Page, c: unknown = feed) => {
  await page.route("**/api/*", (r) => { const n = new URL(r.request().url()).pathname.split("/").pop()!; r.fulfill({ json: n === "commits" ? c : bodies[n] }); });
  await page.goto("/");
  await expect(page.locator("body")).toHaveAttribute("data-loaded", "1");
};
const act = (page: Page) => page.locator("#activity");

test("a release in the window is listed with the commits; an older one is not", async ({ page }) => {
  await open(page);
  const items = act(page).locator(".act li");
  await expect(items).toHaveCount(5);
  await expect(items.locator(".act__msg")).toHaveText(["Fix thing", "Beta only", "Not on the hub", "Released v1.2.0", "Old alpha work"]);
  const rel = items.filter({ hasText: "Released v1.2.0" });
  await expect(rel.locator(".act__msg")).toHaveAttribute("href", "https://github.com/vincentwesley/alpha/releases/tag/v1.2.0");
  await expect(rel.locator(".act__tag")).toHaveText("release");
  // only the commits from 8 Oct and 7 Oct: the 1 Oct release is older than all of them, so it stays out
  const p2 = await page.context().newPage();
  await open(p2, commits);
  await expect(act(p2).locator(".act li")).toHaveCount(2);
  await expect(act(p2).locator(".act--rel")).toHaveCount(0);
});

test("the project name opens the project on the hub; a repo it doesn't list stays plain text", async ({ page }) => {
  await open(page);
  const first = act(page).locator(".act li").first();
  await expect(first.getByRole("link", { name: "Alpha", exact: true })).toHaveAttribute("href", "/p/Alpha");
  await expect(act(page).locator("li", { hasText: "Not on the hub" }).locator("span.act__repo")).toHaveText("elsewhere");
  await first.getByRole("link", { name: "Alpha", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/Alpha$/);
  await expect(page.locator("#detail-pane").getByRole("heading", { level: 3 })).toHaveText("Alpha");
});

test("the project select narrows the feed and says how many it shows; axe clean", async ({ page }) => {
  await open(page);
  const sel = act(page).getByRole("combobox", { name: "Project" });
  await expect(sel.locator("option")).toHaveText(["All projects", "Alpha (3)", "Beta <b>x</b> (1)"]);
  await sel.selectOption("Alpha");
  await expect(act(page).locator(".act li")).toHaveCount(3);
  await expect(act(page).locator(".act-count")).toHaveText("3 of 5");
  await sel.selectOption("");
  await expect(act(page).locator(".act li")).toHaveCount(5);
  await expect(act(page).locator(".act-count")).toBeHidden();
  for (const theme of ["dark", "light"]) {
    if (theme === "light") await page.locator("#theme").click();
    await page.emulateMedia({ reducedMotion: "reduce" });
    // the rows just listed fade in: measured halfway, their colours are too pale
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity));
    expect((await new AxeBuilder({ page }).include("#activity").analyze()).violations).toEqual([]);
  }
});
