// Worst-case hub data for the CPU check (tests/bench/hub-cpu.bench.ts) and for a local `wrangler dev` run (seed SQL below).
// 100 public projects (MAX_REPOS) with every field at its cap, 20 private repos in the aggregates. Fixtures only: never shipped.
// @ts-ignore no @types/node
import { readFileSync } from "node:fs";
// @ts-ignore no @types/node
import { DatabaseSync } from "node:sqlite";
import { CODEFREQ_WEEKS, COMMITS_KEPT, HEATMAP_DAYS, LATENCY_POINTS, MAX_REPOS } from "../../src/worker/config";

export const PUBLIC = MAX_REPOS, PRIVATE = 20;
export const MIGRATIONS = ["0001_init", "0002_hub", "0003_status", "0004_backfill", "0005_showcase", "0006_freshness", "0007_drop_ci", "0008_stage"];
const LANGS = ["TypeScript", "JavaScript", "CSS", "HTML", "Rust", "Python", "GLSL", "Shell", "Go", "Svelte"];
const words = (n: number, seed: number) => Array.from({ length: n }, (_, i) => ["hub", "graph", "render", "signal", "atlas", "pixel", "worker", "stream"][(i + seed) % 8]).join(" ");

/** Every INSERT for the worst case, as [sql, args] pairs (args inline-safe: numbers and plain ASCII strings). */
export function seedRows(publicRepos = PUBLIC, now = new Date("2026-12-21T00:00:00Z")): [string, (string | number | null)[]][] {
  const out: [string, (string | number | null)[]][] = [];
  const iso = (ms: number) => new Date(ms).toISOString();
  const day = 864e5;
  for (let i = 0; i < publicRepos; i++) {
    const name = `project-${String(i).padStart(3, "0")}`, repo = `vincentwesley/${name}`;
    const readme = (words(160, i) + ".").slice(0, 1199) + "…"; // readmeExcerpt's 1200-char cap
    const deps = JSON.stringify(Array.from({ length: 10 }, (_, k) => `https://status${(i + k) % 12}.example.com`)); // parseDeps cap: 10
    const links = JSON.stringify(Array.from({ length: 6 }, (_, k) => ({ label: `Link ${k}`, url: `https://example.com/${name}/${k}` })));
    const topics = JSON.stringify(Array.from({ length: 20 }, (_, k) => `topic-${k}`)); // GraphQL asks for 20
    out.push([
      "INSERT INTO projects (repo,name,url,topics,deps,updated_at,description,language,stars,forks,created_at,pushed_at,release_tag,release_at,license,commit_count,loc,ci_state,tagline,featured,cover_path,readme_excerpt,links_json,repo_id,stage,stage_updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [repo, name, `https://${name}.example.com`, topics, deps, iso(+now), words(50, i).slice(0, 350), "TypeScript", i, i % 7, iso(+now - 400 * day), iso(+now - i * 3600e3),
        "v1.2.3", iso(+now - 10 * day), "MIT", 1000 + i, 50_000 + i, i % 5 ? "SUCCESS" : "FAILURE", words(18, i).slice(0, 120), i < 6 ? 1 : 0, "docs/cover.png", readme, links, `R_${i}`, "Building", "2026-12-18"],
    ]);
    LANGS.forEach((l, k) => out.push(["INSERT INTO languages (repo,lang,bytes,color) VALUES (?,?,?,?)", [repo, l, 100_000 - k * 9000 + i, "#3178c6"]]));
    for (let w = 0; w < CODEFREQ_WEEKS; w++) out.push(["INSERT INTO code_freq (repo,week,\"add\",\"del\") VALUES (?,?,?,?)", [repo, 1_750_000_000 + w * 604_800, 100 + w, 50 + w]]);
    out.push(["INSERT INTO uptime_summary (project,up,uptime30d,latency_json,updated_at) VALUES (?,?,?,?,?)",
      [repo, 1, 99.9, JSON.stringify(Array.from({ length: LATENCY_POINTS }, (_, k) => 100 + ((k * 37 + i) % 400))), Math.floor(+now / 1000)]]);
    for (let w = 0; w < 12; w++) out.push(["INSERT INTO lighthouse (project,week,performance,accessibility,best_practices,seo) VALUES (?,?,?,?,?,?)", [repo, `2026-W${String(40 + w).padStart(2, "0")}`, 90, 100, 100, 100]]);
    for (let d = 0; d < 30; d++) out.push(["INSERT INTO daily_uptime (project,date,up,total) VALUES (?,?,?,?)", [repo, iso(+now - d * day).slice(0, 10), 96, 96]]);
  }
  for (let k = 0; k < 12; k++) out.push(["INSERT INTO api_status (url,name,indicator,description,ts) VALUES (?,?,?,?,?)", [`https://status${k}.example.com`, `Service ${k}`, "none", "All good", +now]]);
  for (let d = 0; d < HEATMAP_DAYS; d++) out.push(["INSERT INTO commits_daily (date,count) VALUES (?,?)", [iso(+now - d * day).slice(0, 10), d % 9]]);
  for (let c = 0; c < COMMITS_KEPT; c++) out.push(["INSERT INTO commits_recent (repo,sha,message,author,ts,url) VALUES (?,?,?,?,?,?)",
    [`vincentwesley/project-${String(c % 10).padStart(3, "0")}`, `sha${c}`, words(10, c), "vincentwesley", iso(+now - c * 3600e3), `https://github.com/vincentwesley/x/commit/sha${c}`]]);
  out.push(["INSERT INTO private_agg (id,repos,commit_count,loc) VALUES (1,?,?,?)", [PRIVATE, 4000, 300_000]]);
  LANGS.forEach((l, k) => out.push(["INSERT INTO totals_private (lang,bytes,color) VALUES (?,?,?)", [l, 50_000 - k * 1000, "#3178c6"]]));
  for (const job of ["github", "uptime", "posts", "loc", "psi", "prune"]) out.push(["INSERT INTO jobs (job,last_ok,last_err_code,last_err_at,alerted_at) VALUES (?,?,?,?,?)", [job, Math.floor(+now / 1000) - 600, null, null, null]]);
  out.push(["INSERT INTO meta (key,value) VALUES (?,?)", ["token_exp", String(Math.floor(+now / 1000) + 200 * 86400)]]);
  return out;
}

/** In-memory SQLite with the real migrations and the worst-case rows. */
export function seededSqlite(publicRepos = PUBLIC): DatabaseSync {
  const raw = new DatabaseSync(":memory:");
  for (const f of MIGRATIONS) raw.exec(readFileSync(new URL(`../../migrations/${f}.sql`, import.meta.url), "utf8"));
  raw.exec("DELETE FROM projects; DELETE FROM private_agg;"); // 0004's backfill may leave rows on an empty db; start clean
  for (const [sql, args] of seedRows(publicRepos)) raw.prepare(sql).run(...args);
  return raw;
}

const lit = (v: string | number | null) => (v === null ? "NULL" : typeof v === "number" ? String(v) : `'${v.replace(/'/g, "''")}'`);
/** The same rows as one SQL file, for `wrangler d1 execute devpulse --local --file <it>` after the local migrations. */
export function seedSql(): string {
  return ["DELETE FROM projects;", "DELETE FROM private_agg;", ...seedRows().map(([sql, args]) => {
    let i = 0;
    return sql.replace(/\?/g, () => lit(args[i++])) + ";";
  })].join("\n") + "\n";
}
