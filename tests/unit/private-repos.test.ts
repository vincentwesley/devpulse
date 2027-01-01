import { afterEach, describe, expect, it, vi } from "vitest";
import { handleApi } from "../../src/worker/api";
import { syncLoc } from "../../src/worker/loc";
import { syncGithub } from "../../src/worker/github";
import type { Env } from "../../src/worker/env";
import type { GqlRepo } from "../../src/worker/lib/github-parse";
import { blobsData } from "./_gql";
import { sqliteDb } from "./_sqlite";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// The sync reads private repos too (for the combined totals). Here one private repo has marked text in every field GitHub can
// answer with, more than the queries ask for, and nothing marked may reach a table, a log line or any answer of the hub.
const MARK = "qzprivate";
const at = "2026-12-20T10:00:00Z";
const repo = (name: string, o: Partial<GqlRepo> = {}): GqlRepo => ({
  id: `id-${name}`, nameWithOwner: `o/${name}`, name, isPrivate: false, isArchived: false, pushedAt: at, updatedAt: at, description: `${name} desc`, homepageUrl: `https://${name}.example`,
  repositoryTopics: { nodes: [{ topic: { name: "web" } }] }, languages: { edges: [{ size: 123_456, node: { name: "TypeScript", color: "#3178c6" } }] },
  latestRelease: { tagName: "v1", publishedAt: at }, object: { text: JSON.stringify({ showcase: { tagline: `${name} tagline`, image: "docs/cover.png", links: [{ label: `${name} docs`, url: `https://${name}.example/docs` }] } }) },
  readme: { text: `# ${name}\n\n${name} readme text that is long enough to be kept as an excerpt on the project page.` }, notes: { text: `## Status\n- Status: Building\n- Updated: 2026-12-20\n- Next step: ${name} next\n` },
  defaultBranchRef: { target: { statusCheckRollup: { state: "SUCCESS" }, history: { totalCount: 7, nodes: [{ oid: `sha-${name}`, messageHeadline: `${name} commit`, committedDate: at, author: { name, user: { login: name } } }] } } },
  ...o,
} as unknown as GqlRepo);

function hub(nodes: () => GqlRepo[]) {
  const logged: string[] = [];
  for (const k of ["log", "warn", "error", "info"] as const) vi.spyOn(console, k).mockImplementation((...a) => void logged.push(a.map(String).join(" ")));
  vi.stubGlobal("fetch", async (u: string | URL, init?: RequestInit) => {
    const url = String(u);
    if (url.includes("/stats/code_frequency")) return new Response(JSON.stringify([[1766000000, 1000, -500]]));
    if (!url.endsWith("/graphql")) return new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "image/png" } }); // covers
    const { query: q, variables } = JSON.parse(init!.body as string) as { query: string; variables: Record<string, string> };
    if (q.includes("repository(owner:")) return new Response(JSON.stringify(blobsData(nodes(), q, variables)));
    if (q.includes("contributionCalendar")) return new Response(JSON.stringify({ data: { user: { contributionsCollection: { contributionCalendar: { weeks: [{ contributionDays: [{ date: "2026-12-20", contributionCount: 4 }] }] } } } } }));
    // Worst case: GitHub ignores the privacy filter and answers every list with every repo, files and all.
    return new Response(JSON.stringify({ data: { viewer: { repositories: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: nodes() } } } }));
  });
  const { db, raw } = sqliteDb();
  const env = { DB: db, GITHUB_TOKEN: "t", GITHUB_OWNER: "o", ASSETS: { fetch: async () => new Response("<html><head><title>DevPulse</title><meta property=\"og:title\" content=\"DevPulse\"></head></html>") } } as unknown as Env;
  const sync = async (iso: string) => { await syncGithub(env, new Date(iso)); await syncLoc(env, new Date(iso)); };
  const dump = () => JSON.stringify((raw.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => raw.prepare(`SELECT * FROM "${t.name}"`).all()));
  const get = (path: string) => handleApi(new Request(`https://x.test${path}`), env);
  /** Every answer the hub can give, for the names a visitor could try. */
  const answers = async (names: string[]) => {
    const paths = ["/api/projects", "/api/heatmap", "/api/commits", "/api/posts", "/api/stats", "/api/languages", "/api/status", "/api/health", "/api/nope", "/feed.xml",
      ...names.flatMap((n) => [`/p/${n}`, `/badge/${n}.svg`, `/card/${n}.svg`, `/card/${n}`, `/img/${n}`])];
    return Promise.all(paths.map(async (p) => { const r = await get(p); return { path: p, status: r.status, text: `${[...r.headers].join(" ")} ${await r.text()}` }; }));
  };
  return { sync, dump, get, answers, logged };
}

describe("a private repo stays private", () => {
  it("nothing of it reaches a table, a log line or an answer; only the combined numbers count it", async () => {
    const h = hub(() => [repo("hub"), repo(MARK, { isPrivate: true, languages: { edges: [{ size: 70_003, node: { name: "TypeScript", color: null } }] } as GqlRepo["languages"] })]);
    await h.sync("2026-12-21T00:00:01Z");
    await h.sync("2026-12-21T01:00:01Z"); // again, now with the files cache
    expect(h.dump()).not.toContain(MARK);
    expect(h.logged.join("\n")).not.toContain(MARK);
    for (const a of await h.answers(["hub", MARK])) {
      if (a.path.includes(MARK)) expect(a.status, a.path).toBe(404); // the same answer as for a name that doesn't exist
      expect(a.text, a.path).not.toContain(MARK);
    }
    expect(await (await h.get("/api/stats")).json()).toMatchObject({ totals: { repos: 2, commits: 10 }, approx: true }); // 7 + 7, rounded to 10
  });

  it("the combined languages don't give its size away next to the public repos' exact bytes", async () => {
    const h = hub(() => [repo("hub"), repo(MARK, { isPrivate: true, languages: { edges: [{ size: 70_003, node: { name: "TypeScript", color: null } }] } as GqlRepo["languages"] })]);
    await h.sync("2026-12-21T00:00:01Z");
    const [all, ps] = [(await (await h.get("/api/languages")).json()) as { all: { bytes: number }[] }, (await (await h.get("/api/projects")).json()) as { languages: { bytes: number }[] }[]];
    expect(ps[0].languages[0].bytes).toBe(123_456);
    expect(all.all[0].bytes).toBe(190_000); // 193,459 rounded: minus 123,456 it isn't 70,003
  });

  it("a public repo made private leaves every answer on the next sync", async () => {
    let isPrivate = false;
    const h = hub(() => [repo("hub"), repo("other"), repo(MARK, { isPrivate })]);
    await h.sync("2026-12-21T00:00:01Z");
    expect((await h.get(`/p/${MARK}`)).status).toBe(200);
    isPrivate = true;
    await h.sync("2026-12-21T01:00:01Z");
    for (const a of await h.answers([MARK])) {
      if (a.path.includes(MARK)) expect(a.status, a.path).toBe(404);
      expect(a.text, a.path).not.toContain(MARK);
    }
  });
});
