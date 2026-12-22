import type { Env } from "./env";
import { BLOBS_MAX, BLOBS_TIMEOUT_MS, COMMITS_KEPT, COMMITS_PER_REPO, GQL_RETRY_DELAY_MS, GQL_TIMEOUT_MS, HEATMAP_DAYS, MAX_REPO_PAGES, MAX_REPOS, NOTES_MAX_BYTES, README_MAX_BYTES, REPO_PAGE } from "./config";
import { extraFromRow, extraFromText, HIDE_STAGES, hubGaps, mapCalendar, mapRepos, MAX_DEPS_FILE, noteCandidates, siteUrl, type CalendarResp, type Extra, type GqlRepo, type ReposResp, type StoredExtra } from "./lib/github-parse";
import { errCode, errDetail, JobError, noteExpiry } from "./lib/jobs";

export const API = "https://api.github.com";
export const ghHeaders = (env: Env) => ({ Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "devpulse" });

export async function gql<T>(env: Env, query: string, variables: object, timeoutMs = GQL_TIMEOUT_MS): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`${API}/graphql`, { method: "POST", headers: ghHeaders(env), body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) { // name the failure in the log: our timeout vs. a network error
    throw new JobError("http", (e as Error)?.name === "TimeoutError" || (e as Error)?.name === "AbortError" ? `graphql timeout ${timeoutMs / 1000}s` : "graphql network error");
  }
  if (!r.ok) throw new JobError(r.status === 401 ? "auth" : r.status === 403 || r.status === 429 ? "rate" : "http", `graphql ${r.status}`);
  noteExpiry(r);
  const j = (await r.json()) as T & { errors?: { type?: string }[] };
  if (Array.isArray(j.errors) && j.errors.length) throw new JobError(j.errors.some((e) => e?.type === "RATE_LIMITED") ? "rate" : "parse", "graphql errors"); // partial data must never drive deletes
  return j;
}

export const TOPICS = "repositoryTopics(first:20){nodes{topic{name}}}";
const REPOS_QUERY = `query($after:String,$n:Int!){viewer{repositories(first:$n,after:$after,ownerAffiliations:OWNER,isFork:false,orderBy:{field:PUSHED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{
id nameWithOwner name isPrivate isArchived updatedAt description homepageUrl ${TOPICS} stargazerCount forkCount createdAt pushedAt
primaryLanguage{name} languages(first:10,orderBy:{field:SIZE,direction:DESC}){edges{size node{name color}}}
latestRelease{tagName publishedAt} licenseInfo{spdxId name}
object(expression:"HEAD:.devpulse.json"){...on Blob{byteSize}} readme:object(expression:"HEAD:README.md"){...on Blob{byteSize}}
notes:object(expression:"HEAD:docs/next-session.md"){...on Blob{byteSize}}
defaultBranchRef{target{...on Commit{statusCheckRollup{state} history(first:10){totalCount nodes{oid messageHeadline committedDate url author{name user{login}}}}}}}
}}}}`;
// File text for up to BLOBS_MAX public repos in one call: aliased lookups, names passed as variables (never spliced in),
// and only the files the repo list showed to exist within the size limits.
// `np` is the second place a repo keeps its progress notes (MetaLensVGC's CLAUDE.md names docs/prompts/next-session.md).
// The light repo list doesn't ask for its size (one lookup fewer there, where GitHub timed out on 16 Dec), so it is asked
// only for repos with no docs/next-session.md, in this call whose failure never fails the sync, and its text is dropped
// when the size it reports is over NOTES_MAX_BYTES.
const FILES = [["dp", "HEAD:.devpulse.json"], ["rm", "HEAD:README.md"], ["nt", "HEAD:docs/next-session.md"], ["np", "HEAD:docs/prompts/next-session.md"]] as const;
type FileKey = (typeof FILES)[number][0];
export interface BlobWant { full: string; files: FileKey[] }

/** Which of a repo's files to fetch: present on the default branch and within the size limits; the second notes path
 *  only when the repo has no docs/next-session.md (a notes file over the limit is not replaced by the other one). */
