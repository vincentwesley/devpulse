import { afterEach, describe, expect, it, vi } from "vitest";
import { parseExpiry, beat, computeHealth, daysLeft, errCode, errDetail, JobError, noteExpiry, persistExpiry, seen, staleSince, type JobRow } from "../../src/worker/lib/jobs";
import { sqliteDb } from "./_sqlite";

// Job heartbeats, token-expiry days and the error-code mapping (lib/jobs.ts), on real SQLite with a fixed clock.
afterEach(() => { vi.useRealTimers(); seen.expiry = undefined; });

const at = (iso: string) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(iso)); return Math.floor(Date.parse(iso) / 1000); };
const job = (raw: any, name: string) => ({ ...(raw.prepare("SELECT * FROM jobs WHERE job=?").get(name) as object) }) as JobRow;
const brokenDb = () => ({ prepare: () => { throw new Error("D1 down"); } }) as unknown as D1Database;

describe("heartbeat (beat)", () => {
  it("a failing streak keeps the time it started; a success clears it and keeps nothing of the error", async () => {
    const { db, raw } = sqliteDb();
    const t0 = at("2026-12-21T00:00:00Z");
    await beat(db, "github");
    expect(job(raw, "github")).toMatchObject({ last_ok: t0, last_err_code: null, last_err_at: null });
    const t1 = at("2026-12-21T00:15:00Z");
    await beat(db, "github", "http");
    at("2026-12-21T00:30:00Z");
    await beat(db, "github", "rate"); // still failing, different reason
    expect(job(raw, "github")).toMatchObject({ last_ok: t0, last_err_code: "rate", last_err_at: t1 }); // newest code, first failure time, last success kept
    const t3 = at("2026-12-21T00:45:00Z");
    await beat(db, "github");
    expect(job(raw, "github")).toMatchObject({ last_ok: t3, last_err_code: null, last_err_at: null });
    const t4 = at("2026-12-21T01:00:00Z");
    await beat(db, "github", "auth"); // a new streak starts from now, not from the old one
    expect(job(raw, "github")).toMatchObject({ last_ok: t3, last_err_code: "auth", last_err_at: t4 });
  });

  it("a job that has never succeeded is recorded with no success time", async () => {
    const { db, raw } = sqliteDb();
    const t = at("2026-12-21T00:00:00Z");
    await beat(db, "psi", "budget");
    expect(job(raw, "psi")).toEqual({ job: "psi", last_ok: null, last_err_code: "budget", last_err_at: t, alerted_at: null });
  });

  it("beats don't touch the alert flag, and keep each job separate", async () => {
    const { db, raw } = sqliteDb();
    raw.exec("INSERT INTO jobs (job,last_ok,alerted_at) VALUES ('uptime',1,777)");
    at("2026-12-21T00:00:00Z");
    await beat(db, "uptime");
    await beat(db, "github", "http");
    expect(job(raw, "uptime").alerted_at).toBe(777); // only checkAlerts clears it, after the recovery mail
    expect(job(raw, "github").alerted_at).toBeNull();
  });

  it("never throws, even when D1 is down", async () => {
    await expect(beat(brokenDb(), "github")).resolves.toBeUndefined();
    await expect(beat(brokenDb(), "github", "http")).resolves.toBeUndefined();
  });
});

describe("staleSince", () => {
  const row = (o: Partial<JobRow>): JobRow => ({ job: "github", last_ok: null, last_err_code: null, last_err_at: null, alerted_at: null, ...o });
  const t = 1_800_000_000, limit = 3600;
  it("unknown or healthy jobs are not stale; the limit itself is not past", () => {
    expect(staleSince(undefined, limit, t)).toBeNull();
    expect(staleSince(row({}), limit, t)).toBeNull();
    expect(staleSince(row({ last_ok: t - limit }), limit, t)).toBeNull();
    expect(staleSince(row({ last_ok: t - limit - 1 }), limit, t)).toBe(t - limit - 1);
  });
  it("a failing streak past the limit is stale since the last success, or since it started if none", () => {
    expect(staleSince(row({ last_ok: t - 9000, last_err_at: t - 7200 }), limit, t)).toBe(t - 9000);
    expect(staleSince(row({ last_err_at: t - 7200 }), limit, t)).toBe(t - 7200);
    expect(staleSince(row({ last_ok: t - 100, last_err_at: t - 60 }), limit, t)).toBeNull(); // just started failing
  });
});

