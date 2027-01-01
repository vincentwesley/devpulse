import { describe, expect, it, vi } from "vitest";

// Which job each 15-min slot starts, with every job stubbed: /api/health's `everyMin` has to say how often the cron really runs it,
// or a weekly job's age (days) reads as stuck (Inbox 675: psi at 6,580 minutes looked late; it runs Mondays 01:00 UTC).
const calls: { job: string; t: number }[] = [];
let now = 0;
const rec = (job: string) => async () => { calls.push({ job, t: now }); };
vi.mock("../../src/worker/github", () => ({ githubTick: rec("github") }));
vi.mock("../../src/worker/uptime", () => ({ runUptime: rec("uptime") }));
vi.mock("../../src/worker/posts", () => ({ syncPosts: rec("posts") }));
vi.mock("../../src/worker/prune", () => ({ pruneChecks: rec("prune") }));
vi.mock("../../src/worker/psi", () => ({ runPsi: rec("psi") }));
vi.mock("../../src/worker/loc", () => ({ syncLoc: rec("loc"), retryLoc: async () => {} }));
vi.mock("../../src/worker/alerts", () => ({ checkAlerts: async () => {} }));
vi.mock("../../src/worker/lib/jobs", async (orig) => ({ ...(await orig<typeof import("../../src/worker/lib/jobs")>()), beat: async () => {}, persistExpiry: async () => {} }));

describe("/api/health everyMin matches the cron", () => {
  it("every job runs about as often as everyMin says, and is never more than twice that apart", async () => {
    const { runScheduled } = await import("../../src/worker/cron");
    const { EVERY_MIN, JOBS, computeHealth } = await import("../../src/worker/lib/jobs");
    const start = Date.parse("2026-12-28T00:00:00Z"); // a Monday
    const slots = 14 * 96; // two weeks
    for (let i = 0; i < slots; i++) {
      now = start + i * 15 * 60_000;
      await runScheduled({ scheduledTime: now } as ScheduledController, {} as never);
    }
    for (const job of JOBS) {
      const ts = calls.filter((c) => c.job === job).map((c) => c.t);
      const every = EVERY_MIN[job] * 60_000;
      expect(ts.length, job).toBeGreaterThanOrEqual(Math.floor(((slots * 15 * 60_000) / every) * 0.95)); // the LOC and PSI slots skip the rest
      const gaps = ts.slice(1).map((t, i) => t - ts[i]);
      expect(Math.max(...gaps), job).toBeLessThanOrEqual(2 * every);
    }
    const h = computeHealth([{ job: "psi", last_ok: 1_800_000_000 - 6580 * 60, last_err_code: null, last_err_at: null, alerted_at: null }], null, 1_800_000_000);
    expect(h.jobs.psi).toEqual({ ageMin: 6580, everyMin: 10080, ok: true, err: null });
  });
});