export function wantedFiles(n: GqlRepo): FileKey[] {
  const ok = (b: { byteSize?: number | null } | null | undefined, max: number) => typeof b?.byteSize === "number" && b.byteSize <= max;
  const notes: FileKey[] = ok(n.notes, NOTES_MAX_BYTES) ? ["nt"] : typeof n.notes?.byteSize === "number" ? [] : ["np"];
  return [...(ok(n.object, MAX_DEPS_FILE) ? ["dp" as const] : []), ...(ok(n.readme, README_MAX_BYTES) ? ["rm" as const] : []), ...notes];
}

export function blobsQuery(wants: BlobWant[]): { query: string; variables: Record<string, string> } {
  const variables: Record<string, string> = {};
  const vars: string[] = [], fields: string[] = [];
  wants.forEach(({ full, files }, i) => {
    const [owner, name] = full.split("/");
    variables[`o${i}`] = owner; variables[`n${i}`] = name;
    vars.push(`$o${i}:String!,$n${i}:String!`);
    fields.push(`r${i}:repository(owner:$o${i},name:$n${i}){${FILES.filter(([k]) => files.includes(k)).map(([k, path]) => `${k}:object(expression:"${path}"){...on Blob{${k === "np" ? "byteSize " : ""}text}}`).join(" ")}}`);
  });
  return { query: `query(${vars.join(",")}){${fields.join(" ")}}`, variables };
}
type Blob = { text?: string | null; byteSize?: number | null } | null | undefined;
/** The second notes file's text, only when GitHub reports a size within NOTES_MAX_BYTES. */
const altNotes = (b: Blob): string | null => (b && typeof b.byteSize === "number" && b.byteSize <= NOTES_MAX_BYTES ? b.text ?? null : null);
type BlobsResp = { data?: Record<string, Partial<Record<FileKey, Blob>> | null> };

/** Each wanted repo's file data. Repos with no file to read need no request. Throws on any failure: the caller keeps stored data. */
export async function fetchBlobs(env: Env, nodes: GqlRepo[]): Promise<Map<string, Extra>> {
  const out = new Map<string, Extra>();
  const wants = nodes.map((n) => ({ full: n.nameWithOwner, files: wantedFiles(n) }));
  for (const w of wants) if (!w.files.length) out.set(w.full, extraFromText(null, null, null));
  const ask = wants.filter((w) => w.files.length);
  if (!ask.length) return out;
  const { query, variables } = blobsQuery(ask);
  const data = (await gql<BlobsResp>(env, query, variables, BLOBS_TIMEOUT_MS)).data;
  if (!data) throw new JobError("parse", "graphql files: no data");
  ask.forEach(({ full }, i) => { const r = data[`r${i}`]; out.set(full, extraFromText(r?.dp?.text, r?.rm?.text, r?.nt?.text ?? altNotes(r?.np))); });
  return out;
}

