import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/worker/api", () => ({ handleApi: vi.fn(async () => new Response("worker")) }));
vi.mock("../../src/worker/cron", () => ({ runScheduled: vi.fn(async () => {}) }));

import worker from "../../src/worker/index";
import { runScheduled } from "../../src/worker/cron";
import type { Env } from "../../src/worker/env";

// The entry point decides which requests the Worker answers and which go to the static assets.
// A wrong prefix here would serve the app shell for an API route (or the other way round) with no other test noticing.
describe("worker entry routing", () => {
  const env = { ASSETS: { fetch: async () => new Response("assets") } } as unknown as Env;
  const route = async (path: string) => (await worker.fetch!(new Request(`https://hub.test${path}`) as any, env)).text();

  it("sends the hub's own routes to the Worker", async () => {
    for (const p of ["/", "/api/health", "/api/unknown", "/badge/x.svg", "/card/x.svg", "/img/x", "/p/x", "/week", "/year", "/feed.xml"]) expect(await route(p), p).toBe("worker");
  });
  it("sends everything else to the static assets", async () => {
    for (const p of ["/index.html", "/assets/index.js", "/sw.js", "/apix", "/api", "/p", "/weekly", "/feed.xml.bak", "/badge"]) expect(await route(p), p).toBe("assets");
  });
  it("hands the cron run to waitUntil", async () => {
    const waitUntil = vi.fn();
    const event = { scheduledTime: Date.UTC(2026, 11, 22, 0, 5), cron: "*/15 * * * *" } as ScheduledController;
    await worker.scheduled!(event, env, { waitUntil } as unknown as ExecutionContext);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    expect(runScheduled).toHaveBeenCalledWith(event, env);
  });
});
