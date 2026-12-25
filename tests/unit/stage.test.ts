import { afterEach, describe, expect, it, vi } from "vitest";
import { handleApi } from "../../src/worker/api";
import { blobsQuery, syncGithub, wantedFiles } from "../../src/worker/github";
import { extraFromRow, extraFromText, hubGaps, isEligible, mapRepos, noteCandidates, parseShowcase, parseStage, readmeImage, siteUrl, type GqlRepo } from "../../src/worker/lib/github-parse";
import { blobsData, listNode } from "./_gql";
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
  it("only reads Status blocks and stops each one at the next heading", () => {
    expect(parseStage("## Status\n- Updated: 2026-10-01\n## Later\n- Status: Shipped\n")).toEqual({ stage: null, updated: "2026-10-01" });
    expect(parseStage(`${"x\n".repeat(4000)}## Status\n- Status: Shipped\n`).stage).toBeNull(); // past the scan window
  });
});

// Formats found on real branches of Vin's public repos (audit 2026-12-21, docs/HUB-COVERAGE.md); shapes kept, wording shortened.
describe("parseStage on real formats", () => {
  it("two Status blocks left by a merge (mosspdf IFC branch): the newest block wins, whichever comes first", () => {
    const newerFirst = "# MossPDF\n\n## Status\n- Status: In review\n- Updated: 2026-12-17\n- This session: IFC\n\nContinue work on MossPDF.\n\n## Status\n- Status: In review\n- Updated: 2026-12-14\n- This session: v3.1\n\n## Before anything\n";
    expect(parseStage(newerFirst)).toEqual({ stage: "In review", updated: "2026-12-17" });
    const newerSecond = "## Status\n- Status: In review\n- Updated: 2026-12-14\n\n## Status\n- Status: Shipped\n- Updated: 2026-12-17\n";
    expect(parseStage(newerSecond)).toEqual({ stage: "Shipped", updated: "2026-12-17" });
    const tie = "## Status\n- Status: Building\n- Updated: 2026-12-14\n## Status\n- Status: Shipped\n- Updated: 2026-12-14\n";
    expect(parseStage(tie).stage).toBe("Building"); // same date: the first block stays
    const undatedFirst = "## Status\n- Status: Building\n## Status\n- Status: Paused\n- Updated: 2026-12-01\n";
    expect(parseStage(undatedFirst)).toEqual({ stage: "Paused", updated: "2026-12-01" }); // a dated block beats an undated one
    const emptyFirst = "## Status\n- This session: nothing\n## Status\n- Status: Shipped\n- Updated: 2026-12-02\n";
    expect(parseStage(emptyFirst)).toEqual({ stage: "Shipped", updated: "2026-12-02" }); // a block with no stage never wins over one with
    const stagelessSecond = "## Status\n- Status: Building\n- Updated: 2026-12-01\n## Status\n- Updated: 2026-12-20\n";
    expect(parseStage(stagelessSecond)).toEqual({ stage: "Building", updated: "2026-12-01" }); // stage and date always come from one block
  });
  it("a day-month-year date (tiny-gpt-lab MVP branch: \"Updated: 18 Dec 2026\")", () => {
    expect(parseStage("## Status\n- Status: Building\n- Updated: 18 Dec 2026\n").updated).toBe("2026-12-18");
    expect(parseStage("## Status\n- Updated: 3 December 2026 (late)\n").updated).toBe("2026-12-03");
    expect(parseStage("## Status\n- Updated: 31 Feb 2026\n").updated).toBeNull(); // not a real date
    expect(parseStage("## Status\n- Updated: 18 Smarch 2026\n").updated).toBeNull();
  });
  it("a Status line that opens with no stage word but waits on a merge (tiny-gpt-lab MVP branch) is In review", () => {
    expect(parseStage("## Status\n- Status: MVP built, waiting on Vin to merge the draft PR and connect Cloudflare Pages\n").stage).toBe("In review");
    expect(parseStage("## Status\n- Status: v2 ready, awaiting review\n").stage).toBe("In review");
    expect(parseStage("## Status\n- Status: Paused, waiting on Vin to merge the fix\n").stage).toBe("Paused"); // the opening word still wins
    expect(parseStage("## Status\n- Status: MVP built\n").stage).toBeNull(); // no review wording, no guess
  });
  it("notes at docs/prompts/next-session.md (MetaLensVGC) parse like any other", () => {
    expect(parseStage("## Status\n- Status: Shipped\n- Updated: 2026-12-19\n- Next step: none. Only fix real bugs.\n\n## Handover: v1.20.0 (2026-12-12, in review)\n")).toEqual({ stage: "Shipped", updated: "2026-12-19" });
  });
});

