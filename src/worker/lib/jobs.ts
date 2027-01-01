// Cron heartbeats, token expiry and health math. Only error CODES are stored and served (auth, rate, http...), never messages.
export type ErrCode = "auth" | "rate" | "http" | "parse" | "budget" | "unknown";

export class JobError extends Error {
  constructor(public code: ErrCode, message: string = code) { super(message); }
}
/**
 * A short, safe detail for logs: a JobError's own message (we write those, and they never hold a repo name, path or token),
 * otherwise only the error's class name (TimeoutError, TypeError...). Never a foreign error message.
 */
export const errDetail = (e: unknown): string =>
  e instanceof JobError ? e.message.slice(0, 80) : e instanceof Error ? e.name.slice(0, 40) : typeof e;
export const errCode = (e: unknown): ErrCode =>
  e instanceof JobError ? e.code : e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError" || e instanceof TypeError) ? "http" : "unknown";

/** Token expiry seen on the latest GitHub response this invocation. undefined = none seen, null = header absent/malformed. */
export const seen: { expiry: number | null | undefined } = { expiry: undefined };

/** `GitHub-Authentication-Token-Expiration: 2026-12-31 12:00:00 UTC` -> unix seconds, or null if absent/malformed/implausible. */
export function parseExpiry(h: string | null | undefined): number | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\s*(?:UTC|Z|([+-]\d{2}):?(\d{2})))?$/.exec((h ?? "").trim());
  const ms = m ? Date.parse(`${m[1]}T${m[2]}${m[3] ? `${m[3]}:${m[4]}` : "Z"}`) : NaN;
  return Number.isFinite(ms) && ms > Date.UTC(2020, 0, 1) && ms < Date.UTC(2100, 0, 1) ? Math.floor(ms / 1000) : null;
}
export const noteExpiry = (r: Response) => { seen.expiry = parseExpiry(r.headers.get("GitHub-Authentication-Token-Expiration")); };

const now = () => Math.floor(Date.now() / 1000);

export async function beat(db: D1Database, job: string, err?: ErrCode): Promise<void> {
  try {
    await (err
      ? db.prepare("INSERT INTO jobs (job,last_err_code,last_err_at) VALUES (?1,?2,?3) ON CONFLICT(job) DO UPDATE SET last_err_code=?2, last_err_at=COALESCE(last_err_at,?3)").bind(job, err, now())
      : db.prepare("INSERT INTO jobs (job,last_ok) VALUES (?1,?2) ON CONFLICT(job) DO UPDATE SET last_ok=?2, last_err_code=NULL, last_err_at=NULL").bind(job, now())).run();
  } catch { /* a heartbeat must never break the job */ }
}

