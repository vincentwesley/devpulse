import type { Env } from "./env";
import { RETENTION_DAYS } from "./config";
import { isoWeek } from "./psi";
import { JOBS } from "./lib/jobs";

const GRACE_S = 7 * 86400; // a repo that left `projects` keeps its history this long (a transient GitHub gap or a rename mishap is recoverable)

export async function pruneChecks(env: Env): Promise<void> {
  const t = Math.floor(Date.now() / 1000), cutoff = t - RETENTION_DAYS * 86400;
  // Orphan = not in projects AND not monitored in the last 7 days (uptime_summary.updated_at stops moving when the repo leaves projects).
  // ponytail: lighthouse rows exist only for sites, which always have a summary row, so the same clock covers them.
  const orphan = (col: string) => env.DB.prepare(`DELETE FROM ${col} WHERE project NOT IN (SELECT repo FROM projects) AND project NOT IN (SELECT project FROM uptime_summary WHERE updated_at >= ?)`).bind(t - GRACE_S);
  await env.DB.batch([
    // Stale open incidents (site no longer monitored) would show as "ongoing" forever: close them first.
    env.DB.prepare("UPDATE incidents SET end_ts = ? WHERE end_ts IS NULL AND project NOT IN (SELECT project FROM uptime_summary WHERE updated_at >= ?)").bind(t, t - GRACE_S),
    env.DB.prepare("DELETE FROM checks WHERE ts < ?").bind(cutoff),
    env.DB.prepare("DELETE FROM daily_uptime WHERE date < ?").bind(new Date(cutoff * 1000).toISOString().slice(0, 10)),
    env.DB.prepare("DELETE FROM incidents WHERE end_ts IS NOT NULL AND end_ts < ?").bind(cutoff),
    env.DB.prepare("DELETE FROM lighthouse WHERE week < ?").bind(isoWeek(new Date(cutoff * 1000))),
    ...["checks", "daily_uptime", "incidents", "lighthouse"].map(orphan),
    env.DB.prepare("DELETE FROM uptime_summary WHERE updated_at < ?").bind(t - GRACE_S), // sites no longer monitored
    env.DB.prepare("DELETE FROM meta WHERE key LIKE 'loc_try:%' AND substr(key, 9) NOT IN (SELECT repo FROM projects)"), // substr is 1-based: from 9 = after the 8 characters of 'loc_try:' (10 cut the first letter, so every mark went)
    env.DB.prepare("DELETE FROM meta WHERE key LIKE 'loc_stale:%' AND substr(key, 11) NOT IN (SELECT repo FROM projects)"), // from 11 = after the 10 characters of 'loc_stale:'
    env.DB.prepare("DELETE FROM repo_alias WHERE repo NOT IN (SELECT repo FROM projects)"),
    // Heartbeats of jobs the cron no longer runs (an older deploy's): they would sit in /api/health with an ever-growing age.
    env.DB.prepare(`DELETE FROM jobs WHERE job NOT IN (${JOBS.map(() => "?").join(",")})`).bind(...JOBS),
  ]);
}
