import { afterEach, describe, expect, it, vi } from "vitest";
import { checkAlerts } from "../../src/worker/alerts";
import type { Env } from "../../src/worker/env";
import { sqliteDb } from "./_sqlite";

// The email alert path end to end, with a fake ALERT binding and real SQLite. freshness.test.ts covers the basic
// fire-once / recover / no-op cases; these cover the message itself, header safety, retries and the edges of each rule.
afterEach(() => { vi.restoreAllMocks(); });

const NOW = Date.UTC(2026, 11, 21, 10, 30); // fixed clock, passed as checkAlerts' nowMs
const t = NOW / 1000;
type Mail = { from: string; to: string; raw: string };
const setup = (extra: Partial<Env> = {}, send?: (m: Mail) => Promise<void>) => {
  const { db, raw } = sqliteDb();
  const sent: Mail[] = [];
  const env = { DB: db, ALERT: { send: send ?? (async (m: Mail) => void sent.push(m)) }, ALERT_FROM: "alerts@vwesley.test", ALERT_TO: "me@x.test", ...extra } as unknown as Env;
  return { env, raw, sent };
};
const subject = (m: Mail) => /^Subject: (.*)$/m.exec(m.raw)![1];
const rows = (raw: any, sql: string) => (raw.prepare(sql).all() as object[]).map((r) => ({ ...r }));

describe("alert email", () => {
  it("is a plain RFC 5322 message: CRLF lines, fixed headers, the subject as the only body text", async () => {
    const { env, raw, sent } = setup({ ALERT_TO: "  me@x.test ", ALERT_FROM: " alerts@vwesley.test" });
    raw.exec(`INSERT INTO jobs (job,last_ok) VALUES ('github',${t - 4 * 3600}), ('uptime',${t})`);
    await checkAlerts(env, NOW);
    expect(sent).toHaveLength(1);
    const m = sent[0];
    expect([m.from, m.to]).toEqual(["alerts@vwesley.test", "me@x.test"]); // trimmed
    expect(m.raw).not.toMatch(/[^\r]\n/); // every line ends in CRLF
    const lines = m.raw.split("\r\n");
    expect(lines[0]).toBe("From: DevPulse <alerts@vwesley.test>");
    expect(lines[1]).toBe("To: me@x.test");
    expect(lines[2]).toBe("Subject: DevPulse: GitHub sync stale since 06:30 UTC");
    expect(lines[3]).toMatch(/^Date: \w{3}, \d\d \w{3} \d{4} \d\d:\d\d:\d\d GMT$/);
    expect(lines[4]).toMatch(/^Message-ID: <[0-9a-f-]{36}@vwesley\.test>$/);
    expect(lines.slice(5)).toEqual(["MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", "DevPulse: GitHub sync stale since 06:30 UTC", ""]);
  });

  it("never sends when an address could inject a header, and records nothing", async () => {
    for (const extra of [{ ALERT_TO: "me@x.test\r\nBcc: other@x.test" }, { ALERT_TO: "me@x.test\nBcc: other@x.test" }, { ALERT_FROM: "Evil <a@x.test>" }, { ALERT_FROM: "" }, { ALERT_TO: "   " }] as Partial<Env>[]) {
      const { env, raw, sent } = setup(extra);
      raw.exec(`INSERT INTO jobs (job,last_ok) VALUES ('github',${t - 9 * 3600})`);
      await checkAlerts(env, NOW);
      expect(sent).toHaveLength(0);
      expect(rows(raw, "SELECT alerted_at FROM jobs")).toEqual([{ alerted_at: null }]);
    }
  });

  it("a stale failing streak with no success yet reports when the failures started", async () => {
    const { env, raw, sent } = setup();
    raw.exec(`INSERT INTO jobs (job,last_ok,last_err_code,last_err_at) VALUES ('github',NULL,'auth',${t - 5 * 3600}), ('uptime',${t},NULL,NULL)`);
    await checkAlerts(env, NOW);
    expect(sent.map(subject)).toEqual(["DevPulse: GitHub sync stale since 05:30 UTC"]);
    expect(sent[0].raw).not.toMatch(/auth/); // codes stay in /api/health; the mail says only what and since when
  });

  it("GitHub and uptime stale together: one mail each, both recorded, then quiet", async () => {
    const { env, raw, sent } = setup();
    raw.exec(`INSERT INTO jobs (job,last_ok) VALUES ('github',${t - 4 * 3600}), ('uptime',${t - 60 * 60})`);
    await checkAlerts(env, NOW);
    await checkAlerts(env, NOW + 15 * 60_000);
    expect(sent.map(subject)).toEqual(["DevPulse: GitHub sync stale since 06:30 UTC", "DevPulse: uptime checks stale since 09:30 UTC"]);
    expect(rows(raw, "SELECT job, alerted_at FROM jobs ORDER BY job")).toEqual([{ job: "github", alerted_at: t }, { job: "uptime", alerted_at: t }]);
  });

  it("just inside a limit sends nothing; just past it sends", async () => {
    const { env, raw, sent } = setup();
    raw.exec(`INSERT INTO jobs (job,last_ok) VALUES ('github',${t - 3 * 3600}), ('uptime',${t - 45 * 60})`); // exactly at the limits: not stale yet
    await checkAlerts(env, NOW);
    expect(sent).toHaveLength(0);
    await checkAlerts(env, NOW + 1000);
    expect(sent).toHaveLength(2);
  });

  it("a failed recovery mail keeps the alert open, so the next slot sends it again", async () => {
    let fail = true;
    const sent: Mail[] = [];
    const { env, raw } = setup({}, async (m) => { if (fail) throw new Error("smtp down"); sent.push(m); });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    raw.exec(`INSERT INTO jobs (job,last_ok,alerted_at) VALUES ('github',${t},${t - 3600}), ('uptime',${t},NULL)`); // healthy again, alert still open
    await checkAlerts(env, NOW);
    expect(rows(raw, "SELECT alerted_at FROM jobs WHERE job='github'")).toEqual([{ alerted_at: t - 3600 }]);
    expect(console.warn).toHaveBeenCalledWith("alert send failed", "Error"); // the error's class only, never its message
    fail = false;
    await checkAlerts(env, NOW + 15 * 60_000);
    expect(sent.map(subject)).toEqual(["DevPulse: GitHub sync recovered"]);
    expect(rows(raw, "SELECT alerted_at FROM jobs WHERE job='github'")).toEqual([{ alerted_at: null }]);
  });
});