/** Persist the token expiry seen this run (null clears it, e.g. a non-expiring token replaced an old one). */
export async function persistExpiry(db: D1Database): Promise<void> {
  const e = seen.expiry;
  seen.expiry = undefined;
  if (e === undefined) return;
  try {
    await (e === null ? db.prepare("DELETE FROM meta WHERE key='token_exp'") : db.prepare("INSERT INTO meta (key,value) VALUES ('token_exp',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(String(e))).run();
  } catch {}
}

/** Every job the cron runs (cron.ts `run` names). /api/health shows only these; the daily prune deletes any other `jobs` row,
 *  e.g. ones an older deploy wrote, which would otherwise sit in /api/health forever with a growing age. */
export const JOBS = ["github", "uptime", "posts", "prune", "loc", "psi"] as const;
export type JobName = (typeof JOBS)[number];

/** How often the cron runs each job, in minutes (cron.ts). /api/health shows it beside the age, so a weekly job's
 *  age of a few days reads as on time, not as stuck. The LOC and PSI slots skip that slot's other work, as cron.ts says. */
export const EVERY_MIN: Record<JobName, number> = { github: 15, uptime: 15, posts: 60, prune: 1440, loc: 1440, psi: 10080 };
const isJob = (j: string): j is JobName => (JOBS as readonly string[]).includes(j);

export interface JobRow { job: string; last_ok: number | null; last_err_code: string | null; last_err_at: number | null; alerted_at: number | null }
export const GITHUB_STALE_S = 3 * 3600, UPTIME_STALE_S = 45 * 60, TOKEN_WARN_DAYS = 14;

/** Unix time the job went stale (failing, or silent, for longer than `limit` seconds), or null while healthy / unknown. */
export function staleSince(j: JobRow | undefined, limit: number, t = now()): number | null {
  if (!j) return null;
  if (j.last_err_at != null && t - j.last_err_at > limit) return j.last_ok ?? j.last_err_at;
  if (j.last_ok != null && t - j.last_ok > limit) return j.last_ok;
  return null;
}

export const daysLeft = (exp: string | null | undefined, t = now()) => (exp && Number.isFinite(+exp) ? Math.floor((+exp - t) / 86400) : null);

/** The day (UTC) the GitHub token runs out, "YYYY-MM-DD", or null when GitHub gave none. */
export const tokenDay = (exp: string | null | undefined): string | null => (daysLeft(exp) == null ? null : new Date(+exp! * 1000).toISOString().slice(0, 10));

export function computeHealth(rows: JobRow[], exp: string | null | undefined, t = now()) {
  const by = new Map(rows.map((r) => [r.job, r]));
  const since = [staleSince(by.get("github"), GITHUB_STALE_S, t), staleSince(by.get("uptime"), UPTIME_STALE_S, t)].filter((x): x is number => x != null);
  return {
    stale: since.length > 0,
    since: since.length ? new Date(Math.min(...since) * 1000).toISOString() : null,
    tokenDaysLeft: daysLeft(exp, t),
    tokenExpires: tokenDay(exp), // the day only, never anything of the token itself
    jobs: Object.fromEntries(rows.filter((r) => isJob(r.job)).map((r) => [r.job, { ageMin: r.last_ok == null ? null : Math.max(0, Math.floor((t - r.last_ok) / 60)), everyMin: EVERY_MIN[r.job as JobName], ok: r.last_err_code == null && r.last_ok != null, err: r.last_err_code ?? null }])),
  };
}

/** meta('repo_cap') -> what /api/health shows about the public-repo cap. Counts only, never names. null before the first sync or on bad JSON. */
export function repoCap(raw: string | null | undefined): { shown: number; eligible: number; capped: boolean } | null {
  try {
    const j = JSON.parse(raw ?? "null") as { shown?: unknown; eligible?: unknown; truncated?: unknown } | null;
    if (!j || typeof j.shown !== "number" || typeof j.eligible !== "number") return null;
    return { shown: j.shown, eligible: j.eligible, capped: j.eligible > j.shown || j.truncated === true };
  } catch {
    return null;
  }
}

/** meta 'gaps' JSON -> { noBlurb, noStage, staleStage, noCover, maybeStale, idleBuilding } public repo names, or null before the first sync. Lists added later are [] in rows written before them. */
export function hubGapsOf(raw: string | null | undefined): { noBlurb: string[]; noStage: string[]; staleStage: string[]; noCover: string[]; maybeStale: string[]; idleBuilding: string[] } | null {
  try {
    const j = JSON.parse(raw ?? "null") as { noBlurb?: unknown; noStage?: unknown; staleStage?: unknown; noCover?: unknown; maybeStale?: unknown; idleBuilding?: unknown } | null;
    const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null);
    const [a, b] = [list(j?.noBlurb), list(j?.noStage)];
    return a && b ? { noBlurb: a, noStage: b, staleStage: list(j?.staleStage) ?? [], noCover: list(j?.noCover) ?? [], maybeStale: list(j?.maybeStale) ?? [], idleBuilding: list(j?.idleBuilding) ?? [] } : null;
  } catch {
    return null;
  }
}

/** meta 'gaps' JSON -> its `files` list (see fileProblems), or null before a sync that writes it. Fixed words and public names only. */
export function hubFilesOf(raw: string | null | undefined): { repo: string; file: string; problem: string }[] | null {
  try {
    const f = (JSON.parse(raw ?? "null") as { files?: unknown } | null)?.files;
    return Array.isArray(f) ? f.flatMap((x) => (x && [x.repo, x.file, x.problem].every((s) => typeof s === "string") ? [{ repo: x.repo, file: x.file, problem: x.problem }] : [])) : null;
  } catch {
    return null;
  }
}
