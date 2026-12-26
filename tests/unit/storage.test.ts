import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_SITES, RETENTION_DAYS } from "../../src/worker/config";
import type { Env } from "../../src/worker/env";
import { pruneChecks } from "../../src/worker/prune";
import { sqliteDb } from "./_sqlite";

// D1's free plan holds 500 MB per database. Three years of the hub's busiest possible life (60 repos, every site slot taken, a
// check every 15 minutes) must stay far below that, and must stop growing once the first RETENTION_DAYS are full.
const D1_FREE_BYTES = 500 * 1024 * 1024;
const DAY = 86400, REPOS = 60, START = Date.UTC(2026, 11, 1) / 1000, MONTHS = 36;

describe("storage over the years", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
  afterEach(() => vi.useRealTimers());

  it("three years of 60 repos stays under a fifth of D1's free 500 MB, and flat after the first months", async () => {
    const { db, raw } = sqliteDb();
    const env = { DB: db } as unknown as Env;
    const days = "WITH RECURSIVE d(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM d WHERE n<29), s(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM s WHERE n<95), p(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM p WHERE n<?1-1) ";
    const repo = "'vincentwesley/project-with-a-long-name-'||p.n";
    raw.prepare(`${days} INSERT INTO projects (repo,name,readme_excerpt,links_json,tagline,topics,deps) SELECT ${repo}, 'project-'||p.n, printf('%.*c',1200,'x'), printf('%.*c',800,'x'), printf('%.*c',140,'x'), '[]', '[]' FROM p`).run(REPOS);
    const size = () => (raw.prepare("SELECT page_count*page_size - freelist_count*page_size AS b FROM pragma_page_count, pragma_page_size, pragma_freelist_count").get() as { b: number }).b;
    const sizes: number[] = [];
    for (let m = 0; m < MONTHS; m++) {
      const t = START + m * 30 * DAY;
      raw.exec("BEGIN");
      raw.prepare(`${days} INSERT INTO checks (project,ts,ok,status,ms) SELECT ${repo}, ?2+d.n*${DAY}+s.n*900, 1, 200, 100+s.n FROM d, s, p`).run(MAX_SITES, t);
      raw.prepare(`${days} INSERT INTO daily_uptime (project,date,up,total) SELECT ${repo}, date(?2+d.n*${DAY},'unixepoch'), 96, 96 FROM d, p`).run(MAX_SITES, t);
      raw.prepare(`${days} INSERT INTO incidents (project,start_ts,end_ts,status) SELECT ${repo}, ?2+d.n*${DAY}, ?2+d.n*${DAY}+900, 503 FROM d, p`).run(MAX_SITES, t); // one outage a day each
      raw.prepare(`${days} INSERT OR IGNORE INTO lighthouse SELECT ${repo}, strftime('%G-W%V',?2+d.n*${DAY},'unixepoch'), 98, 100, 100, 100 FROM d, p`).run(MAX_SITES, t);
      raw.prepare(`${days} INSERT INTO commits_daily (date,count) SELECT date(?2+d.n*${DAY},'unixepoch'), 9 FROM d WHERE ?1>0`).run(1, t);
      raw.prepare(`${days} INSERT OR REPLACE INTO uptime_summary (project,up,uptime30d,updated_at) SELECT ${repo}, 1, 99.9, ?2 FROM p`).run(MAX_SITES, t + 30 * DAY);
      raw.exec("COMMIT");
      vi.setSystemTime((t + 30 * DAY) * 1000);
      await pruneChecks(env);
      sizes.push(size());
    }
    const kept = (raw.prepare("SELECT COUNT(*) AS n FROM checks").get() as { n: number }).n;
    expect(kept).toBeLessThanOrEqual(MAX_SITES * 96 * (RETENTION_DAYS + 1));
    expect(kept).toBeGreaterThan(MAX_SITES * 96 * (RETENTION_DAYS - 1)); // the prune keeps what the charts read
    expect(Math.max(...sizes)).toBeLessThan(D1_FREE_BYTES / 5);
    expect(sizes.at(-1)! / sizes[5]).toBeLessThan(1.05); // only one small row a day (the contributions chart) is kept for good
    console.info(`storage: ${(sizes.at(-1)! / 1048576).toFixed(1)} MB after ${MONTHS} months, ${(sizes[5] / 1048576).toFixed(1)} MB after 6`);
  }, 60_000);
});
