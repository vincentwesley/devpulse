import { describe, expect, it } from "vitest";
import type { Project, Status } from "../../src/web/api";
import { agoLong, bannerMessages, staleNote, verdict } from "../../src/web/shell";

const proj = (o: Partial<Project>) => ({ repo: "o/a", name: "a", url: "https://a.dev", up: true, ci: null, ciState: "SUCCESS", ...o }) as Project;
const status = (incidents: Status["incidents"] = []): Status => ({ sites: [{ name: "a", repo: "o/a", url: "https://a.dev", up: true, uptime90d: 100, days: [] }], incidents });

describe("verdict", () => {
  it("all normal when everything is ok", () => {
    expect(verdict([proj({}), proj({ repo: "o/b", name: "b" })], status())).toMatchObject({ level: "ok", attention: 0, text: "All systems normal" });
  });
  it("counts CI failure, site down and open incident once per project", () => {
    const ps = [proj({ ciState: "FAILURE" }), proj({ repo: "o/b", name: "b", up: false }), proj({ repo: "o/c", name: "c" })];
    expect(verdict(ps, status([{ name: "a", start: "2026-01-01T00:00:00Z", end: null, status: 500 }])).attention).toBe(2);
    expect(verdict(ps, null).text).toBe("2 need attention");
    expect(verdict([ps[0]], null).text).toBe("1 needs attention");
  });
  it("ignores closed incidents and projects without CI or site", () => {
    expect(verdict([proj({}), proj({ repo: "o/x", name: "x", url: null, ciState: null, up: null })], status([{ name: "a", start: "x", end: "y", status: 500 }])).level).toBe("ok");
    expect(verdict([proj({ url: null, ciState: null, up: null })], null).level).toBe("none");
  });
});

describe("bannerMessages", () => {
  const now = Date.parse("2026-10-25T12:00:00Z");
  it("is empty when healthy", () => {
    expect(bannerMessages(undefined, now)).toEqual([]);
    expect(bannerMessages({ stale: false, since: null, tokenDaysLeft: 30 }, now)).toEqual([]);
  });
  it("reports stale data and token expiry", () => {
    const m = bannerMessages({ stale: true, since: "2026-10-25T09:00:00Z", tokenDaysLeft: 5 }, now);
    expect(m[0]).toBe("Last updated 3 hours ago. This is the newest data the hub has.");
    expect(m[1]).toBe("GitHub token expires in 5 days");
    expect(bannerMessages({ stale: false, since: null, tokenDaysLeft: 1 }, now)).toEqual(["GitHub token expires in 1 day"]);
    expect(bannerMessages({ stale: false, since: null, tokenDaysLeft: 0 }, now)).toEqual(["GitHub token has expired"]);
  });
});

describe("staleNote", () => {
  const now = Date.parse("2026-10-25T12:00:00Z");
  const h = (jobs: Record<string, { ageMin: number | null; ok: boolean; err?: string | null }>, since: string | null = "2026-10-25T08:00:00Z") => ({ stale: true, since, tokenDaysLeft: 200, jobs });
  it("is null when not stale", () => {
    expect(staleNote(undefined, now)).toBeNull();
    expect(staleNote({ stale: false, since: null, tokenDaysLeft: null }, now)).toBeNull();
  });
  it("GitHub late: its own age, never the cause", () => {
    for (const err of ["auth", "rate", "http", null]) {
      const s = staleNote(h({ github: { ageMin: 240, ok: false, err }, uptime: { ageMin: 2, ok: true } }), now)!;
      expect(s).toBe("Last updated 4 hours ago. GitHub isn't answering right now, so this is the newest data the hub has.");
      expect(s).not.toMatch(/token|auth|rate/i);
    }
  });
  it("GitHub never synced: falls back to since, then to no age", () => {
    expect(staleNote(h({ github: { ageMin: null, ok: false, err: "auth" } }), now)).toMatch(/^Last updated 4 hours ago\. GitHub/);
    expect(staleNote(h({ github: { ageMin: null, ok: false, err: "auth" } }, null), now)).toBe("GitHub isn't answering right now, so this is the newest data the hub has.");
  });
  it("only uptime late: names the site checks", () => {
    expect(staleNote(h({ github: { ageMin: 10, ok: true }, uptime: { ageMin: 50, ok: false, err: "http" } }), now)).toBe("Site checks last ran 50 minutes ago, so up and down may be out of date.");
  });
  it("both late: GitHub wins (it is the bigger gap for visitors)", () => {
    expect(staleNote(h({ github: { ageMin: 200, ok: false }, uptime: { ageMin: 300, ok: false } }), now)).toMatch(/^Last updated 3 hours ago\. GitHub/);
  });
  it("no jobs: the since time, or a plain line", () => {
    expect(staleNote({ stale: true, since: "2026-10-24T12:00:00Z", tokenDaysLeft: null }, now)).toBe("Last updated 1 day ago. This is the newest data the hub has.");
    expect(staleNote({ stale: true, since: null, tokenDaysLeft: null }, now)).toBe("This may not be the newest data.");
  });
});

describe("agoLong", () => {
  it("whole units with the right plural", () => {
    expect([0, 1, 2, 59, 60, 119, 120, 1439, 1440, 2880].map(agoLong)).toEqual(["1 minute ago", "1 minute ago", "2 minutes ago", "59 minutes ago", "1 hour ago", "1 hour ago", "2 hours ago", "23 hours ago", "1 day ago", "2 days ago"]);
  });
});
