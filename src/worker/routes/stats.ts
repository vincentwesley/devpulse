import type { Env } from "../env";
import { HEATMAP_DAYS } from "../config";
import { json } from "../lib/http";
import { computeHealth, type JobRow } from "../lib/jobs";
import { computeStats } from "../lib/stats";

const LANG_ROUND = 10_000; // bytes, when private repos are in the totals
interface Lang { lang: string; bytes: number; color: string | null }
/** Bytes -> sorted list with one-decimal percentages. */
export const withPct = (ls: Lang[]) => {
  const total = ls.reduce((s, l) => s + l.bytes, 0);
  return [...ls].sort((a, b) => b.bytes - a.bytes).map((l) => ({ ...l, pct: total ? Math.round((l.bytes / total) * 1000) / 10 : 0 }));
};

export async function route(req: Request, env: Env, pathname: string): Promise<Response | null> {
  if (req.method !== "GET") return null;
  const db = env.DB, now = new Date();
  if (pathname === "/api/stats") {
    const iso = (ms: number) => new Date(ms).toISOString();
    const [days, active, totals, priv, jobs, exp] = (await db.batch([
      db.prepare("SELECT date, count FROM commits_daily WHERE date >= ? ORDER BY date ASC").bind(iso(+now - HEATMAP_DAYS * 864e5).slice(0, 10)),
      db.prepare("SELECT p.repo AS repo, p.name AS name, json_extract(j.value,'$[1]') AS commits FROM json_each(COALESCE((SELECT value FROM meta WHERE key = 'month'), '[]')) j JOIN projects p ON p.repo = json_extract(j.value,'$[0]') ORDER BY commits DESC, p.repo LIMIT 1"),
      db.prepare("SELECT COUNT(*) AS repos, COALESCE(SUM(commit_count), 0) AS commits, COALESCE(SUM(loc), 0) AS loc FROM projects"),
      db.prepare("SELECT repos, commit_count, loc FROM private_agg WHERE id = 1"),
      db.prepare("SELECT job, last_ok, last_err_code, last_err_at, alerted_at FROM jobs"),
      db.prepare("SELECT value FROM meta WHERE key='token_exp'"),
    ])) as { results: any[] }[];
    const t = totals.results[0] ?? {}, p = priv.results[0] ?? {};
    // Private totals are combined into the numbers and rounded so one sync can't be diffed to reveal a single private repo.
    const approx = (p.repos ?? 0) > 0 || (p.commit_count ?? 0) > 0 || (p.loc ?? 0) > 0;
    const [commits, loc] = [(t.commits ?? 0) + (p.commit_count ?? 0), (t.loc ?? 0) + (p.loc ?? 0)];
    // Last GitHub run that went through (the 15-minute change check counts: the data was current then). Project rows keep only
    // when they last changed, since an unchanged row is no longer written (D1's free daily write allowance).
    const okAt = (jobs.results as JobRow[]).find((j) => j.job === "github")?.last_ok;
    const synced = okAt ? new Date(okAt * 1000) : null;
    return json({
      ...computeStats(days.results, now),
      // GitHub's own count of the owner's commits per public repo, refreshed once a day (github.ts, meta 'month').
      mostActive30d: active.results[0] ?? null,
      totals: { repos: (t.repos ?? 0) + (p.repos ?? 0), commits: approx ? Math.round(commits / 10) * 10 : commits, loc: approx ? Math.round(loc / 1000) * 1000 : loc },
      syncedAt: synced && !isNaN(+synced) ? synced.toISOString() : null,
      approx,
      health: computeHealth(jobs.results as JobRow[], exp.results[0]?.value),
    }, 200, 60); // 60s, not 300: `health` (the stale banner) rides in this payload and is computed fresh on every cache miss
  }
  if (pathname === "/api/languages") {
    const [pub, priv] = (await db.batch([
      db.prepare("SELECT lang, SUM(bytes) AS bytes, MAX(color) AS color FROM languages GROUP BY lang"),
      db.prepare("SELECT lang, bytes, color FROM totals_private"),
    ])) as { results: Lang[] }[];
    const all = new Map<string, Lang>();
    for (const l of [...pub.results, ...priv.results]) all.set(l.lang, { lang: l.lang, bytes: (all.get(l.lang)?.bytes ?? 0) + l.bytes, color: all.get(l.lang)?.color ?? l.color });
    // /api/projects gives each public repo's exact bytes, so exact totals here would give the private ones away by subtraction.
    const step = priv.results.length ? LANG_ROUND : 1;
    return json({ all: withPct([...all.values()]).map((l) => ({ ...l, bytes: Math.round(l.bytes / step) * step })) }, 200, 300);
  }
  return null;
}
