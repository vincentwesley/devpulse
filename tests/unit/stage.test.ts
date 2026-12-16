import { afterEach, describe, expect, it, vi } from "vitest";
import { handleApi } from "../../src/worker/api";
import { notesQuery, syncGithub } from "../../src/worker/github";
import { hubGaps, isEligible, mapRepos, noteCandidates, parseStage, type GqlRepo } from "../../src/worker/lib/github-parse";
import { hubGapsOf } from "../../src/worker/lib/jobs";
import type { Env } from "../../src/worker/env";
import { sqliteDb } from "./_sqlite";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// The block every repo's CLAUDE.md asks each session to keep at the top of docs/next-session.md.
const notes = (status: string, updated = "2026-12-13", extra = "") => `> Update at the end of any session that changed state.

## Status
- Status: ${status}
- Updated: ${updated}
- This session: SECRET-SESSION-LINE
- Next step: SECRET-NEXT-LINE
- Waiting on Vin: SECRET-WAITING-LINE
${extra}
## How to work here
- Status: Shipped
`;

describe("parseStage", () => {
  it("reads the stage word and date from the Status block, and nothing else", () => {
    expect(parseStage(notes("In review"))).toEqual({ stage: "In review", updated: "2026-12-13" });
    expect(parseStage(notes("Building (M2 of 4)"))).toEqual({ stage: "Building", updated: "2026-12-13" });
    expect(parseStage(notes("shipped, bug fixes only"))).toEqual({ stage: "Shipped", updated: "2026-12-13" });
    expect(JSON.stringify(parseStage(notes("Next")))).not.toMatch(/SECRET/);
  });
  it("accepts bold labels, other bullets and the obvious synonyms", () => {
    expect(parseStage("## Status\n**Status:** Paused\n**Updated:** 2026-11-02\n").stage).toBe("Paused");
    expect(parseStage("## Status\n* **Status**: in   review\n").stage).toBe("In review");
    expect(parseStage("### status\n- Status: Done\n").stage).toBe("Shipped");
    expect(parseStage("## Status\n- Status: Parked\n").stage).toBe("Paused");
    expect(parseStage("## Status\n- Status: WIP\n").stage).toBe("Building");
    expect(parseStage("## Status\n- Status: Archived\n").stage).toBe("Scrapped");
    expect(parseStage("## Status\n- Status: cancelled\n").stage).toBe("Scrapped");
  });
  it("gives nulls (no placeholder) for a missing block, an unknown word or a bad date", () => {
    expect(parseStage(null)).toEqual({ stage: null, updated: null });
    expect(parseStage("# Notes\n- Status: Shipped\n")).toEqual({ stage: null, updated: null }); // not inside a Status block
    expect(parseStage(notes("Thinking about it")).stage).toBeNull();
    expect(parseStage(notes("Building", "2026-02-30")).updated).toBeNull();
    expect(parseStage(notes("Building", "2026-13-01")).updated).toBeNull();
    expect(parseStage(notes("Building", "soon")).updated).toBeNull();
    expect(parseStage(notes("Building", "2026-12-13 (evening)")).updated).toBe("2026-12-13");
  });
  it("only reads the first block and stops at the next heading", () => {
    expect(parseStage("## Status\n- Updated: 2026-10-01\n## Later\n- Status: Shipped\n")).toEqual({ stage: null, updated: "2026-10-01" });
    expect(parseStage(`${"x\n".repeat(4000)}## Status\n- Status: Shipped\n`).stage).toBeNull(); // past the scan window
  });
});

// A repo node from the repo list. `notesText` is that repo's docs/next-session.md, served by the separate notes call.
type Node = GqlRepo & { notesText?: string };
const node = (name: string, o: Partial<GqlRepo> & { notesText?: string } = {}): Node => ({
  id: `id-${name}`, nameWithOwner: `o/${name}`, name, isPrivate: false, isArchived: false, pushedAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
  description: `${name} desc`, repositoryTopics: { nodes: [] }, languages: { edges: [{ size: 5, node: { name: "TypeScript", color: null } }] },
  defaultBranchRef: { target: { statusCheckRollup: { state: "SUCCESS" }, history: { totalCount: 3, nodes: [] } } },
  ...o,
});
// What the sync would read: stages for public repos only.
const stagesOf = (ns: Node[]) => new Map(ns.filter((n) => !n.isPrivate).map((n) => [n.nameWithOwner, parseStage(n.notesText)]));
const map = (ns: Node[]) => mapRepos(ns, Infinity, stagesOf(ns));

