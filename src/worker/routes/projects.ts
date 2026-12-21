import type { Env } from "../env";
import { parseDeps } from "../lib/github-parse";
import { json } from "../lib/http";
import { withPct } from "./stats";

type Rows<T> = { results: T[] };
interface P {
  repo: string; name: string; url: string | null; deps: string | null; topics: string | null; description: string | null; language: string | null;
  stars: number | null; forks: number | null; created_at: string | null; pushed_at: string | null; release_tag: string | null; release_at: string | null;
  license: string | null; commit_count: number | null; loc: number | null; ci_state: string | null;
  tagline: string | null; featured: number | null; cover_path: string | null; readme_excerpt: string | null; links_json: string | null;
  stage: string | null; stage_updated: string | null;
}

/** statusCheckRollup state -> the {status, conclusion, url} chip shape the UI already renders. */
const ciOf = (repo: string, s: string | null) =>
  !s ? null : {
    status: s === "SUCCESS" || s === "FAILURE" || s === "ERROR" ? "completed" : "in_progress",
    conclusion: s === "SUCCESS" ? "success" : s === "FAILURE" || s === "ERROR" ? "failure" : null,
    url: `https://github.com/${repo}/actions`,
  };
const latencyOf = (j: string): number[] => { try { const a = JSON.parse(j); return Array.isArray(a) ? a.filter((x) => typeof x === "number") : []; } catch { return []; } };
const linksOf = (t: string | null): { label: string; url: string }[] => { try { const a = JSON.parse(t ?? "[]"); return Array.isArray(a) ? a.filter((x) => typeof x?.label === "string" && typeof x?.url === "string") : []; } catch { return []; } };
/** A json_group_array of json_array rows -> those rows; anything else -> []. */
const tuples = (j: string | undefined): unknown[][] => { try { const a = JSON.parse(j ?? "[]"); return Array.isArray(a) ? a.filter(Array.isArray) : []; } catch { return []; } };
const topicsOf = (t: string | null): string[] => { try { const a = JSON.parse(t ?? "[]"); return Array.isArray(a) ? a.filter((x) => typeof x === "string") : []; } catch { return []; } };

/** 8-hex FNV-1a: a cache-busting tag, not security. */
const tag = (s: string) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return (h >>> 0).toString(16).padStart(8, "0"); };

export async function route(req: Request, env: Env, pathname: string): Promise<Response | null> {
  if (req.method !== "GET" || pathname !== "/api/projects") return null;
  const db = env.DB;
  const { results: projects } = await db.prepare(
    "SELECT repo, name, url, deps, topics, description, language, stars, forks, created_at, pushed_at, release_tag, release_at, license, commit_count, loc, ci_state, tagline, featured, cover_path, readme_excerpt, links_json, stage, stage_updated FROM projects ORDER BY name",
  ).all<P>();
  // Constant statement count (D1 free tier: 50 queries/invocation), however many projects there are.
  const [lh, api, langs, freq, upt] = (await db.batch([
    db.prepare("SELECT l.* FROM lighthouse l WHERE l.week = (SELECT MAX(week) FROM lighthouse WHERE project = l.project)"),
    db.prepare("SELECT url, name, indicator FROM api_status"),
    // One row per repo, its list as JSON text: about a third of the bytes and objects of one row per entry (CPU check, docs/next-session.md).
    db.prepare("SELECT repo, json_group_array(json_array(lang, bytes, color)) AS j FROM languages GROUP BY repo"),
    db.prepare("SELECT repo, json_group_array(json_array(week, \"add\", \"del\")) AS j FROM code_freq GROUP BY repo"), // order not guaranteed: sorted below
    db.prepare("SELECT project, up, uptime30d, latency_json FROM uptime_summary"), // maintained by the uptime cron; no checks scan here
  ])) as Rows<any>[];
  const by = <T extends object>(r: Rows<T>, k: keyof T) => new Map(r.results.map((x) => [x[k], x]));
  const lists = (r: Rows<{ repo: string; j: string }>) => new Map(r.results.map((x) => [x.repo, x.j]));
  const lhBy = by(lh, "project"), apiBy = by(api, "url"), langBy = lists(langs), freqBy = lists(freq);
  const uptBy = by(upt, "project");
  const body = projects.map((p) => {
    const site = !!p.url;
    const a = site ? (uptBy.get(p.repo) as { up: number; uptime30d: number | null; latency_json: string } | undefined) : undefined;
    const l = site ? lhBy.get(p.repo) : undefined;
    return {
      repo: p.repo, name: p.name, url: p.url || null,
      up: a ? !!a.up : null,
      uptime30d: a?.uptime30d ?? null,
      latencyMs: a ? latencyOf(a.latency_json) : [],
      ci: ciOf(p.repo, p.ci_state), ciState: p.ci_state,
      lighthouse: l ? { week: l.week, performance: l.performance, accessibility: l.accessibility, best_practices: l.best_practices, seo: l.seo } : null,
      deps: parseDeps(p.deps ?? "[]").map((u) => ({ url: u, name: apiBy.get(u)?.name ?? u, indicator: apiBy.get(u)?.indicator ?? "unknown" })),
      description: p.description, topics: topicsOf(p.topics), language: p.language,
      stars: p.stars ?? 0, forks: p.forks ?? 0, createdAt: p.created_at, pushedAt: p.pushed_at,
      release: p.release_tag ? { tag: p.release_tag, at: p.release_at } : null,
      license: p.license, commitCount: p.commit_count, loc: p.loc,
      tagline: p.tagline ?? null, featured: !!p.featured, cover: p.cover_path ? `/img/${p.name}?v=${tag(p.cover_path + "|" + (p.pushed_at ?? ""))}` : null, readme: p.readme_excerpt ?? null, links: linksOf(p.links_json),
      stage: p.stage ?? null, stageUpdated: p.stage ? p.stage_updated ?? null : null,
      languages: withPct(tuples(langBy.get(p.repo)).map(([lang, bytes, color]) => ({ lang: String(lang), bytes: Number(bytes), color: color === null ? null : String(color) }))),
      codeFreq: tuples(freqBy.get(p.repo)).map(([week, add, del]) => ({ week: Number(week), add: Number(add), del: Number(del) })).sort((a, b) => a.week - b.week), // public repos only: private repos have no rows here
    };
  });
  return json(body, 200, 300);
}
