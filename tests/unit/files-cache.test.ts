import { afterEach, describe, expect, it, vi } from "vitest";
import { FILES_PARSE, githubTick, planFiles, readFilesCache, syncGithub } from "../../src/worker/github";
import type { Env } from "../../src/worker/env";
import { sqliteDb } from "./_sqlite";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// A repo's files (.devpulse.json, README, progress notes) are read again only when one of their git ids changed:
// the cron has 10 ms of CPU and reading every README was most of a full sync's.
type Files = { dp?: string; rm?: string; nt?: string };
const files: Record<string, Files & { ids: Record<string, string> }> = {};
const node = (name: string) => {
  const f = files[name], blob = (k: "dp" | "rm" | "nt") => (f[k] == null ? null : { byteSize: f[k]!.length, oid: f.ids[k] });
  return {
    id: `I_${name}`, nameWithOwner: `o/${name}`, name, isPrivate: false, isArchived: false, pushedAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z",
    repositoryTopics: { nodes: [] }, defaultBranchRef: { target: { history: { totalCount: 1, nodes: [] } } },
    object: blob("dp"), readme: blob("rm"), notes: blob("nt"),
  };
};
const set = (name: string, f: Files) => { files[name] = { ...f, ids: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, `id-${v.length}-${v.slice(0, 12)}`])) }; };
const queries: string[] = [];
const stub = (fail = false) => {
  const asked: string[][] = [];
  vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => {
    const { query, variables } = JSON.parse(init.body as string);
    if (query.includes("repository(owner:")) {
      queries.push(query);
      asked.push(Object.entries(variables).filter(([k]) => k.startsWith("n")).map(([, v]) => v as string));
      if (fail) return new Response("", { status: 502 });
      const data: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(variables)) if (k.startsWith("n")) { const f = files[v as string]; data[`r${k.slice(1)}`] = { dp: f.dp ? { text: f.dp } : null, rm: f.rm ? { text: f.rm } : null, nt: f.nt ? { text: f.nt } : null }; }
      return new Response(JSON.stringify({ data }));
    }
    if (query.includes("contributionCalendar")) return new Response(JSON.stringify({ data: { user: { contributionsCollection: { contributionCalendar: { weeks: [] } } } } }));
    return new Response(JSON.stringify({ data: { viewer: { repositories: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: Object.keys(files).sort().map(node) } } } }));
  });
  return asked;
};
const mk = () => { const s = sqliteDb(); s.raw.exec("INSERT INTO commits_daily (date,count) VALUES ('2026-10-01',1)"); return { ...s, env: { DB: s.db, GITHUB_TOKEN: "t", GITHUB_OWNER: "o" } as unknown as Env }; };
const rowsOf = (raw: any) => (raw.prepare("SELECT * FROM projects ORDER BY repo").all() as any[]).map(({ updated_at, ...r }) => r);
const shown = (raw: any) => Object.fromEntries((raw.prepare("SELECT name, tagline, readme_excerpt, stage FROM projects").all() as any[]).map((r) => [r.name, { tagline: r.tagline, readme: r.readme_excerpt, stage: r.stage }]));
const hour = (h: number, m = 15) => new Date(Date.UTC(2026, 9, 5, h, m));

