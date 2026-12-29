import { afterEach, describe, expect, it, vi } from "vitest";
import { BUSY, errText, getCommits, getHeatmap, getLanguages, getPosts, getProjects, getStats, getStatus, WAIT_MS } from "../../src/web/api";

// The front end's API reader: what each answer turns into, so every section can say the right thing.
const answer = (status: number, body: unknown) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })));

afterEach(() => vi.unstubAllGlobals());

describe("web api reader", () => {
  it("ok with data, empty with none", async () => {
    answer(200, [{ repo: "o/Alpha", name: "Alpha" }]);
    expect(await getProjects()).toEqual({ state: "ok", data: [{ repo: "o/Alpha", name: "Alpha" }] });
    answer(200, []);
    expect(await getProjects()).toEqual({ state: "empty" });
    answer(200, { totals: { repos: 0 }, streak: { current: 0, longest: 0 } });
    expect(await getStats()).toEqual({ state: "empty" });
  });
  it("429 is a busy error; other failures are plain errors", async () => {
    answer(429, "{}");
    const busy = await getProjects();
    expect(busy).toEqual({ state: "error", busy: true });
    expect(errText(busy)).toBe(BUSY);
    for (const s of [400, 404, 500, 503]) {
      answer(s, "boom");
      const r = await getProjects();
      expect(r).toEqual({ state: "error" });
      expect(errText(r)).toBe("couldn't load");
    }
  });
  it("an answer that isn't what the route sends is an error, not 'no data yet': a good answer from before then stays", async () => {
    for (const body of [null, {}, "\"oops\"", 7, { error: "x" }, [null], [{}], [{ name: 5 }]]) {
      answer(200, body);
      expect([await getProjects(), await getCommits(), await getPosts(), await getStats(), await getStatus(), await getLanguages(), await getHeatmap()], JSON.stringify(body)).toEqual(Array(7).fill({ state: "error" }));
    }
  });
  it("one broken item is left out, the rest stays", async () => {
    answer(200, [null, { repo: "o/Alpha", name: "Alpha" }, {}, { repo: 1, name: "x" }]);
    expect(await getProjects()).toEqual({ state: "ok", data: [{ repo: "o/Alpha", name: "Alpha" }] });
    const site = { name: "Alpha", repo: "o/Alpha", url: "https://a.test", days: [] };
    answer(200, { sites: [{ ...site, days: null }, site], incidents: [null, { name: "Alpha", start: "2026-12-01T00:00:00Z", end: null }] });
    expect(await getStatus()).toEqual({ state: "ok", data: { sites: [site], incidents: [{ name: "Alpha", start: "2026-12-01T00:00:00Z", end: null }] } });
  });
  it("an answer that never comes is an error after WAIT_MS", async () => {
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => { expect(ms).toBe(WAIT_MS); const c = new AbortController(); setTimeout(() => c.abort(), 5); return c.signal; });
    vi.stubGlobal("fetch", vi.fn((_: string, i: RequestInit) => new Promise((_ok, no) => i.signal!.addEventListener("abort", () => no(new DOMException("late", "TimeoutError"))))));
    expect(await getProjects()).toEqual({ state: "error" });
    vi.restoreAllMocks();
  });
  it("a network failure or a body that isn't JSON is an error, never a throw", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    expect(await getProjects()).toEqual({ state: "error" });
    answer(200, "<html>not json</html>");
    expect(await getProjects()).toEqual({ state: "error" });
  });
});
