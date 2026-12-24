import { afterEach, describe, expect, it, vi } from "vitest";
import { githubTick, syncGithub } from "../../src/worker/github";
import { beat, computeHealth, errCode, GITHUB_STALE_S, type JobRow } from "../../src/worker/lib/jobs";
import type { GqlRepo } from "../../src/worker/lib/github-parse";
import type { Env } from "../../src/worker/env";
import { route as healthRoute } from "../../src/worker/routes/health";
import { route as projectsRoute } from "../../src/worker/routes/projects";
import { blobsData, listNode } from "./_gql";
import { sqliteDb } from "./_sqlite";

// Bad days at GitHub: an expired token (401, as on 8 Jan if it isn't renewed), rate limits (403/429), server errors and
// timeouts. The hub must keep serving the last good data, change nothing in the database, record the failure as a code,
// and /api/health must say the sync is stale (with the time of the last good one) once it has failed for 3 hours.
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

const node = (name: string): GqlRepo => ({
  id: `id-${name}`, nameWithOwner: `o/${name}`, name, isPrivate: false, isArchived: false, pushedAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
  description: `${name} desc`, repositoryTopics: { nodes: [] }, languages: { edges: [{ size: 5, node: { name: "TypeScript", color: null } }] },
  defaultBranchRef: { target: { statusCheckRollup: { state: "SUCCESS" }, history: { totalCount: 2, nodes: [{ oid: `sha-${name}`, messageHeadline: "m", committedDate: "2026-12-01T00:00:00Z", url: "u", author: { name: "a" } }] } } },
} as GqlRepo);
const world = { nodes: ["alpha", "beta", "gamma"].map(node) };
const good = () => vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => {
  const { query, variables } = JSON.parse(init.body as string) as { query: string; variables: Record<string, string> };
  if (query.includes("repository(owner:")) return new Response(JSON.stringify(blobsData(world.nodes, query, variables)));
  if (query.includes("contributionCalendar")) return new Response(JSON.stringify({ data: { user: { contributionsCollection: { contributionCalendar: { weeks: [] } } } } }));
  return new Response(JSON.stringify({ data: { viewer: { repositories: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: world.nodes.map(listNode) } } } }));
});
const mk = () => { const s = sqliteDb(); return { ...s, env: { DB: s.db, GITHUB_TOKEN: "t", GITHUB_OWNER: "o" } as unknown as Env }; };
const dump = (raw: any) => Object.fromEntries((raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name <> 'jobs'").all() as { name: string }[])
  .map(({ name }) => [name, (raw.prepare(`SELECT * FROM ${name}`).all() as object[]).map((r) => ({ ...r }))]));
const projectNames = async (env: Env) => {
  const res = await projectsRoute(new Request("https://hub.test/api/projects"), env, "/api/projects");
  const body = (await res!.json()) as { projects?: { name: string }[] } | { name: string }[];
  return (Array.isArray(body) ? body : body.projects ?? []).map((p) => p.name).sort();
};
// what the cron's run() wrapper does around each job
const tick = (env: Env, at: Date, hourly: boolean) => githubTick(env, at, hourly).then(() => beat(env.DB, "github"), (e) => beat(env.DB, "github", errCode(e)));

const failures: [string, () => Promise<Response>, string][] = [
  ["an expired or revoked token (401)", async () => new Response("", { status: 401 }), "auth"],
  ["a rate limit (403)", async () => new Response("", { status: 403 }), "rate"],
  ["a rate limit (429)", async () => new Response("", { status: 429 }), "rate"],
  ["a server error (500)", async () => new Response("", { status: 500 }), "http"],
  ["a timeout", async () => { throw new DOMException("timed out", "TimeoutError"); }, "http"],
  ["a network failure", async () => { throw new TypeError("fetch failed"); }, "http"],
  ["a rate-limited GraphQL answer", async () => new Response(JSON.stringify({ errors: [{ type: "RATE_LIMITED" }] })), "rate"],
];

describe("GitHub has a bad day", () => {
  for (const [what, answer, code] of failures) {
    for (const hourly of [true, false]) {
      it(`${what}, ${hourly ? "hourly full sync" : "15-minute check"}: last good data kept, failure recorded as "${code}"`, async () => {
        const { env, raw } = mk();
        good();
        await tick(env, new Date(Date.UTC(2026, 11, 21, 0, 0)), true);
        const before = dump(raw);
        expect(await projectNames(env)).toEqual(["alpha", "beta", "gamma"]);

        vi.stubGlobal("fetch", answer);
        await tick(env, new Date(Date.UTC(2026, 11, 21, 1, hourly ? 0 : 15)), hourly);

        expect(dump(raw)).toEqual(before); // nothing deleted, blanked or half-written
        expect(await projectNames(env)).toEqual(["alpha", "beta", "gamma"]);
        const job = raw.prepare("SELECT * FROM jobs WHERE job='github'").get() as unknown as JobRow;
        expect(job.last_err_code).toBe(code);
        expect(job.last_ok).not.toBeNull(); // the last good sync is still known
      });
    }
  }

  it("GitHub's own 503 is tried once more, then kept as a failure without touching the data", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const { env, raw } = mk();
    good();
    await syncGithub(env, new Date(Date.UTC(2026, 11, 21)));
    const before = dump(raw);
    let calls = 0;
    vi.stubGlobal("fetch", async () => { calls++; return new Response("", { status: 503 }); });
    const run = expect(syncGithub(env, new Date(Date.UTC(2026, 11, 21, 1)))).rejects.toMatchObject({ code: "http", message: "graphql 503" });
    await vi.runAllTimersAsync();
    await run;
    expect(calls).toBe(2);
    expect(dump(raw)).toEqual(before);
  });

  it("/api/health turns stale after 3 hours of failures and names the last good sync and the error code", () => {
    const lastOk = Date.UTC(2026, 11, 21, 0, 0) / 1000;
    const row: JobRow = { job: "github", last_ok: lastOk, last_err_code: "auth", last_err_at: lastOk + 900, alerted_at: null };
    const early = computeHealth([row], null, lastOk + 900 + 60);
    expect(early.stale).toBe(false);
    expect(early.jobs.github).toMatchObject({ ok: false, err: "auth" });
    const late = computeHealth([row], null, lastOk + 900 + GITHUB_STALE_S + 1);
    expect(late.stale).toBe(true);
    expect(late.since).toBe(new Date(lastOk * 1000).toISOString());
    expect(late.jobs.github.ageMin).toBeGreaterThanOrEqual(180);
  });

  it("/api/health answers with the stored code only, never a message, while GitHub is failing", async () => {
    const { env } = mk();
    good();
    await tick(env, new Date(Date.UTC(2026, 11, 21, 0, 0)), true);
    vi.stubGlobal("fetch", async () => new Response("Bad credentials for token ghp_secret", { status: 401 }));
    await tick(env, new Date(Date.UTC(2026, 11, 21, 1, 0)), true);
    const res = await healthRoute(new Request("https://hub.test/api/health"), env, "/api/health");
    const text = await res!.text();
    expect(JSON.parse(text).jobs.github).toMatchObject({ ok: false, err: "auth" });
    expect(text).not.toContain("ghp_");
    expect(text).not.toContain("Bad credentials");
  });
});
