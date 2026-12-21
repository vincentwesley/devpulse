import { afterEach, describe, expect, it, vi } from "vitest";
import { syncGithub } from "../../src/worker/github";
import type { GqlRepo } from "../../src/worker/lib/github-parse";
import type { Env } from "../../src/worker/env";
import { blobsData, listNode } from "./_gql";
import { sqliteDb } from "./_sqlite";

// The sync's wipe guard: a bad GitHub answer (empty, or far fewer repos than stored) must never delete projects.
// freshness.test.ts checks the basic thresholds; these check that a refusal writes nothing at all, and that projects
// hidden on purpose are not mistaken for a bad answer.
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const node = (name: string, o: Partial<GqlRepo> & { notesText?: string } = {}): GqlRepo => {
  const { notesText, ...rest } = o;
  return {
    id: `id-${name}`, nameWithOwner: `o/${name}`, name, isPrivate: false, isArchived: false, pushedAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
    description: `${name} desc`, repositoryTopics: { nodes: [] }, languages: { edges: [{ size: 5, node: { name: "TypeScript", color: null } }] },
    defaultBranchRef: { target: { statusCheckRollup: { state: "SUCCESS" }, history: { totalCount: 2, nodes: [{ oid: `sha-${name}`, messageHeadline: "m", committedDate: "2026-12-01T00:00:00Z", url: "u", author: { name: "a" } }] } } },
    ...(notesText === undefined ? {} : { notes: { text: notesText } }),
    ...rest,
  } as GqlRepo;
};
const status = (s: string) => `## Status\n- Status: ${s}\n- Updated: 2026-12-20\n`;
const world = { nodes: [] as GqlRepo[] };
const stub = () => vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => {
  const { query, variables } = JSON.parse(init.body as string) as { query: string; variables: Record<string, string> };
  if (query.includes("repository(owner:")) return new Response(JSON.stringify(blobsData(world.nodes, query, variables)));
  if (query.includes("contributionCalendar")) return new Response(JSON.stringify({ data: { user: { contributionsCollection: { contributionCalendar: { weeks: [] } } } } }));
  return new Response(JSON.stringify({ data: { viewer: { repositories: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: world.nodes.map(listNode) } } } }));
});
const mk = () => { const s = sqliteDb(); return { ...s, env: { DB: s.db, GITHUB_TOKEN: "t", GITHUB_OWNER: "o" } as unknown as Env }; };
const dump = (raw: any) => Object.fromEntries((raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[])
  .map(({ name }) => [name, (raw.prepare(`SELECT * FROM ${name}`).all() as object[]).map((r) => ({ ...r }))]));
const names = (raw: any) => (raw.prepare("SELECT name FROM projects ORDER BY name").all() as { name: string }[]).map((r) => r.name);
let tick = 0;
const at = () => new Date(Date.UTC(2026, 11, 21) + ++tick * 1000);

describe("wipe guard", () => {
  it("a refused sync writes nothing: every table, the change-check fingerprint and the private totals stay as they were", async () => {
    const { env, raw } = mk();
    stub();
    world.nodes = ["a", "b", "c", "d", "e"].map((n) => node(n)).concat(node("secret", { isPrivate: true }));
    await syncGithub(env, at());
    const before = dump(raw);
    expect(before.projects).toHaveLength(5);
    world.nodes = [node("a"), node("b")]; // 2 of 5: a bad answer
    await expect(syncGithub(env, at())).rejects.toMatchObject({ code: "parse", message: "sync returned 2 of 5 repos, refusing to delete" }); // counts only, no names
    expect(dump(raw)).toEqual(before); // the fingerprint too, so the next 15-minute check syncs again
  });

  it("the first sync of an empty database may store nothing (there is nothing to protect)", async () => {
    const { env, raw } = mk();
    stub();
    world.nodes = [];
    await expect(syncGithub(env, at())).resolves.toBeUndefined();
    expect(names(raw)).toEqual([]);
  });

  it("repos hidden on purpose (Scrapped in their notes, archived, devpulse-ignore) leave the hub even when they are most of it", async () => {
    const { env, raw } = mk();
    stub();
    world.nodes = ["a", "b", "c", "d", "e"].map((n) => node(n, { notesText: status("Building") }));
    await syncGithub(env, at());
    expect(names(raw)).toEqual(["a", "b", "c", "d", "e"]);
    // GitHub answers with every repo as before; four of them are now hidden by their own data, not by a bad answer.
    world.nodes = [
      node("a", { notesText: status("Building") }),
      node("b", { notesText: status("Scrapped") }), node("c", { notesText: status("Scrapped") }),
      node("d", { isArchived: true, notesText: status("Building") }),
      node("e", { repositoryTopics: { nodes: [{ topic: { name: "devpulse-ignore" } }] }, notesText: status("Building") }),
    ];
    await syncGithub(env, at());
    expect(names(raw)).toEqual(["a"]);
  });

  it("still refuses when GitHub leaves most public repos out, even if the ones it sends include hidden ones", async () => {
    const { env, raw } = mk();
    stub();
    world.nodes = ["a", "b", "c", "d", "e", "f"].map((n) => node(n));
    await syncGithub(env, at());
    world.nodes = [node("a"), node("b", { isArchived: true })]; // 2 public repos answered for 6 stored
    await expect(syncGithub(env, at())).rejects.toMatchObject({ code: "parse" });
    expect(names(raw)).toEqual(["a", "b", "c", "d", "e", "f"]);
  });
});
