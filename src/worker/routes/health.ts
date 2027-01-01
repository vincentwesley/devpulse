import type { Env } from "../env";
import { computeHealth, hubFilesOf, hubGapsOf, repoCap, type JobRow } from "../lib/jobs";
import { json } from "../lib/http";

/** GET /api/health: job ages, stale flags, token days left, public repos shown vs eligible, public projects with no blurb / stage, repo files the hub can't use as written, the day the token runs out. Never cached; 503 when D1 is unreachable. */
export async function route(req: Request, env: Env, pathname: string): Promise<Response | null> {
  if (req.method !== "GET" || pathname !== "/api/health") return null;
  try {
    const [jobs, exp, cap, gaps] = (await env.DB.batch([env.DB.prepare("SELECT job, last_ok, last_err_code, last_err_at, alerted_at FROM jobs"), env.DB.prepare("SELECT value FROM meta WHERE key='token_exp'"), env.DB.prepare("SELECT value FROM meta WHERE key='repo_cap'"), env.DB.prepare("SELECT value FROM meta WHERE key='gaps'")])) as { results: any[] }[];
    const h = computeHealth(jobs.results as JobRow[], exp.results[0]?.value);
    return json({ ok: !h.stale, ...h, repos: repoCap(cap.results[0]?.value), gaps: hubGapsOf(gaps.results[0]?.value), files: hubFilesOf(gaps.results[0]?.value) }, 200);
  } catch {
    return json({ ok: false }, 503);
  }
}
