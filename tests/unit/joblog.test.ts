import { afterEach, describe, expect, it, vi } from "vitest";
import { runScheduled } from "../../src/worker/cron";
import type { Env } from "../../src/worker/env";
import { gql } from "../../src/worker/github";
import { computeHealth, errDetail, JobError } from "../../src/worker/lib/jobs";
import { fakeDb } from "./_db";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const env = (db: D1Database) => ({ DB: db, GITHUB_TOKEN: "ghp_SECRET_TOKEN", GITHUB_OWNER: "o" }) as unknown as Env;

// The cron log is what Vin sees in `wrangler tail`: it must say what went wrong, and never carry a token, name or foreign message.
describe("cron failure log", () => {
  const runGithubSlot = async (fetchImpl: typeof fetch) => {
    vi.stubGlobal("fetch", fetchImpl);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await runScheduled({ scheduledTime: Date.parse("2026-12-16T07:00:00Z") } as ScheduledController, env(fakeDb().db));
    return err.mock.calls.map((c) => String(c[0])).filter((m) => m.startsWith("cron github"));
  };

  it("names the HTTP status GitHub answered with", async () => {
    expect(await runGithubSlot(async () => new Response("<html>private-repo-name</html>", { status: 502 }))).toEqual(["cron github failed: http (graphql 502)"]);
  });
  it("says when our own timeout fired", async () => {
    const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    expect(await runGithubSlot(async () => { throw timeout; })).toEqual(["cron github failed: http (graphql timeout 20s)"]);
  });
  it("says when the network failed", async () => {
    expect(await runGithubSlot(async () => { throw new TypeError("fetch failed: ghp_SECRET_TOKEN o/secret"); })).toEqual(["cron github failed: http (graphql network error)"]);
  });
});

describe("errDetail", () => {
  it("keeps our own messages and only the class name of anything else", () => {
    expect(errDetail(new JobError("rate", "graphql 429"))).toBe("graphql 429");
    expect(errDetail(new Error("D1_ERROR: near o/secret-repo"))).toBe("Error");
    expect(errDetail(new TypeError("token ghp_x"))).toBe("TypeError");
    expect(errDetail("weird")).toBe("string");
  });
});

describe("gql timeout", () => {
  it("passes a longer timeout through to fetch", async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => { signal = init.signal ?? undefined; return new Response(JSON.stringify({ data: {} })); });
    const spy = vi.spyOn(AbortSignal, "timeout");
    await gql(env(fakeDb().db), "query{viewer{login}}", {}, 25_000);
    expect(spy).toHaveBeenCalledWith(25_000);
    expect(signal).toBeDefined();
  });
});

describe("/api/health job error code", () => {
  it("shows the stored code (never a message) next to ok", () => {
    const t = 1_800_000_000;
    const h = computeHealth([{ job: "github", last_ok: t - 3600, last_err_code: "http", last_err_at: t - 60, alerted_at: null }], null, t);
    expect(h.jobs.github).toEqual({ ageMin: 60, everyMin: 15, ok: false, err: "http" });
  });
});