const RETRYABLE = new Set(["graphql 502", "graphql 503", "graphql 504"]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Change check: same ordering and fields the fingerprint needs, none of the heavy ones (languages, README, history).
const CHECK_REPOS = 100; // ponytail: fingerprint covers the 100 most recently pushed repos; the hourly full sync is the safety net for the rest
const CHECK_QUERY = `query{viewer{repositories(first:${CHECK_REPOS},ownerAffiliations:OWNER,isFork:false,orderBy:{field:PUSHED_AT,direction:DESC}){nodes{id nameWithOwner pushedAt updatedAt isPrivate isArchived defaultBranchRef{target{...on Commit{statusCheckRollup{state}}}}}}}}`;
const CAL_QUERY = "query($login:String!,$from:DateTime!,$to:DateTime!){user(login:$login){contributionsCollection(from:$from,to:$to){contributionCalendar{weeks{contributionDays{date contributionCount}}}}}}";

// Multi-row inserts stay under D1's 100 bound-parameter cap: <=10 languages x4, <=10 commits x6.
const rows = (n: number, w: number) => Array(n).fill(`(${Array(w).fill("?").join(",")})`).join(",");

/** SHA-256 over the fields that make a full sync worthwhile. Stored as a hash only, so no private repo name is persisted. */
export async function fingerprint(nodes: (GqlRepo | null)[]): Promise<string> {
  const text = nodes.filter((n): n is GqlRepo => !!n).slice(0, CHECK_REPOS)
    .map((n) => [n.id, n.nameWithOwner, n.pushedAt, n.updatedAt, n.isPrivate, n.isArchived, n.defaultBranchRef?.target?.statusCheckRollup?.state].join("|")).join("\n");
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Every 15 min: hourly slots run the full sync; the others run one small query and sync only when the fingerprint moved.
 * Slots: check = 1 fetch + 1 D1 read; changed = + the full sync (<= MAX_REPO_PAGES + 1 fetches).
 */
export async function githubTick(env: Env, now: Date, hourly: boolean): Promise<void> {
  if (!env.GITHUB_TOKEN) throw new JobError("auth", "GITHUB_TOKEN missing");
  if (!hourly) {
    const nodes = (await gql<ReposResp>(env, CHECK_QUERY, {})).data?.viewer?.repositories.nodes;
    if (!nodes) throw new JobError("parse", "graphql check: no data");
    const stored = await env.DB.prepare("SELECT value FROM meta WHERE key='fp'").first<{ value: string }>();
    if (stored?.value === (await fingerprint(nodes))) return;
  }
  await syncGithub(env, now);
}

const RENAMED: (readonly [string, string])[] = [...["projects", "languages", "code_freq", "commits_recent"].map((t) => [t, "repo"] as const),
  ...["uptime_summary", "daily_uptime", "incidents", "checks", "lighthouse"].map((t) => [t, "project"] as const)];

export async function syncGithub(env: Env, now = new Date()): Promise<void> {
  if (!env.GITHUB_TOKEN) return console.warn("GITHUB_TOKEN missing, skipping GitHub sync");
  const db = env.DB;

  // (1) one GraphQL query per page (<= MAX_REPO_PAGES). Any failure throws before a single write, so a bad sync never deletes data.
  const nodes: GqlRepo[] = [];
  let after: string | null = null, more = false, retries = 1;
  const page = async (vars: object): Promise<ReposResp> => {
    try { return await gql<ReposResp>(env, REPOS_QUERY, vars); } catch (e) {
      if (!(retries > 0 && e instanceof JobError && RETRYABLE.has(e.message))) throw e;
      retries--; // GitHub's own timeout: one more try per sync, after a short wait
      console.warn(`repo list ${e.message}, retrying once`);
      await sleep(GQL_RETRY_DELAY_MS);
      return gql<ReposResp>(env, REPOS_QUERY, vars);
    }
  };
  for (let i = 0; i < MAX_REPO_PAGES; i++) {
    const conn: NonNullable<NonNullable<ReposResp["data"]>["viewer"]>["repositories"] | undefined = (await page({ after, n: REPO_PAGE })).data?.viewer?.repositories;
    if (!conn) throw new JobError("parse", "graphql repositories: no data");
    nodes.push(...conn.nodes.filter((n): n is GqlRepo => !!n));
    more = conn.pageInfo.hasNextPage;
    if (!more) break;
    after = conn.pageInfo.endCursor;
  }
  // Wipe guard input and each project's stored file data (the fallback), in one read.
  const prev = (await db.prepare("SELECT repo, repo_id, deps, tagline, featured, cover_path, links_json, readme_excerpt, stage, stage_updated, url FROM projects")
    .all<{ repo: string; repo_id: string | null } & StoredExtra>()).results;

  // (2) each public repo's files (.devpulse.json, README, progress notes), in their own call. A failure here never fails the sync:
  // those projects keep what they showed last time, and repos remembered as Scrapped stay hidden.
  const byName = new Map(nodes.map((n) => [n.nameWithOwner, n]));
  const candidates = noteCandidates(nodes, Infinity);
  let fresh = new Map<string, Extra>();
  try { fresh = await fetchBlobs(env, candidates.slice(0, BLOBS_MAX).map((f) => byName.get(f)!)); } catch (e) { console.warn(`repo files sync failed: ${errCode(e)} (${errDetail(e)}), keeping stored project data`); }
  const extras = new Map<string, Extra>(prev.map((p) => [p.repo, extraFromRow(p)]));
  const stale = candidates.some((full) => !fresh.has(full)); // files call failed, or more candidates than BLOBS_MAX
  if (stale) {
    const row = await db.prepare("SELECT value FROM meta WHERE key='scrapped'").first<{ value: string }>();
    let remembered: unknown = [];
    try { remembered = JSON.parse(row?.value ?? "[]"); } catch { /* unreadable list: nothing remembered */ }
    if (Array.isArray(remembered)) for (const full of remembered) if (typeof full === "string") extras.set(full, { ...(extras.get(full) ?? extraFromText(null, null, null)), stage: "Scrapped" });
  }
  for (const [full, x] of fresh) extras.set(full, x);
  for (const full of candidates) if (!extras.has(full)) extras.set(full, extraFromText(null, null, null)); // new repo beyond BLOBS_MAX, or files call failed
  const shown = new Set(candidates);
  const scrapped = [...extras].filter(([full, x]) => shown.has(full) && x.stage && HIDE_STAGES.has(x.stage)).map(([full]) => full).sort();

  const { pub: repos, priv, eligible } = mapRepos(nodes, MAX_REPOS, extras);
  if (repos.length === MAX_REPOS) console.warn(`syncing the ${MAX_REPOS} most recently pushed public repos`);
  if (more) console.warn(`repo list truncated at ${nodes.length} repos, keeping previous private aggregates`);
  const ts = now.toISOString();

  // Wipe guard: an empty or less-than-half answer while rows exist is a bad response, never a mass delete. It counts the public
  // repos GitHub answered with, before the hub's own hiding (Scrapped notes, archived, devpulse-ignore, HIDDEN_REPOS): those
  // are deliberate, and counting only the shown ones made every sync fail for good once most projects were hidden at once.
  const answered = nodes.filter((n) => !n.isPrivate).length;
  if (prev.length && answered * 2 < prev.length) throw new JobError("parse", `sync returned ${answered} of ${prev.length} repos, refusing to delete`);
  // Rename: same permanent id under a new name. Re-key every table in this batch (OR IGNORE: a PK clash leaves the old row for orphan cleanup).
  const idToRepo = new Map(prev.flatMap((p) => (p.repo_id ? [[p.repo_id, p.repo] as const] : [])));
  const renames = repos.flatMap((r) => { const old = r.repo_id ? idToRepo.get(r.repo_id) : undefined; return old && old !== r.full_name ? [{ old, to: r.full_name, name: r.name }] : []; });
  const bare = (full: string) => full.split("/").pop()!;

  // Every selected repo gets updated_at=ts, so stale projects are `updated_at <> ts` (one bound param, however many repos).
  // Private repos: aggregates only (language bytes, repo + commit counts); nothing identifying is ever bound.
  await db.batch([
    ...renames.flatMap((x) => [
      ...RENAMED.map(([t, col]) => db.prepare(`UPDATE OR IGNORE ${t} SET ${col}=? WHERE ${col}=?`).bind(x.to, x.old)),
      db.prepare("UPDATE repo_alias SET repo=? WHERE repo=?").bind(x.to, x.old), // chains: a -> b -> c
      db.prepare("DELETE FROM repo_alias WHERE old_name=?").bind(x.name), // renamed back
      // Case-only renames need no alias: lookups are case-insensitive.
      ...(bare(x.old).toLowerCase() === x.name.toLowerCase() ? [] : [db.prepare("INSERT INTO repo_alias (old_name,repo) VALUES (?,?) ON CONFLICT(old_name) DO UPDATE SET repo=excluded.repo").bind(bare(x.old), x.to)]),
    ]),
    ...repos.flatMap((r) => [
      db.prepare(
        "INSERT INTO projects (repo,name,url,topics,deps,description,language,stars,forks,created_at,pushed_at,release_tag,release_at,license,commit_count,ci_state,tagline,featured,cover_path,readme_excerpt,links_json,updated_at,repo_id,stage,stage_updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) " +
        "ON CONFLICT(repo) DO UPDATE SET name=excluded.name,url=excluded.url,topics=excluded.topics,deps=excluded.deps,description=excluded.description,language=excluded.language,stars=excluded.stars,forks=excluded.forks,created_at=excluded.created_at,pushed_at=excluded.pushed_at,release_tag=excluded.release_tag,release_at=excluded.release_at,license=excluded.license,commit_count=excluded.commit_count,ci_state=excluded.ci_state,tagline=excluded.tagline,featured=excluded.featured,cover_path=excluded.cover_path,readme_excerpt=excluded.readme_excerpt,links_json=excluded.links_json,updated_at=excluded.updated_at,repo_id=excluded.repo_id,stage=excluded.stage,stage_updated=excluded.stage_updated",
      ).bind(r.full_name, r.name, siteUrl(r), JSON.stringify(r.topics), JSON.stringify(r.deps), r.description, r.language, r.stars, r.forks, r.created_at, r.pushed_at ?? null, r.release_tag, r.release_at, r.license, r.commit_count, r.ci_state, r.showcase.tagline, r.showcase.featured ? 1 : 0, r.showcase.image, r.readme, JSON.stringify(r.showcase.links), ts, r.repo_id, r.stage ?? null, r.stage_updated),
      db.prepare("DELETE FROM languages WHERE repo=?").bind(r.full_name),
      ...(r.langs.length ? [db.prepare(`INSERT INTO languages (repo,lang,bytes,color) VALUES ${rows(r.langs.length, 4)}`).bind(...r.langs.flatMap((l) => [r.full_name, l.lang, l.bytes, l.color]))] : []),
      ...(r.commits.length ? [db.prepare(`INSERT INTO commits_recent (repo,sha,message,author,ts,url) VALUES ${rows(r.commits.length, 6)} ON CONFLICT(sha) DO UPDATE SET repo=excluded.repo WHERE repo NOT IN (SELECT repo FROM projects)`).bind(...r.commits.flatMap((c) => [c.repo, c.sha, c.message, c.author, c.ts, c.url]))] : []),
    ]),
    db.prepare("DELETE FROM projects WHERE updated_at <> ?").bind(ts),
    ...["commits_recent", "languages", "code_freq"].map((t) => db.prepare(`DELETE FROM ${t} WHERE repo NOT IN (SELECT repo FROM projects)`)),
    db.prepare("DELETE FROM commits_recent WHERE sha NOT IN (SELECT sha FROM commits_recent ORDER BY ts DESC LIMIT ?) AND sha NOT IN (SELECT sha FROM (SELECT sha, ROW_NUMBER() OVER (PARTITION BY repo ORDER BY ts DESC) AS rn FROM commits_recent) WHERE rn <= ?)").bind(COMMITS_KEPT, COMMITS_PER_REPO),
    db.prepare("INSERT INTO meta (key,value) VALUES ('fp',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(await fingerprint(nodes)),
    // Counts only (no names): /api/health tells the owner when public repos were left off (cap reached or repo list cut at MAX_REPO_PAGES).
    db.prepare("INSERT INTO meta (key,value) VALUES ('repo_cap',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify({ shown: repos.length, eligible, truncated: more })),
    // Public projects whose hub entry is thin: /api/health lists them so a session can fill the gap at its source (public names only).
    db.prepare("INSERT INTO meta (key,value) VALUES ('gaps',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(hubGaps(repos))),
    // Public repos whose notes say Scrapped: they have no projects row, so this is how they stay hidden when a notes call fails.
    db.prepare("INSERT INTO meta (key,value) VALUES ('scrapped',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(scrapped)),
    // Truncated list = incomplete private totals: keep the previous ones.
    ...(more ? [] : [
      db.prepare("DELETE FROM totals_private"),
      ...priv.langs.map((l) => db.prepare("INSERT INTO totals_private (lang,bytes,color) VALUES (?,?,?)").bind(l.lang, l.bytes, l.color)),
      // loc is owned by the daily code_frequency slot; this only refreshes counts.
      db.prepare("INSERT INTO private_agg (id,repos,commit_count) VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET repos=excluded.repos,commit_count=excluded.commit_count").bind(priv.repos, priv.commits),
    ]),
  ]);

  // (3) heatmap: daily at 00 UTC or when empty
  const empty = !(await db.prepare("SELECT COUNT(*) AS n FROM commits_daily").first<{ n: number }>())?.n;
  if ((now.getUTCHours() === 0 && now.getUTCMinutes() === 0) || empty) {
    try {
      const from = new Date(now.getTime() - HEATMAP_DAYS * 864e5).toISOString();
      const days = mapCalendar(await gql<CalendarResp>(env, CAL_QUERY, { login: env.GITHUB_OWNER, from, to: ts }));
      if (days.length) await db.batch(days.map((d) => db.prepare("INSERT INTO commits_daily (date,count) VALUES (?,?) ON CONFLICT(date) DO UPDATE SET count=excluded.count").bind(d.date, d.count)));
    } catch (e) { console.warn("heatmap sync failed", (e as Error)?.name); }
  }
}