describe("mapRepos with stages", () => {
  it("keeps stage + date on public projects and drops Scrapped ones", () => {
    const { pub, eligible } = map([
      node("hub", { notesText: notes("Building") }),
      node("old", { notesText: notes("Scrapped") }),
      node("bare"),
    ]);
    expect(pub.map((p) => [p.name, p.stage, p.stage_updated])).toEqual([["hub", "Building", "2026-12-13"], ["bare", null, null]]);
    expect(eligible).toBe(2);
    expect(isEligible({ name: "x", archived: false, stage: "Paused" })).toBe(true); // paused projects stay on the hub
  });
  it("never gives a private repo a stage, even if one is passed in", () => {
    const ns = [node("lichenvpn", { isPrivate: true }), node("hub", { notesText: notes("Shipped") })];
    const { pub, priv } = mapRepos(ns, Infinity, new Map([["o/lichenvpn", { stage: "Scrapped", updated: null }], ["o/hub", parseStage(notes("Shipped"))]]));
    expect(pub.map((p) => p.name)).toEqual(["hub"]);
    expect(priv.repos).toBe(1); // private repos are counted whatever their notes say: their notes are never read
    expect(JSON.stringify({ pub, priv })).not.toMatch(/lichenvpn|SECRET/);
  });
  it("lists public projects with no blurb or no stage", () => {
    const { pub } = map([
      node("a", { description: null, notesText: notes("Next") }),
      node("b", { description: null, object: { text: JSON.stringify({ showcase: { tagline: "B tagline" } }) } }),
      node("c", { notesText: notes("Shipped") }),
    ]);
    expect(hubGaps(pub)).toEqual({ noBlurb: ["a"], noStage: ["b"] });
    expect(hubGapsOf(JSON.stringify(hubGaps(pub)))).toEqual({ noBlurb: ["a"], noStage: ["b"] });
    expect(hubGapsOf("not json")).toBeNull();
    expect(hubGapsOf(null)).toBeNull();
  });
  it("reads notes only for public repos that could be shown, newest push first", () => {
    const ns = [
      node("old", { pushedAt: "2026-01-01T00:00:00Z" }), node("new", { pushedAt: "2026-12-01T00:00:00Z" }),
      node("secret", { isPrivate: true }), node("dusty", { isArchived: true }), node("skip", { repositoryTopics: { nodes: [{ topic: { name: "devpulse-ignore" } }] } }),
    ];
    expect(noteCandidates(ns, 10)).toEqual(["o/new", "o/old"]);
    expect(noteCandidates(ns, 1)).toEqual(["o/new"]);
  });
});

describe("progress-notes query", () => {
  it("passes names as variables, never inside the query text", () => {
    const { query, variables } = notesQuery(["o/hub", 'o/we"ird']);
    expect(query).not.toContain("hub");
    expect(query).not.toContain("we\"ird");
    expect(variables).toEqual({ o0: "o", n0: "hub", o1: "o", n1: 'we"ird' });
    expect(query).toContain('r1:repository(owner:$o1,name:$n1){object(expression:"HEAD:docs/next-session.md"){...on Blob{text}}}');
  });
});

