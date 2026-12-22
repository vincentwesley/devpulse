import { afterEach, describe, expect, it, vi } from "vitest";
import { BUSY, errText, getProjects, getStats } from "../../src/web/api";

// The front end's API reader: what each answer turns into, so every section can say the right thing.
const answer = (status: number, body: unknown) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })));

afterEach(() => vi.unstubAllGlobals());

describe("web api reader", () => {
  it("ok with data, empty with none", async () => {
    answer(200, [{ name: "Alpha" }]);
    expect(await getProjects()).toEqual({ state: "ok", data: [{ name: "Alpha" }] });
    answer(200, []);
    expect(await getProjects()).toEqual({ state: "empty" });
    answer(200, null);
    expect(await getProjects()).toEqual({ state: "empty" });
    answer(200, { totals: { repos: 0 } });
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
  it("a network failure or a body that isn't JSON is an error, never a throw", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    expect(await getProjects()).toEqual({ state: "error" });
    answer(200, "<html>not json</html>");
    expect(await getProjects()).toEqual({ state: "error" });
  });
});
