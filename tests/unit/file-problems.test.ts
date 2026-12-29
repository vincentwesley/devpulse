import { afterEach, describe, expect, it, vi } from "vitest";
import { handleApi } from "../../src/worker/api";
import { syncGithub } from "../../src/worker/github";
import type { Env } from "../../src/worker/env";
import { devpulseProblem, ntPart, readmeLead, type GqlRepo } from "../../src/worker/lib/github-parse";
import { hubFilesOf } from "../../src/worker/lib/jobs";
import { blobsData } from "./_gql";
import { sqliteDb } from "./_sqlite";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("devpulseProblem", () => {
  const p = (o: unknown) => devpulseProblem(JSON.stringify(o));
  it("says nothing about a missing file, an empty object or a file that is used whole", () => {
    expect(devpulseProblem(null)).toBeNull();
    expect(p({})).toBeNull();
    expect(p({ deps: [], showcase: { tagline: "Hi", image: "docs/a.png", site: "https://a.dev", featured: false, links: [{ label: "Docs", url: "https://a.dev/docs" }] } })).toBeNull();
  });
  it("names each field the hub drops, never its text", () => {
    expect(devpulseProblem("{ nope")).toBe("not valid JSON, nothing in it is used");
    expect(p([1])).toBe("not a JSON object, nothing in it is used");
    expect(p({ showcase: "x" })).toBe("not used because it isn't valid: showcase");
    expect(p({ deps: ["http://a.dev"], showcase: { tagline: "secretish ".repeat(20), image: "../x.png", site: "http://a.dev", featured: "yes", links: [{ label: "ok", url: "https://a.dev" }, { label: "bad", url: "http://a.dev" }] } }))
      .toBe("not used because it isn't valid: deps, showcase.tagline, showcase.image, showcase.site, showcase.featured, showcase.links");
    expect(p({ deps: "x" })).toBe("not used because it isn't valid: deps");
  });
});

describe("notes without a stage", () => {
  it("tells no Status line from one the hub can't read", () => {
    expect(ntPart(null).bad).toBeUndefined();
    expect(ntPart("## Status\n- Status: Shipped\n").bad).toBeUndefined();
    expect(ntPart("# Notes\n\nHello\n").bad).toBe("no Status line near the top");
    expect(ntPart("## Status\n- Status: Vibing\n").bad).toContain("isn't a known stage");
    expect(ntPart("Status: Shipped\n").bad).toContain("isn't under");
  });
});

describe("readmeLead", () => {
  it("takes the first real paragraph, one line, cut at a word", () => {
    expect(readmeLead("Demo\n\n- a bullet that is long enough to count\n\nA small tool that does one thing well.\n\nMore.")).toBe("A small tool that does one thing well.");
    const long = readmeLead("word ".repeat(100).trim())!;
    expect(long.length).toBeLessThanOrEqual(200);
    expect(long.endsWith("word…")).toBe(true);
    for (const none of [null, "", "Short", "- only\n- bullets that are long enough here"]) expect(readmeLead(none)).toBeNull();
  });
});

const at = "2026-12-20T10:00:00Z";
interface F { dp?: string; rm?: string; nt?: string; rmSize?: number }
const repo = (name: string, f: F, o: Partial<GqlRepo> = {}): GqlRepo => {
  const blob = (t: string | undefined, size?: number) => (t === undefined ? null : { text: t, byteSize: size ?? t.length, oid: `${name}-${t.length}-${size ?? ""}` });
  return { id: `id-${name}`, nameWithOwner: `o/${name}`, name, isPrivate: false, isArchived: false, pushedAt: at, updatedAt: at, description: null, homepageUrl: null, repositoryTopics: { nodes: [] }, languages: { edges: [] },
    object: blob(f.dp), readme: blob(f.rm, f.rmSize), notes: blob(f.nt), defaultBranchRef: { target: { history: { totalCount: 0, nodes: [] } } }, ...o } as unknown as GqlRepo;
};
function hub(nodes: () => GqlRepo[]) {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => {
    const { query: q, variables } = JSON.parse(init.body as string) as { query: string; variables: Record<string, string> };
    calls.push(q);
    if (q.includes("repository(owner:")) return new Response(JSON.stringify(blobsData(nodes(), q, variables)));
    if (q.includes("contributionCalendar")) return new Response(JSON.stringify({ data: { user: { contributionsCollection: { contributionCalendar: { weeks: [] } } } } }));
    return new Response(JSON.stringify({ data: { viewer: { repositories: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: nodes().filter((n) => n.isPrivate === q.includes("privacy:PRIVATE")) } } } }));
  });
  const { db } = sqliteDb();
  const env = { DB: db, GITHUB_TOKEN: "t", GITHUB_OWNER: "o" } as unknown as Env;
  return { calls, sync: (h: number) => syncGithub(env, new Date(Date.UTC(2026, 11, 21, h, 0, 1))), get: async (p: string) => (await handleApi(new Request(`https://x.test${p}`), env)) };
}
const OK = "## Status\n- Status: Building\n";

