import { describe, expect, it } from "vitest";
import type { Commit, Project } from "../../src/web/api";
import { feedItems } from "../../src/web/activity";

const C = (repo: string, ts: string, message = "m"): Commit => ({ repo, sha: "abcdef0123", message, author: "v", ts, url: `https://github.com/o/${repo}/commit/x` });
const P = (name: string, repo: string, release: Project["release"] = null) => ({ name, repo, release }) as Project;

describe("activity feed items", () => {
  it("adds each project's latest release inside the commits' window, newest first", () => {
    const items = feedItems([C("alpha", "2026-10-08T00:00:00Z", "Fix\n\nbody"), C("beta", "2026-09-01T00:00:00Z")],
      [P("Alpha", "o/alpha", { tag: "v 1/2", at: "2026-10-01T00:00:00Z" }), P("Beta", "o/beta", { tag: "v0", at: "2026-08-01T00:00:00Z" }), P("Gamma", "o/gamma", { tag: "x", at: null })]);
    expect(items.map((i) => [i.kind, i.name, i.text])).toEqual([["commit", "Alpha", "Fix"], ["release", "Alpha", "Released v 1/2"], ["commit", "Beta", "m"]]);
    expect(items[1].url).toBe("https://github.com/o/alpha/releases/tag/v%201%2F2");
  });
  it("keeps commits of repos the hub doesn't list, with no project name", () => {
    expect(feedItems([C("elsewhere", "2026-10-08T00:00:00Z")], [])[0]).toMatchObject({ kind: "commit", name: null, repo: "elsewhere" });
    expect(feedItems([], [P("Alpha", "o/alpha", { tag: "v1", at: "2026-10-01T00:00:00Z" })])).toEqual([]);
  });
});