// A repo node with its files' text (.devpulse.json as `object`, README as `readme`, docs/next-session.md as `notes`).
// The light repo list only sees their sizes (listNode); the separate files call serves the text (blobsData).
type Node = GqlRepo;
const node = (name: string, o: Partial<GqlRepo> & { notesText?: string } = {}): Node => {
  const { notesText, ...rest } = o;
  return {
    id: `id-${name}`, nameWithOwner: `o/${name}`, name, isPrivate: false, isArchived: false, pushedAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
    description: `${name} desc`, repositoryTopics: { nodes: [] }, languages: { edges: [{ size: 5, node: { name: "TypeScript", color: null } }] },
    defaultBranchRef: { target: { statusCheckRollup: { state: "SUCCESS" }, history: { totalCount: 3, nodes: [] } } },
    ...(notesText === undefined ? {} : { notes: { text: notesText } }),
    ...rest,
  };
};
const map = (ns: Node[]) => mapRepos(ns, Infinity);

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
    const ns = [node("quiet-repo", { isPrivate: true }), node("hub", { notesText: notes("Shipped") })];
    const { pub, priv } = mapRepos(ns, Infinity, new Map([["o/quiet-repo", { ...extraFromText(null, null, null), stage: "Scrapped" }], ["o/hub", extraFromText(null, null, notes("Shipped"))]]));
    expect(pub.map((p) => p.name)).toEqual(["hub"]);
    expect(priv.repos).toBe(1); // private repos are counted whatever their notes say: their notes are never read
    expect(JSON.stringify({ pub, priv })).not.toMatch(/quiet-repo|SECRET/);
  });
  it("lists projects whose notes are older than their newest default-branch commit", () => {
    const at = (ts: string) => ({ repo: "o/x", sha: ts, message: "m", author: "a", ts, url: "" });
    const pub = [
      { name: "fresh", stage: "Shipped", stage_updated: "2026-12-01", commits: [at("2026-12-10T05:00:00Z")] },
      { name: "edge", stage: "Shipped", stage_updated: "2026-12-01", commits: [at("2026-12-15T23:59:00Z")] }, // exactly 14 days: not stale
      { name: "stale", stage: "Building", stage_updated: "2026-11-01", commits: [at("2026-11-02T00:00:00Z"), at("2026-12-17T03:00:00Z")] },
      { name: "nostage", stage: null, stage_updated: null, commits: [at("2026-12-17T03:00:00Z")] },
      { name: "nocommits", stage: "Next", stage_updated: "2026-01-01", commits: [] },
      { name: "baddate", stage: "Next", stage_updated: "2026-01-01", commits: [at("not a date")] },
    ].map((r) => ({ description: "d", showcase: { featured: false, tagline: null, image: null, links: [] }, ...r })) as unknown as Parameters<typeof hubGaps>[0];
    expect(hubGaps(pub).staleStage).toEqual(["stale"]);
    expect(hubGaps(pub, 60).staleStage).toEqual([]);
  });
  it("lists public projects with no blurb, no stage or no cover", () => {
    const { pub } = map([
      node("a", { description: null, notesText: notes("Next") }),
      node("b", { description: null, object: { text: JSON.stringify({ showcase: { tagline: "B tagline" } }) } }),
      node("c", { notesText: notes("Shipped"), object: { text: JSON.stringify({ showcase: { image: "docs/c.png" } }) } }),
    ]);
    expect(hubGaps(pub)).toEqual({ noBlurb: ["a"], noStage: ["b"], staleStage: [], noCover: ["a", "b"], maybeStale: [], idleBuilding: [] });
    expect(hubGapsOf(JSON.stringify(hubGaps(pub)))).toEqual({ noBlurb: ["a"], noStage: ["b"], staleStage: [], noCover: ["a", "b"], maybeStale: [], idleBuilding: [] });
    expect(hubGapsOf(JSON.stringify({ noBlurb: ["a"], noStage: [] }))).toEqual({ noBlurb: ["a"], noStage: [], staleStage: [], noCover: [], maybeStale: [], idleBuilding: [] }); // row written before the later lists existed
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

describe("repo files query", () => {
  it("passes names as variables, never inside the query text, and asks only for the files it needs", () => {
    const { query, variables } = blobsQuery([{ full: "o/hub", files: ["dp", "rm", "nt"] }, { full: 'o/we"ird', files: ["nt"] }]);
    expect(query).not.toContain("hub");
    expect(query).not.toContain("we\"ird");
    expect(variables).toEqual({ o0: "o", n0: "hub", o1: "o", n1: 'we"ird' });
    expect(query).toContain('r1:repository(owner:$o1,name:$n1){nt:object(expression:"HEAD:docs/next-session.md"){...on Blob{text}}}');
    expect(query.match(/\.devpulse\.json/g)).toHaveLength(1);
  });
  it("asks the second notes path with its size, so a big file's text can be dropped", () => {
    const { query } = blobsQuery([{ full: "o/metalens", files: ["np"] }]);
    expect(query).toContain('np:object(expression:"HEAD:docs/prompts/next-session.md"){...on Blob{byteSize text}}');
    expect(query).not.toContain("HEAD:docs/next-session.md");
  });
  it("fetches a file only when the repo list showed it exists within its size limit", () => {
    const n = node("hub");
    expect(wantedFiles(n)).toEqual(["np"]); // no docs/next-session.md: try docs/prompts/next-session.md instead
    expect(wantedFiles({ ...n, notes: null })).toEqual(["np"]);
    expect(wantedFiles({ ...n, object: { byteSize: 100 }, readme: { byteSize: 5_000 }, notes: { byteSize: 900 } })).toEqual(["dp", "rm", "nt"]);
    expect(wantedFiles({ ...n, object: { byteSize: 9_000 }, readme: { byteSize: 40_000 }, notes: { byteSize: 40_000 } })).toEqual([]); // too big, not swapped for the other path
    expect(wantedFiles({ ...n, object: null, readme: null, notes: { byteSize: 0 } })).toEqual(["nt"]);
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
      return new Response(JSON.stringify(blobsData(world.nodes, q, variables)));
    }
    const body = q.includes("contributionCalendar")
      ? { data: { user: { contributionsCollection: { contributionCalendar: { weeks: [] } } } } }
      : { data: { viewer: { repositories: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: world.nodes.map(listNode) } } } };
    return new Response(JSON.stringify(body));
  });
  const get = async (env: Env, path: string) => (await handleApi(new Request(`https://x.test${path}`), env)).json() as Promise<any>;
  const names = async (env: Env) => (await get(env, "/api/projects")).map((p: any) => p.name);

  it("stores the stage, serves it, follows a change on the next sync and never reads private notes", async () => {
    stub(); world.notesStatus = 200; queries.length = 0;
    const { db, raw } = sqliteDb();
    const env = { DB: db, GITHUB_TOKEN: "t", GITHUB_OWNER: "o" } as unknown as Env;
    world.nodes = [node("hub", { notesText: notes("Building") }), node("site", { description: null }), node("quiet-repo", { isPrivate: true, notesText: notes("Building") })];
    await syncGithub(env, new Date("2026-12-16T00:00:01Z"));
    const list = queries.find((q) => q.includes("viewer"))!;
    expect(list).not.toMatch(/\btext\b/); // the repo list only asks for file sizes, never file text
    const filesCall = queries.find((q) => q.includes("repository(owner:"))!;
    expect(filesCall.match(/repository\(/g)).toHaveLength(2); // hub's notes, and site's second notes path (it has no docs/next-session.md); the private repo is never asked for
    expect(filesCall.match(/docs\/prompts\/next-session\.md/g)).toHaveLength(1);

    const ps = await get(env, "/api/projects");
    expect(ps.map((p: any) => [p.name, p.stage, p.stageUpdated])).toEqual([["hub", "Building", "2026-12-13"], ["site", null, null]]);
    const health = await get(env, "/api/health");
    expect(health.gaps).toEqual({ noBlurb: ["site"], noStage: ["site"], staleStage: [], noCover: ["hub", "site"], maybeStale: [], idleBuilding: [] });

    // Every table, every column: no private name and no line other than the stage word / date.
    const tables = (raw.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => t.name);
    const dump = JSON.stringify(tables.map((t) => raw.prepare(`SELECT * FROM "${t}"`).all()));
    expect(dump).not.toMatch(/quiet-repo|SECRET/);

    // A session writes "Shipped" and pushes: the next sync shows it. Then "Scrapped": the project leaves the hub.
    world.nodes = [node("hub", { notesText: notes("Shipped", "2026-12-17") }), node("site", { description: null }), node("other")];
    await syncGithub(env, new Date("2026-12-17T00:00:01Z"));
    expect((await get(env, "/api/projects")).find((p: any) => p.name === "hub")).toMatchObject({ stage: "Shipped", stageUpdated: "2026-12-17" });
    world.nodes = [node("hub", { notesText: notes("Scrapped") }), node("site", { description: null }), node("other")];
    await syncGithub(env, new Date("2026-12-18T00:00:01Z"));
    expect(await names(env)).toEqual(["other", "site"]);
  });

  it("a failed files call never fails the sync: stored stages stay, Scrapped stays hidden, and the log says why", async () => {
    stub(); world.notesStatus = 200;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { db, raw } = sqliteDb();
    const env = { DB: db, GITHUB_TOKEN: "t", GITHUB_OWNER: "o" } as unknown as Env;
    const dp = { text: JSON.stringify({ deps: ["https://www.githubstatus.com"], showcase: { tagline: "Hub tagline" } }) };
    world.nodes = [node("hub", { notesText: notes("Building"), object: dp, readme: { text: "# Hub\n\nThe hub readme.\n" } }), node("old", { notesText: notes("Scrapped") }), node("site")];
    await syncGithub(env, new Date("2026-12-16T00:00:01Z"));
    expect(await names(env)).toEqual(["hub", "site"]);

    // GitHub is slow on the notes call: the repo list still syncs (new repo appears), hub keeps its stage, old stays hidden.
    world.notesStatus = 502;
    world.nodes = [...world.nodes, node("fresh")];
    await expect(syncGithub(env, new Date("2026-12-16T01:00:01Z"))).resolves.toBeUndefined();
    expect(await names(env)).toEqual(["fresh", "hub", "site"]);
    expect((await get(env, "/api/projects")).find((p: any) => p.name === "hub")).toMatchObject({ stage: "Building", stageUpdated: "2026-12-13" });
    expect(warn).toHaveBeenCalledWith("repo files sync failed: http (graphql 502), keeping stored project data");

    // The rest of each project's file data stays too (tagline, deps, README excerpt).
    expect(raw.prepare("SELECT tagline, deps, readme_excerpt FROM projects WHERE repo='o/hub'").get()).toEqual({ tagline: "Hub tagline", deps: '["https://www.githubstatus.com"]', readme_excerpt: "The hub readme." });

    // Back to normal: old's notes now say Building again, so it returns.
    world.notesStatus = 200;
    world.nodes = world.nodes.map((n) => (n.name === "old" ? node("old", { notesText: notes("Building") }) : n));
    await syncGithub(env, new Date("2026-12-16T02:00:01Z"));
    expect(await names(env)).toEqual(["fresh", "hub", "old", "site"]);
  });

  it("reads docs/prompts/next-session.md when a repo has no docs/next-session.md, and drops it when it is too big", async () => {
    stub(); world.notesStatus = 200; queries.length = 0;
    const { db } = sqliteDb();
    const env = { DB: db, GITHUB_TOKEN: "t", GITHUB_OWNER: "o" } as unknown as Env;
    const alt = (text: string, byteSize?: number) => ({ notesAlt: { text, ...(byteSize === undefined ? {} : { byteSize }) } }) as Partial<Node>;
    world.nodes = [
      node("metalens", alt(notes("Shipped", "2026-12-19"))),
      node("both", { notesText: notes("Building"), ...alt(notes("Shipped")) }), // docs/next-session.md wins; the other path is never asked
      node("huge", alt(notes("Shipped"), 40_000)),
      node("gone", alt(notes("Scrapped"))),
    ];
    await syncGithub(env, new Date("2026-12-21T00:00:01Z"));
    const ps = await get(env, "/api/projects");
    expect(ps.map((p: any) => [p.name, p.stage, p.stageUpdated])).toEqual([["both", "Building", "2026-12-13"], ["huge", null, null], ["metalens", "Shipped", "2026-12-19"]]);
    const filesCall = queries.find((q) => q.includes("repository(owner:"))!;
    expect(filesCall.match(/docs\/prompts\/next-session\.md/g)).toHaveLength(3); // metalens, huge, gone; not both
  });
  it("a live site named in .devpulse.json gets the link (and uptime) when the repo has no GitHub Website, and keeps it on a failed files call", async () => {
    stub(); world.notesStatus = 200;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { db, raw } = sqliteDb();
    const env = { DB: db, GITHUB_TOKEN: "t", GITHUB_OWNER: "o" } as unknown as Env;
    const dp = (site: string) => ({ object: { text: JSON.stringify({ showcase: { site } }) } }) as Partial<Node>;
    world.nodes = [
      node("pages", dp("https://pages.example.dev")), // no Website field: the file's site is used
      node("both", { homepageUrl: "https://www.example.com", ...dp("https://other.example.dev") }), // the Website field wins
      node("plain"), // neither: no site, as before
    ];
    await syncGithub(env, new Date("2026-12-23T00:00:01Z"));
    const url = () => Object.fromEntries((raw.prepare("SELECT name, url FROM projects ORDER BY name").all() as { name: string; url: string | null }[]).map((r) => [r.name, r.url]));
    expect(url()).toEqual({ both: "https://www.example.com", pages: "https://pages.example.dev", plain: null });
    expect((await get(env, "/api/projects")).find((p: any) => p.name === "pages").url).toBe("https://pages.example.dev");

    // GitHub fails the files call: the site read from the file last time stays (no blank link, uptime keeps checking it).
    world.notesStatus = 502;
    await syncGithub(env, new Date("2026-12-23T01:00:01Z"));
    expect(url()).toEqual({ both: "https://www.example.com", pages: "https://pages.example.dev", plain: null });

    // Files back: removing the site from the file removes the link.
    world.notesStatus = 200;
    world.nodes = world.nodes.map((n) => (n.name === "pages" ? node("pages") : n));
    await syncGithub(env, new Date("2026-12-23T02:00:01Z"));
    expect(url().pages).toBeNull();
  });
});

describe("showcase.site (live site from .devpulse.json)", () => {
  const site = (v: unknown) => parseShowcase(JSON.stringify({ showcase: { site: v } })).site;
  it("keeps only a plain https URL", () => {
    expect(site("https://raftkeep.pages.dev")).toBe("https://raftkeep.pages.dev");
    expect(site("  https://x.pages.dev/app/  ")).toBe("https://x.pages.dev/app/");
    for (const bad of ["http://x.dev", "javascript:alert(1)", "https://user:pw@x.dev", "https://x.dev/\u0000", `https://x.dev/${"a".repeat(300)}`, "x.dev", 42, null, ["https://x.dev"]])
      expect(site(bad)).toBeNull();
    expect(parseShowcase("{}").site).toBeNull();
  });
  it("is used only when the GitHub Website field is missing or not https, and never for a private repo", () => {
    const ex = (s: string) => extraFromText(JSON.stringify({ showcase: { site: s } }), null, null);
    const ns = [
      node("a"), node("b", { homepageUrl: "https://gh.example.com" }), node("c", { homepageUrl: "http://insecure.example.com" }),
      node("d", { homepageUrl: "   " }), node("secret", { isPrivate: true }),
    ];
    const { pub } = mapRepos(ns, Infinity, new Map(["a", "b", "c", "d", "secret"].map((n) => [`o/${n}`, ex(`https://${n}.pages.dev`)])));
    expect(Object.fromEntries(pub.map((p) => [p.name, siteUrl(p)]))).toEqual({ a: "https://a.pages.dev", b: "https://gh.example.com", c: "https://c.pages.dev", d: "https://d.pages.dev" });
    expect(JSON.stringify(pub)).not.toMatch(/secret/);
  });
  it("a stored project row gives its stored site back as the fallback", () => {
    const row = { deps: null, tagline: null, featured: 0, cover_path: null, links_json: null, readme_excerpt: null, stage: null, stage_updated: null };
    expect(extraFromRow({ ...row, url: "https://kept.pages.dev" }).showcase.site).toBe("https://kept.pages.dev");
    expect(extraFromRow({ ...row, url: null }).showcase.site).toBeNull();
    expect(extraFromRow({ ...row, url: "ftp://nope" }).showcase.site).toBeNull();
  });
});

describe("cover from the README (when .devpulse.json names none)", () => {
  it("takes the first picture the README shows from its own repo, a still one before a GIF", () => {
    expect(readmeImage("# X\n\n![Demo](docs/demo.gif)\n\n![Shot](./docs/shot.png)\n")).toBe("docs/shot.png");
    expect(readmeImage("![Demo](docs/demo.gif)")).toBe("docs/demo.gif"); // only a GIF: use it
    expect(readmeImage('<p align="center"><img width="600" src="docs/img/hero.jpg" alt="x"></p>')).toBe("docs/img/hero.jpg");
    expect(readmeImage('![a](<docs/a b.png>) ![t](docs/t.webp "title") ![q](docs/q.png?raw=true#x)')).toBe("docs/t.webp");
    expect(readmeImage("![q](docs/q.png?raw=true)")).toBe("docs/q.png");
  });
  it("skips other sites, SVG, paths that leave the repo, code blocks and comments", () => {
    const md = [
      "[![CI](https://github.com/o/r/actions/workflows/ci.yml/badge.svg)](https://github.com/o/r/actions)",
      "![bench](bench/results.svg)", "![up](../other/x.png)", "![abs](/docs/x.png)", "![data](data:image/png;base64,AAAA)",
      "![remote](https://user-images.githubusercontent.com/1/x.png)", "![proto](//cdn.example/x.png)",
      "```md", "![in code](docs/code.png)", "```", "<!-- ![hidden](docs/hidden.png)", "still hidden ![h2](docs/h2.png) -->",
      "![real](docs/real.png)",
    ].join("\n");
    expect(readmeImage(md)).toBe("docs/real.png");
    expect(readmeImage("no pictures here")).toBeNull();
    expect(readmeImage(null)).toBeNull();
  });
  it("feeds the cover, and .devpulse.json still wins", () => {
    expect(extraFromText(null, "![s](docs/s.png)", null).showcase.image).toBe("docs/s.png");
    expect(extraFromText(JSON.stringify({ showcase: { image: "docs/own.jpg" } }), "![s](docs/s.png)", null).showcase.image).toBe("docs/own.jpg");
    const { pub } = map([node("pic", { readme: { text: "# Pic\n\n![s](docs/s.png)\n" } }), node("none")]);
    expect(pub.map((p) => [p.name, p.showcase.image])).toEqual([["pic", "docs/s.png"], ["none", null]]);
    expect(hubGaps(pub).noCover).toEqual(["none"]);
  });
  it("stays fast on a hostile README (the cron has 10 ms of CPU)", () => {
    for (const md of ["![".repeat(16_000), "<img ".repeat(6_000), "<!--".repeat(8_000), "```\n".repeat(8_000), `![a](${"x".repeat(32_000)}`, `${"![".repeat(500)}](docs/x.png)\n`.repeat(30)]) {
      const t = performance.now();
      readmeImage(md);
      expect(performance.now() - t).toBeLessThan(50); // generous for slow CI machines; about 1 ms here
    }
  });
});
