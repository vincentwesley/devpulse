import type { Env } from "./env";
import { MAX_SITES, PSI_TIMEOUT_MS } from "./config";
import { discard, pool } from "./lib/http";
import { JobError, type ErrCode } from "./lib/jobs";

const PSI = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";
const CATS = ["performance", "accessibility", "best-practices", "seo"] as const;
// Google's partial-response selector (a standard parameter of every Google API, listed in PSI's discovery document): only the four
// scores come back. A full Lighthouse report is around a megabyte of JSON per site, and parsing nine of them would take far more
// than the cron's 10 ms of CPU on the free plan.
export const PSI_FIELDS = "lighthouseResult/categories/*/score";

export interface Scores { performance: number; accessibility: number; best_practices: number; seo: number }

/** PSI `lighthouseResult.categories.*.score` (0..1) -> 0..100 ints, or null if any category is missing. */
export function parsePsi(j: unknown): Scores | null {
  const c = (j as { lighthouseResult?: { categories?: Record<string, { score?: unknown }> } } | null)?.lighthouseResult?.categories;
  const s = CATS.map((k) => c?.[k]?.score);
  if (!s.every((x): x is number => typeof x === "number" && x >= 0 && x <= 1)) return null;
  const [performance, accessibility, best_practices, seo] = s.map((x) => Math.round(x * 100));
  return { performance, accessibility, best_practices, seo };
}

/** ISO week id "YYYY-Www" (UTC), the format of the `lighthouse.week` column. */
export function isoWeek(d: Date): string {
  const thu = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7)));
  const week = Math.floor((+thu - Date.UTC(thu.getUTCFullYear(), 0, 1)) / 864e5 / 7) + 1;
  return `${thu.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/**
 * Weekly (Mon 01:00 UTC): one PageSpeed Insights call per monitored site, upserted into `lighthouse`.
 * Sites that fail are skipped, but the job then ends with a JobError ("psi 9/9 failed", code rate/http/parse), so
 * `/api/health` shows it: before, every call could fail (no score ever stored) while the job still reported ok.
 */
export async function runPsi(env: Env, now = new Date()): Promise<void> {
  const { results } = await env.DB.prepare("SELECT p.repo, p.url, (SELECT MAX(week) FROM lighthouse l WHERE l.project = p.repo) AS last FROM projects p WHERE p.url IS NOT NULL ORDER BY p.pushed_at DESC").all<{ repo: string; url: string; last: string | null }>();
  const week = isoWeek(now);
  // More sites than one run may measure (free plan: 50 subrequests): the ones measured longest ago go first, never-measured
  // first, so with 40 sites each one is measured at least every second week instead of the oldest ten never.
  const sites = results.map((p, i) => ({ p, i })).sort((a, b) => (a.p.last ?? "").localeCompare(b.p.last ?? "") || a.i - b.i).slice(0, MAX_SITES).map((x) => x.p);
  const failed: ErrCode[] = [];
  const fail = (code: ErrCode, m: string): never => { failed.push(code); throw new Error(m); };
  const stmts = await pool(sites, 5, async (p) => {
    const qs = new URLSearchParams({ url: p.url, strategy: "mobile" });
    for (const c of CATS) qs.append("category", c);
    qs.set("fields", PSI_FIELDS);
    if (env.PSI_KEY) qs.set("key", env.PSI_KEY);
    const r = await fetch(`${PSI}?${qs}`, { signal: AbortSignal.timeout(PSI_TIMEOUT_MS) }).catch((e) => fail("http", `psi ${p.repo} ${(e as Error)?.name ?? "error"}`));
    if (!r.ok) { discard(r); fail(r.status === 429 || r.status === 403 ? "rate" : "http", `psi ${p.repo} ${r.status}`); } // status only; the URL may hold the key
    const s = parsePsi(await r.json().catch(() => null)) ?? fail("parse", `psi ${p.repo} unparseable`);
    return env.DB.prepare(
      "INSERT INTO lighthouse (project, week, performance, accessibility, best_practices, seo) VALUES (?,?,?,?,?,?) " +
      "ON CONFLICT(project, week) DO UPDATE SET performance=excluded.performance, accessibility=excluded.accessibility, best_practices=excluded.best_practices, seo=excluded.seo",
    ).bind(p.repo, week, s.performance, s.accessibility, s.best_practices, s.seo);
  });
  if (stmts.length) await env.DB.batch(stmts);
  if (failed.length) {
    const code = (["rate", "http", "parse"] as const).find((c) => failed.includes(c)) ?? "unknown"; // a quota answer explains the rest
    throw new JobError(code, `psi ${failed.length}/${sites.length} failed`);
  }
}
