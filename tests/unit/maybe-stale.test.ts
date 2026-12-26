import { describe, expect, it } from "vitest";
import { hubGaps, mapRepos, type GqlRepo } from "../../src/worker/lib/github-parse";
import { nextDpSince, readDpSince } from "../../src/worker/github";

// /api/health `gaps.maybeStale` and `gaps.idleBuilding` (Inbox 329): a to-do list for the owner, public repos only; visitors see nothing.
const NOW = Date.parse("2026-12-25T00:00:00Z");
const day = (d: number) => new Date(NOW - d * 864e5).toISOString();
const at = (repo: string, d: number, k = 0) => ({ repo, sha: `${repo}-${d}-${k}`, message: "m", author: "a", ts: day(d), url: "" });
const repo = (name: string, o: { commits: number[]; updated: string | null; stage?: string | null; pushed?: number }) => ({
  name, full_name: `o/${name}`, description: "d", showcase: { featured: false, tagline: null, image: null, links: [] },
  stage: o.stage === undefined ? "Building" : o.stage, stage_updated: o.updated, pushed_at: day(o.pushed ?? o.commits[0] ?? 0),
  commits: o.commits.map((d, k) => at(`o/${name}`, d, k)),
});
const busy = [1, 3, 9, 20, 40]; // five commits in the last 60 days

describe("health: maybe stale", () => {
  const pub = [
    repo("busy-quiet", { commits: busy, updated: "2026-10-01" }), // busy, notes and file untouched for 60+ days
    repo("busy-notes-new", { commits: busy, updated: "2026-12-20" }), // notes changed lately
    repo("busy-file-new", { commits: busy, updated: "2026-10-01" }), // .devpulse.json changed lately
    repo("few-pushes", { commits: [1, 3, 9, 70, 80], updated: "2026-10-01" }), // only three in 60 days
    repo("no-day-yet", { commits: busy, updated: "2026-10-01" }), // the sync has no day for its file: never flagged on a guess
    repo("no-notes", { commits: busy, updated: null, stage: null }), // no Status block at all also counts as unchanged
  ] as unknown as Parameters<typeof hubGaps>[0];
  const dpSince = { "o/busy-quiet": "2026-09-01", "o/busy-notes-new": "2026-09-01", "o/busy-file-new": "2026-12-10", "o/few-pushes": "2026-09-01", "o/no-notes": "2026-09-01" };
  it("lists a busy repo whose notes and .devpulse.json haven't changed in 60 days", () => {
    expect(hubGaps(pub, undefined, { now: NOW, dpSince }).maybeStale).toEqual(["busy-quiet", "no-notes"]);
  });
  it("without the days, nothing is listed", () => {
    expect(hubGaps(pub, undefined, { now: NOW }).maybeStale).toEqual([]);
  });
});

describe("health: Building with no push for 90 days", () => {
  it("lists only Building projects past 90 days", () => {
    const pub = [
      repo("idle", { commits: [91], updated: "2026-09-01", stage: "Building" }),
      repo("recent", { commits: [30], updated: "2026-09-01", stage: "Building" }),
      repo("shipped-idle", { commits: [200], updated: "2026-06-01", stage: "Shipped" }),
    ] as unknown as Parameters<typeof hubGaps>[0];
    expect(hubGaps(pub, undefined, { now: NOW }).idleBuilding).toEqual(["idle"]);
  });
});

describe("the day each .devpulse.json was first seen", () => {
  it("keeps the day while the file's id is the same, starts today for a new id or a new repo, drops repos that left", () => {
    const prev = { "o/a": ["id1", "2026-10-01"], "o/b": ["id2", "2026-10-01"], "o/gone": ["x", "2026-01-01"], "o/c": [null, "2026-11-01"] } as const;
    expect(nextDpSince(prev as never, [["o/a", "id1"], ["o/b", "id3"], ["o/c", null], ["o/new", null]], "2026-12-25")).toEqual({
      "o/a": ["id1", "2026-10-01"], "o/b": ["id3", "2026-12-25"], "o/c": [null, "2026-11-01"], "o/new": [null, "2026-12-25"],
    });
  });
  it("reads only well-formed entries", () => {
    expect(readDpSince('{"o/a":["id","2026-10-01"],"o/b":["id","soon"],"o/c":[1,"2026-10-01"],"o/d":"x"}')).toEqual({ "o/a": ["id", "2026-10-01"] });
    expect(readDpSince("not json")).toEqual({});
  });
  it("a private repo never gets a day or a place on either list", () => {
    const node = (name: string, isPrivate: boolean): GqlRepo => ({ nameWithOwner: `o/${name}`, name, isPrivate, pushedAt: day(200), object: { text: "{}", oid: "z" }, notes: { text: "## Status\nStatus: Building\nUpdated: 2026-01-01\n" } });
    const { pub } = mapRepos([node("open", false), node("SECRET-repo", true)]);
    const since = nextDpSince({}, pub.map((r) => [r.full_name, "z"] as const), "2026-12-25");
    expect(JSON.stringify(since)).not.toMatch(/SECRET/);
    expect(JSON.stringify(hubGaps(pub, undefined, { now: NOW, dpSince: { "o/SECRET-repo": "2026-01-01" } }))).not.toMatch(/SECRET/);
    expect(hubGaps(pub, undefined, { now: NOW }).idleBuilding).toEqual(["open"]);
  });
});