describe("repo files cache", () => {
  it("reads only the repos whose files changed, and shows the same data as a full read", async () => {
    for (const k of Object.keys(files)) delete files[k];
    set("alpha", { dp: JSON.stringify({ showcase: { tagline: "Alpha does a thing" } }), rm: "# Alpha\n\nFirst paragraph.\n", nt: "## Status\n- Status: Building\n" });
    set("beta", { rm: "# Beta\n\nBeta text.\n", nt: "## Status\n- Status: Shipped\n" });
    const { env, raw } = mk();
    const asked = stub();
    await syncGithub(env, hour(3));
    expect(asked).toEqual([["alpha", "beta"]]);
    const first = shown(raw);
    expect(first.alpha).toEqual({ tagline: "Alpha does a thing", readme: "First paragraph.", stage: "Building" });

    const firstRows = rowsOf(raw);
    asked.length = 0;
    await syncGithub(env, hour(4));
    expect(asked).toEqual([]); // nothing changed: no files call at all
    expect(rowsOf(raw)).toEqual(firstRows); // every column as after reading the files

    set("beta", { rm: "# Beta\n\nNew beta text.\n", nt: "## Status\n- Status: Shipped\n" });
    asked.length = 0; queries.length = 0;
    await syncGithub(env, hour(5));
    expect(asked).toEqual([["beta"]]);
    expect(queries[0]).toContain("rm:object");
    expect(queries[0]).not.toContain("nt:object"); // only the changed file
    expect(shown(raw).beta.readme).toBe("New beta text.");
    expect(shown(raw).alpha).toEqual(first.alpha);
  });

  it("reads everything on the daily 00:00 UTC sync and after a failed files call", async () => {
    for (const k of Object.keys(files)) delete files[k];
    const nt = "## Status\n- Status: Building\n";
    set("alpha", { rm: "# A\n\nA text.\n", nt });
    set("beta", { rm: "# B\n\nB text.\n", nt });
    const { env, raw } = mk();
    let asked = stub();
    await syncGithub(env, hour(3));
    asked.length = 0;
    await syncGithub(env, hour(0, 0));
    expect(asked).toEqual([["alpha", "beta"]]);

    set("beta", { rm: "# B\n\nB changed.\n", nt });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    asked = stub(true);
    await syncGithub(env, hour(4)); // the read fails: beta keeps its stored data and its old cache entry
    expect(asked).toEqual([["beta"]]);
    asked = stub();
    await syncGithub(env, hour(5));
    expect(asked).toEqual([["beta"]]); // asked again, not taken from the cache
    expect(shown(raw).beta.readme).toBe("B changed.");
  });

  it("reads a file again when its id changed, has no id, or is the second notes path", () => {
    set("gamma", { rm: "# G\n\ntext\n", nt: "## Status\n- Status: Next\n" });
    const n = node("gamma"), ids = files.gamma.ids;
    const hit = { v: FILES_PARSE, rm: { id: ids.rm, p: { readme: "text", image: null } }, nt: { id: ids.nt, p: { stage: "Next" as const, updated: null } } };
    expect(planFiles(n, hit).read).toEqual([]);
    expect(planFiles(n, { ...hit, rm: { ...hit.rm, id: "old" } }).read).toEqual(["rm"]);
    expect(planFiles({ ...n, readme: { byteSize: 10 } }, hit).read).toEqual(["rm"]); // no id in the repo list: read every time
    expect(planFiles({ ...n, notes: null }, hit).read).toEqual(["np"]); // docs/prompts/next-session.md: its id isn't asked, read every time
    expect(planFiles({ ...n, object: null, notes: { byteSize: 40_000, oid: "x" } }, hit).known.nt).toEqual({ stage: null, updated: null }); // too big: never read
  });

  it("ignores an unreadable cache", () => {
    expect(readFilesCache(null)).toEqual({});
    expect(readFilesCache("not json")).toEqual({});
    expect(readFilesCache("[1,2]")).toEqual({});
    const rm = { id: "x", p: { readme: "r", image: null } };
    expect(readFilesCache(JSON.stringify({ "o/a": { v: FILES_PARSE + 1, rm } }))).toEqual({}); // older parse rules: read again
    expect(readFilesCache(JSON.stringify({ "o/a": { v: FILES_PARSE, rm, dp: { id: "y", p: { deps: "no" } }, nt: { id: 3, p: {} } } }))).toEqual({ "o/a": { v: FILES_PARSE, rm } });
  });

  it("a files call that failed is asked again at the next 15-minute check, not only on the hour", async () => {
    for (const k of Object.keys(files)) delete files[k];
    set("gamma", { rm: "# G\n\nGamma text.\n", nt: "## Status\n- Status: Shipped\n" });
    const { env, raw } = mk();
    stub(true);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await githubTick(env, hour(3, 15), false); // a new repo, and GitHub gives its list but not its files
    expect(shown(raw).gamma).toEqual({ tagline: null, readme: null, stage: null });
    const asked = stub();
    await githubTick(env, hour(3, 30), false); // nothing moved on GitHub since
    expect(shown(raw).gamma).toEqual({ tagline: null, readme: "Gamma text.", stage: "Shipped" });
    asked.length = 0;
    await githubTick(env, hour(3, 45), false);
    expect(asked).toEqual([]); // read once, then quiet again
  });
});
