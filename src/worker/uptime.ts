import type { Env } from "./env";
import { LATENCY_POINTS, MAX_SITES, MAX_STATUS_ORIGINS, UPTIME_DAYS, UPTIME_RECHECK_DELAY_MS, UPTIME_RECHECK_HOURLY, UPTIME_RECHECK_MAX } from "./config";
import { parseDeps } from "./lib/github-parse";
import { discard, pool, readBounded, TIMEOUT_MS, UA } from "./lib/http";
import { isUp, parseStatuspage, type PageStatus } from "./lib/statuspage";

const CONCURRENCY = 5;
const MAX_JSON = 256 * 1024;
const now = () => Math.floor(Date.now() / 1000);

export interface Check { project: string; ts: number; ok: number; status: number | null; ms: number }
/** Re-check a new failure (no open incident) before recording it; `max` bounds the extra fetches. */
export interface Recheck { max: number; run: (c: Check) => Promise<Check> }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const hostOf = (u: string | undefined): string | null => { try { return u ? new URL(u).host.toLowerCase() : null; } catch { return null; } };

/** `self` = the hub's own ASSETS binding, used when `url` is the hub itself (SELF_URL): Cloudflare refuses a Worker's fetch of
 *  its own workers.dev URL (error 1042, HTTP 404), so a real fetch would always say "down". */