describe("sync -> D1 -> API", () => {
  const world = { nodes: [] as Node[], notesStatus: 200 };
  const queries: string[] = [];
  const stub = () => vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => {
    const { query: q, variables } = JSON.parse(init.body as string) as { query: string; variables: Record<string, string> };
    queries.push(q);
    if (q.includes("repository(owner:")) {
      if (world.notesStatus !== 200) return new Response("", { status: world.notesStatus });
      const data: Record<string, unknown> = {};
      for (const [k, name] of Object.entries(variables)) if (k.startsWith("n")) {
        const n = world.nodes.find((x) => x.nameWithOwner === `${variables[`o${k.slice(1)}`]}/${name}`);
        data[`r${k.slice(1)}`] = { object: n?.notesText === undefined ? null : { text: n.notesText } };
      }
      return new Response(JSON.stringify({ data }));
    }
    const body = q.includes("contributionCalendar")
      ? { data: { user: { contributionsCollection: { contributionCalendar: { weeks: [] } } } } }
      : { data: { viewer: { repositories: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: world.nodes.map(({ notesText: _n, ...rest }) => rest) } } } };
    return new Response(JSON.stringify(body));
  });
  const get = async (env: Env, path: string) => (await handleApi(new Request(`https://x.test${path}`), env)).json() as Promise<any>;
  const names = async (env: Env) => (await get(env, "/api/projects")).map((p: any) => p.name);

  it("stores the stage, serves it, follows a change on the next sync and never reads private notes", async () => {
    stub(); world.notesStatus = 200; queries.length = 0;
    const { db, raw } = sqliteDb();
    const env = { DB: db, GITHUB_TOKEN: "t", GITHUB_OWNER: "o" } as unknown as Env;
    world.nodes = [node("hub", { notesText: notes("Building") }), node("site", { description: null }), node("lichenvpn", { isPrivate: true, notesText: notes("Building") })];
    await syncGithub(env, new Date("2026-12-16T00:00:01Z"));
    expect(queries.some((q) => q.includes("docs/next-session.md") && q.includes("viewer"))).toBe(false); // never part of the heavy repo-list query
    const notesCall = queries.find((q) => q.includes("repository(owner:"))!;
    expect(notesCall.match(/repository\(/g)).toHaveLength(2); // hub + site; the private repo is not asked for

    const ps = await get(env, "/api/projects");
    expect(ps.map((p: any) => [p.name, p.stage, p.stageUpdated])).toEqual([["hub", "Building", "2026-12-13"], ["site", null, null]]);
    const health = await get(env, "/api/health");
    expect(health.gaps).toEqual({ noBlurb: ["site"], noStage: ["site"] });

    // Every table, every column: no private name and no line other than the stage word / date.
    const tables = (raw.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => t.name);
    const dump = JSON.stringify(tables.map((t) => raw.prepare(`SELECT * FROM "${t}"`).all()));
    expect(dump).not.toMatch(/lichenvpn|SECRET/);

    // A session writes "Shipped" and pushes: the next sync shows it. Then "Scrapped": the project leaves the hub.
    world.nodes = [node("hub", { notesText: notes("Shipped", "2026-12-17") }), node("site", { description: null }), node("other")];
    await syncGithub(env, new Date("2026-12-17T00:00:01Z"));
    expect((await get(env, "/api/projects")).find((p: any) => p.name === "hub")).toMatchObject({ stage: "Shipped", stageUpdated: "2026-12-17" });
    world.nodes = [node("hub", { notesText: notes("Scrapped") }), node("site", { description: null }), node("other")];
    await syncGithub(env, new Date("2026-12-18T00:00:01Z"));
    expect(await names(env)).toEqual(["other", "site"]);
  });

  it("a failed notes call never fails the sync: stored stages stay, Scrapped stays hidden, and the log says why", async () => {
    stub(); world.notesStatus = 200;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { db } = sqliteDb();
    const env = { DB: db, GITHUB_TOKEN: "t", GITHUB_OWNER: "o" } as unknown as Env;
    world.nodes = [node("hub", { notesText: notes("Building") }), node("old", { notesText: notes("Scrapped") }), node("site")];
    await syncGithub(env, new Date("2026-12-16T00:00:01Z"));
    expect(await names(env)).toEqual(["hub", "site"]);

    // GitHub is slow on the notes call: the repo list still syncs (new repo appears), hub keeps its stage, old stays hidden.
    world.notesStatus = 502;
    world.nodes = [...world.nodes, node("fresh")];
    await expect(syncGithub(env, new Date("2026-12-16T01:00:01Z"))).resolves.toBeUndefined();
    expect(await names(env)).toEqual(["fresh", "hub", "site"]);
    expect((await get(env, "/api/projects")).find((p: any) => p.name === "hub")).toMatchObject({ stage: "Building", stageUpdated: "2026-12-13" });
    expect(warn).toHaveBeenCalledWith("progress notes sync failed: http (graphql 502), keeping stored stages");

    // Back to normal: old's notes now say Building again, so it returns.
    world.notesStatus = 200;
    world.nodes = world.nodes.map((n) => (n.name === "old" ? node("old", { notesText: notes("Building") }) : n));
    await syncGithub(env, new Date("2026-12-16T02:00:01Z"));
    expect(await names(env)).toEqual(["fresh", "hub", "old", "site"]);
  });
});