describe("token expiry alert", () => {
  const withExp = (exp: number | string | null, warned = false) => {
    const s = setup();
    s.raw.exec(`INSERT INTO jobs (job,last_ok) VALUES ('github',${t}), ('uptime',${t})`);
    if (exp !== null) s.raw.prepare("INSERT INTO meta (key,value) VALUES ('token_exp',?)").run(String(exp));
    if (warned) s.raw.exec(`INSERT INTO meta VALUES ('token_alerted','${t - 86400}')`);
    return s;
  };
  it("warns at 14 days left, not at 15", async () => {
    const at14 = withExp(t + 14 * 86400 + 60);
    await checkAlerts(at14.env, NOW);
    expect(at14.sent.map(subject)).toEqual(["DevPulse: GitHub token expires in 14 days"]);
    expect(at14.raw.prepare("SELECT value FROM meta WHERE key='token_alerted'").get()).toEqual({ value: String(t) });
    const at15 = withExp(t + 15 * 86400 + 60);
    await checkAlerts(at15.env, NOW);
    expect(at15.sent).toHaveLength(0);
  });
  it("an already expired token says 0 days, once", async () => {
    const s = withExp(t - 3 * 86400);
    await checkAlerts(s.env, NOW);
    await checkAlerts(s.env, NOW + 10 * 60_000);
    expect(s.sent.map(subject)).toEqual(["DevPulse: GitHub token expires in 0 days"]);
  });
  it("says renewed when the expiry is gone (a token with no expiry) or far away, and clears the flag", async () => {
    for (const exp of [null, t + 300 * 86400]) {
      const s = withExp(exp, true);
      await checkAlerts(s.env, NOW);
      expect(s.sent.map(subject)).toEqual(["DevPulse: GitHub token renewed"]);
      expect(s.raw.prepare("SELECT COUNT(*) AS n FROM meta WHERE key='token_alerted'").get()).toEqual({ n: 0 });
    }
  });
  it("stays quiet while warned and still inside the window", async () => {
    const s = withExp(t + 3 * 86400, true);
    await checkAlerts(s.env, NOW);
    expect(s.sent).toHaveLength(0);
  });
});