export async function checkProject(repo: string, url: string, self?: { host: string | null; assets: Fetcher }): Promise<Check> {
  const t0 = Date.now();
  let status: number | null = null;
  let ok = 0;
  try {
    const own = !!self?.host && hostOf(url) === self.host;
    const r = own ? await self!.assets.fetch(new Request(url, { redirect: "manual" })) : await fetch(url, { redirect: "manual", headers: { "User-Agent": UA }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    status = r.status;
    ok = isUp(r.status) ? 1 : 0;
    discard(r); // only the status counts
  } catch {}
  return { project: repo, ts: now(), ok, status, ms: Date.now() - t0 };
}

/**
 * Persist one run with a constant number of D1 statements (json_each, not one statement per site):
 * raw checks, today's daily rollup, incident open/close, and the uptime_summary row /api/projects reads.
 * With `recheck`, up to `max` sites that fail with no open incident are checked again and the second result is the one recorded,
 * so a single dropped request doesn't open an incident or dent the 30-day figure. Sites already down are not re-checked.
 */
export async function recordChecks(env: Env, checks: Check[], recheck?: Recheck): Promise<void> {
  if (!checks.length) return;
  const db = env.DB, t = now(), date = new Date(t * 1000).toISOString().slice(0, 10);
  const since = new Date((t - UPTIME_DAYS * 86400) * 1000).toISOString().slice(0, 10);
  const [prevLat, open] = (await db.batch([
    db.prepare("SELECT project, latency_json FROM uptime_summary"),
    db.prepare("SELECT project FROM incidents WHERE end_ts IS NULL"),
  ])) as { results: { project: string; latency_json?: string }[] }[];
  const lat = new Map(prevLat.results.map((r) => [r.project, r.latency_json ?? "[]"]));
  const isOpen = new Set(open.results.map((r) => r.project));
  const fresh = recheck ? checks.filter((c) => !c.ok && !isOpen.has(c.project)).slice(0, Math.max(0, recheck.max)) : [];
  if (fresh.length) {
    const again = new Map((await Promise.all(fresh.map((c) => recheck!.run(c)))).map((c) => [c.project, c]));
    checks = checks.map((c) => again.get(c.project) ?? c);
  }
  const latest = (c: Check) => {
    let a: number[] = [];
    try { const p = JSON.parse(lat.get(c.project) ?? "[]"); if (Array.isArray(p)) a = p.filter((x) => typeof x === "number"); } catch {}
    return JSON.stringify([...a, c.ms].slice(-LATENCY_POINTS));
  };
  const rows = JSON.stringify(checks.map((c) => ({ p: c.project, ts: c.ts, ok: c.ok, s: c.status, ms: c.ms, lat: latest(c) })));
  const opens = JSON.stringify(checks.filter((c) => !c.ok && !isOpen.has(c.project)).map((c) => ({ p: c.project, ts: c.ts, s: c.status })));
  const closes = JSON.stringify(checks.filter((c) => c.ok && isOpen.has(c.project)).map((c) => c.project));
  await db.batch([
    db.prepare("INSERT INTO checks (project, ts, ok, status, ms) SELECT json_extract(value,'$.p'), json_extract(value,'$.ts'), json_extract(value,'$.ok'), json_extract(value,'$.s'), json_extract(value,'$.ms') FROM json_each(?)").bind(rows),
    db.prepare("INSERT INTO daily_uptime (project, date, up, total) SELECT json_extract(value,'$.p'), ?, json_extract(value,'$.ok'), 1 FROM json_each(?) WHERE true ON CONFLICT(project, date) DO UPDATE SET up = up + excluded.up, total = total + 1").bind(date, rows),
    // A site taken off its project while it was down (Website field cleared) isn't checked any more, so nothing would ever close its outage
    // and the hub would keep asking for attention: it ends at its last check.
    db.prepare("UPDATE incidents SET end_ts = CASE WHEN project IN (SELECT value FROM json_each(?2)) THEN ?1 ELSE COALESCE((SELECT s.updated_at FROM uptime_summary s WHERE s.project = incidents.project), ?1) END " +
      "WHERE end_ts IS NULL AND (project IN (SELECT value FROM json_each(?2)) OR project IN (SELECT repo FROM projects WHERE url IS NULL))").bind(t, closes),
    db.prepare("INSERT INTO incidents (project, start_ts, end_ts, status) SELECT json_extract(value,'$.p'), json_extract(value,'$.ts'), NULL, json_extract(value,'$.s') FROM json_each(?)").bind(opens),
    db.prepare(
      "INSERT INTO uptime_summary (project, up, uptime30d, latency_json, updated_at) SELECT json_extract(value,'$.p'), json_extract(value,'$.ok'), " +
        "(SELECT (10000 * SUM(d.up) / SUM(d.total)) / 100.0 FROM daily_uptime d WHERE d.project = json_extract(value,'$.p') AND d.date >= ?), json_extract(value,'$.lat'), ? FROM json_each(?) WHERE true " +
        "ON CONFLICT(project) DO UPDATE SET up = excluded.up, uptime30d = excluded.uptime30d, latency_json = excluded.latency_json, updated_at = excluded.updated_at",
    ).bind(since, t, rows),
  ]);
}

/** One statuspage fetch (by the first url's origin) recorded for every dependency url sharing that origin. */
export async function checkStatuspage(env: Env, urls: string | string[]): Promise<void> {
  const list = [urls].flat();
  let s: PageStatus | null = null;
  try {
    const r = await fetch(`${new URL(list[0]).origin}/api/v2/status.json`, { redirect: "follow", headers: { "User-Agent": UA }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const text = r.ok ? await readBounded(r, MAX_JSON) : (discard(r), null);
    if (text) s = parseStatuspage(JSON.parse(text));
  } catch {}
  await env.DB.batch(list.map((url) => env.DB.prepare(
    "INSERT INTO api_status (url, name, indicator, description, ts) VALUES (?, ?, ?, ?, ?) " +
      "ON CONFLICT(url) DO UPDATE SET name=excluded.name, indicator=excluded.indicator, description=excluded.description, ts=excluded.ts",
  ).bind(url, s?.name ?? url, s?.indicator ?? "unknown", s?.description ?? "", now())));
}

const originOf = (u: string) => { try { return new URL(u).origin; } catch { return u; } };

/**
 * The sites this slot checks: all of them while there are at most MAX_SITES (the free plan's 50 subrequests a run), else the
 * MAX_SITES checked longest ago, never-checked first, so every site takes its turn (60 sites: each one every 30 minutes) and a
 * finished project's site is never dropped for being pushed to less often. Ties keep the newest push first.
 */
export function pickSites<T extends { url: string | null; checked?: number | null }>(rows: T[], max = MAX_SITES): T[] {
  const sites = rows.filter((p) => p.url);
  if (sites.length <= max) return sites;
  return sites.map((p, i) => ({ p, i })).sort((a, b) => (a.p.checked ?? -1) - (b.p.checked ?? -1) || a.i - b.i).slice(0, max).map((x) => x.p);
}

export async function runUptime(env: Env, withStatuspages = false): Promise<void> {
  const { results } = await env.DB.prepare("SELECT p.repo, p.url, p.deps, u.updated_at AS checked FROM projects p LEFT JOIN uptime_summary u ON u.project = p.repo ORDER BY p.pushed_at DESC").all<{ repo: string; url: string | null; deps: string | null; checked: number | null }>();
  const sites = pickSites(results);
  const urlOf = new Map(sites.map((p) => [p.repo, p.url!]));
  const self = { host: hostOf(env.SELF_URL), assets: env.ASSETS };
  const checks = await pool(sites, CONCURRENCY, (p) => checkProject(p.repo, p.url!, self));
  await recordChecks(env, checks, {
    max: withStatuspages ? UPTIME_RECHECK_HOURLY : UPTIME_RECHECK_MAX,
    run: async (c) => (await sleep(UPTIME_RECHECK_DELAY_MS), checkProject(c.project, urlOf.get(c.project)!, self)),
  });
  if (!withStatuspages) return;
  const byOrigin = new Map<string, string[]>();
  for (const u of new Set(results.flatMap((p) => parseDeps(p.deps ?? "[]")))) {
    const o = originOf(u);
    byOrigin.set(o, [...(byOrigin.get(o) ?? []), u]);
  }
  await pool([...byOrigin.values()].slice(0, MAX_STATUS_ORIGINS), CONCURRENCY, (urls) => checkStatuspage(env, urls));
}