describe("/api/health files", () => {
  it("lists each public repo's broken files, keeps them while nothing changed, clears a fixed one, and asks GitHub nothing more", async () => {
    let f: Record<string, F> = {
      good: { dp: "{}", nt: OK }, broken: { dp: "{", nt: OK }, dropped: { dp: JSON.stringify({ showcase: { image: "/abs.png" } }), nt: OK }, silent: { nt: "# Notes\n" },
      big: { rm: "x", rmSize: 40_000, nt: OK }, bare: {},
    };
    const h = hub(() => [...Object.entries(f).map(([n, x]) => repo(n, x)), repo("hush", { dp: "{" }, { isPrivate: true })]);
    const files = async () => ((await (await h.get("/api/health")).json()) as { files: { repo: string; file: string; problem: string }[] | null }).files;
    expect(await files()).toBeNull(); // before the first sync
    await h.sync(1);
    const want = [
      { repo: "big", file: "README.md", problem: "over 32 KB, not read" },
      { repo: "broken", file: ".devpulse.json", problem: "not valid JSON, nothing in it is used" },
      { repo: "dropped", file: ".devpulse.json", problem: "not used because it isn't valid: showcase.image" },
      { repo: "silent", file: "docs/next-session.md", problem: "no Status line near the top" },
    ];
    expect(await files()).toEqual(want);
    const n = h.calls.length;
    await h.sync(2); // unchanged files come from the cache: still listed (2 lists + the second notes path of the repo with none)
    expect(await files()).toEqual(want);
    expect(h.calls.length - n).toBeLessThanOrEqual(n);
    f = { ...f, broken: { dp: "{ }", nt: OK } };
    await h.sync(3);
    expect((await files())!.map((x) => x.repo)).toEqual(["big", "dropped", "silent"]);
  });
  it("reads only a well-formed list back", () => {
    expect(hubFilesOf(null)).toBeNull();
    expect(hubFilesOf("nope")).toBeNull();
    expect(hubFilesOf(JSON.stringify({ noBlurb: [] }))).toBeNull(); // written by an older deploy
    expect(hubFilesOf(JSON.stringify({ files: [{ repo: "a", file: "f", problem: "p", extra: 1 }, { repo: 1 }, null] }))).toEqual([{ repo: "a", file: "f", problem: "p" }]);
  });
});

describe("a project with no blurb of its own", () => {
  it("shows its README's first paragraph in the list, on its card and in the shared link; a description or tagline wins", async () => {
    const rm = "# Title\n\nCounts the ways a queue can go wrong.\n\nSecond paragraph.\n";
    const h = hub(() => [repo("bare", { rm }), repo("said", { rm }, { description: "Its own words." }), repo("tag", { rm, dp: JSON.stringify({ showcase: { tagline: "A tagline" } }) }), repo("empty", {})]);
    await h.sync(1);
    const ps = Object.fromEntries(((await (await h.get("/api/projects")).json()) as { name: string; description: string | null }[]).map((p) => [p.name, p.description]));
    expect(ps).toEqual({ bare: "Counts the ways a queue can go wrong.", said: "Its own words.", tag: null, empty: null });
    expect(await (await h.get("/card/bare.svg")).text()).toContain("Counts the ways a queue can go wrong.");
    expect(await (await h.get("/card/tag.svg")).text()).not.toContain("Counts the ways");
  });
});

describe("a repo that is archived", () => {
  it("leaves the hub at the next sync, page, card, badge, cover, feed and health lists included, and comes back when unarchived", async () => {
    let isArchived = false;
    const rm = "# Old\n\nAn old project with a long enough paragraph.\n\n![x](docs/a.png)\n";
    const h = hub(() => [repo("hub", {}), repo("other", {}), repo("oldie", { rm, dp: "{" }, { isArchived })]);
    await h.sync(1);
    expect((await h.get("/badge/oldie.svg")).status).toBe(200);
    isArchived = true;
    await h.sync(2);
    for (const p of ["/badge/oldie.svg", "/card/oldie.svg", "/img/oldie"]) expect((await h.get(p)).status, p).toBe(404);
    for (const p of ["/api/projects", "/api/health", "/api/status", "/api/commits", "/feed.xml"]) expect(await (await h.get(p)).text(), p).not.toContain("oldie");
    isArchived = false;
    await h.sync(3);
    expect((await h.get("/badge/oldie.svg")).status).toBe(200);
  });
});