describe("token expiry days", () => {
  const t = 1_800_000_000, day = 86400;
  it("daysLeft rounds down to whole days and is null without a usable value", () => {
    expect(daysLeft(String(t + 14 * day), t)).toBe(14);
    expect(daysLeft(String(t + 14 * day - 1), t)).toBe(13);
    expect(daysLeft(String(t + 1), t)).toBe(0);
    expect(daysLeft(String(t - 1), t)).toBe(-1); // expired: negative here; the alert mail says 0
    for (const bad of [null, undefined, "", "soon", "NaN", "Infinity"]) expect(daysLeft(bad, t)).toBeNull();
  });
  it("health shows the same days", () => {
    expect(computeHealth([], String(t + 3 * day + 5), t).tokenDaysLeft).toBe(3);
    expect(computeHealth([], undefined, t).tokenDaysLeft).toBeNull();
  });
  it("health names the day the token runs out: header present, past, with an offset, missing or unreadable", () => {
    const day = (h: string | null) => { const e = parseExpiry(h); return computeHealth([], e == null ? null : String(e), Date.UTC(2026, 11, 24) / 1000); };
    expect(day("2027-10-03 08:00:00 UTC")).toMatchObject({ tokenExpires: "2027-10-03", tokenDaysLeft: 283 });
    expect(day("2026-12-20 08:00:00 UTC")).toMatchObject({ tokenExpires: "2026-12-20", tokenDaysLeft: -4 });
    expect(day("2027-10-03 02:00:00 +0800")).toMatchObject({ tokenExpires: "2027-10-02" }); // an offset used to read as "never expires"
    for (const h of [null, "", "soon"]) expect(day(h)).toMatchObject({ tokenExpires: null, tokenDaysLeft: null });
  });
  it("persistExpiry stores what the last GitHub response said, clears it when the header went away, and leaves it alone when no response came", async () => {
    const { db, raw } = sqliteDb();
    const stored = () => (raw.prepare("SELECT value FROM meta WHERE key='token_exp'").get() as { value: string } | undefined)?.value ?? null;
    noteExpiry(new Response("", { headers: { "GitHub-Authentication-Token-Expiration": "2027-03-01 08:00:00 UTC" } }));
    await persistExpiry(db);
    expect(stored()).toBe(String(Date.UTC(2027, 2, 1, 8) / 1000));
    expect(seen.expiry).toBeUndefined(); // used once per run
    await persistExpiry(db); // no GitHub call this run: keep the stored value
    expect(stored()).toBe(String(Date.UTC(2027, 2, 1, 8) / 1000));
    noteExpiry(new Response("")); // a token that never expires
    await persistExpiry(db);
    expect(stored()).toBeNull();
  });
  it("persistExpiry never throws when D1 is down", async () => {
    seen.expiry = 1_900_000_000;
    await expect(persistExpiry(brokenDb())).resolves.toBeUndefined();
  });
});

describe("error codes and log detail", () => {
  it("maps errors to the stored code", () => {
    expect(errCode(new JobError("rate", "graphql 429"))).toBe("rate");
    expect(errCode(Object.assign(new Error("x"), { name: "TimeoutError" }))).toBe("http");
    expect(errCode(Object.assign(new Error("x"), { name: "AbortError" }))).toBe("http");
    expect(errCode(new TypeError("fetch failed"))).toBe("http");
    expect(errCode(new RangeError("x"))).toBe("unknown");
    expect(errCode("boom")).toBe("unknown");
  });
  it("logs our own messages or only an error's class name, never a foreign message", () => {
    expect(errDetail(new JobError("http", "graphql 502"))).toBe("graphql 502");
    expect(errDetail(new JobError("parse", "x".repeat(200)))).toHaveLength(80);
    expect(errDetail(new Error("token ghp_SECRET in o/private-repo"))).toBe("Error");
    expect(errDetail(new TypeError("o/private-repo unreachable"))).toBe("TypeError");
    expect(errDetail(42)).toBe("number");
  });
});
