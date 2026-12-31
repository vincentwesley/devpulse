import type { Env } from "./env";
import { BLOBS_MAX, BLOBS_TIMEOUT_MS, COMMITS_KEPT, COMMITS_PER_REPO, GQL_RETRY_DELAY_MS, GQL_TIMEOUT_MS, HEATMAP_DAYS, MAX_REPO_PAGES, MAX_REPOS, NOTES_MAX_BYTES, README_MAX_BYTES, REPO_PAGE } from "./config";
import { dpPart, extraFromParts, extraFromRow, extraFromText, HIDE_STAGES, ntPart, rmPart, type FileParts, hubGaps, mapCalendar, mapMonth, mapRepos, MAX_DEPS_FILE, fileProblems, noteCandidates, siteUrl, type CalendarResp, type Extra, type GqlRepo, type ReposResp, type StoredExtra } from "./lib/github-parse";
import { errCode, errDetail, JobError, noteExpiry } from "./lib/jobs";
import { discard } from "./lib/http";

export const API = "https://api.github.com";
export const ghHeaders = (env: Env) => ({ Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "devpulse" });

export async function gql<T>(env: Env, query: string, variables: object, timeoutMs = GQL_TIMEOUT_MS): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`${API}/graphql`, { method: "POST", headers: ghHeaders(env), body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) { // name the failure in the log: our timeout vs. a network error
    throw new JobError("http", (e as Error)?.name === "TimeoutError" || (e as Error)?.name === "AbortError" ? `graphql timeout ${timeoutMs / 1000}s` : "graphql network error");
  }
  if (!r.ok) throw (discard(r), new JobError(r.status === 401 ? "auth" : r.status === 403 || r.status === 429 ? "rate" : "http", `graphql ${r.status}`));
  noteExpiry(r);
  let j: (T & { errors?: { type?: string }[] }) | null = null;
  try { j = await r.json(); } catch (e) { // a cut or empty answer is GitHub's trouble, named as such in the job log
    throw new JobError("http", (e as Error)?.name === "TimeoutError" || (e as Error)?.name === "AbortError" ? `graphql timeout ${timeoutMs / 1000}s` : "graphql unreadable answer");
  }
  if (!j || typeof j !== "object") throw new JobError("parse", "graphql: no data");
  if (Array.isArray(j.errors) && j.errors.length) throw new JobError(j.errors.some((e) => e?.type === "RATE_LIMITED") ? "rate" : "parse", "graphql errors"); // partial data must never drive deletes
  return j;
}

export const TOPICS = "repositoryTopics(first:20){nodes{topic{name}}}";
// Public repos: everything a project row shows. Private repos come from PRIV_QUERY below with only what the private totals need,
// so their commit messages never reach the Worker and the biggest answer of a sync is about a quarter smaller (cron CPU).
const REPOS_QUERY = `query($after:String,$n:Int!){viewer{repositories(first:$n,after:$after,privacy:PUBLIC,ownerAffiliations:OWNER,isFork:false,orderBy:{field:PUSHED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{
id nameWithOwner name isPrivate isArchived updatedAt description homepageUrl ${TOPICS} stargazerCount forkCount createdAt pushedAt
primaryLanguage{name} languages(first:10,orderBy:{field:SIZE,direction:DESC}){edges{size node{name color}}}
latestRelease{tagName publishedAt} licenseInfo{spdxId name}
object(expression:"HEAD:.devpulse.json"){...on Blob{byteSize oid}} readme:object(expression:"HEAD:README.md"){...on Blob{byteSize oid}}
notes:object(expression:"HEAD:docs/next-session.md"){...on Blob{byteSize oid}}
defaultBranchRef{target{...on Commit{statusCheckRollup{state} history(first:10){totalCount nodes{oid messageHeadline committedDate author{name user{login}}}}}}}
}}}}`;
// Private repos: counts and language bytes only (plus the fields the change-check fingerprint hashes). One page of 100: a longer
// list keeps the previous private totals, as a cut list always has.
const PRIV_REPOS = 100;
const PRIV_QUERY = `query{viewer{repositories(first:${PRIV_REPOS},privacy:PRIVATE,ownerAffiliations:OWNER,isFork:false,orderBy:{field:PUSHED_AT,direction:DESC}){pageInfo{hasNextPage} nodes{
id nameWithOwner name isPrivate isArchived updatedAt pushedAt ${TOPICS} languages(first:10,orderBy:{field:SIZE,direction:DESC}){edges{size node{name color}}}
defaultBranchRef{target{...on Commit{statusCheckRollup{state} history{totalCount}}}}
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

/** The text of each asked file, per repo (null when GitHub has none). Throws on any failure: the caller keeps stored data. */
export async function fetchFiles(env: Env, ask: BlobWant[]): Promise<Map<string, Partial<Record<FileKey, string | null>>>> {
  const out = new Map<string, Partial<Record<FileKey, string | null>>>();
  const wants = ask.filter((w) => w.files.length);
  if (!wants.length) return out;
  const { query, variables } = blobsQuery(wants);
  const data = (await gql<BlobsResp>(env, query, variables, BLOBS_TIMEOUT_MS)).data;
  if (!data) throw new JobError("parse", "graphql files: no data");
  wants.forEach(({ full, files }, i) => {
    const r = data[`r${i}`];
    out.set(full, Object.fromEntries(files.map((k) => [k, k === "np" ? altNotes(r?.np) : r?.[k]?.text ?? null])));
  });
  return out;
}

// ---- A repo's files are read again only when their git ids changed ----
// The cron has 10 ms of CPU on the free plan, and reading and parsing every README and notes file was most of a full sync's.
// Each file's result is kept with the git id it came from (meta 'files'); a file with the same id is not read again.
// Bump FILES_PARSE when dpPart, rmPart or ntPart change, so every file is read again on the first sync after the deploy;
// the daily 00:00 UTC sync reads every file anyway, so a missed bump costs at most a day.
export const FILES_PARSE = 3; // 2: parts also say what is wrong with a file (/api/health `files`); 3: README text keeps "n < 20" and whole bullets
type PartKey = keyof FileParts;
type CachedRepo = { v: number } & { [K in PartKey]?: { id: string; p: FileParts[K] } };
export type FilesCache = Record<string, CachedRepo>;
const PARTS: readonly PartKey[] = ["dp", "rm", "nt"];
const PARSE: { [K in PartKey]: (t: string | null | undefined) => FileParts[K] } = { dp: dpPart, rm: rmPart, nt: ntPart };

/** meta 'dp_since': public repo -> [git id of its .devpulse.json or null when it has none, YYYY-MM-DD first seen]. */
export type DpSince = Record<string, [string | null, string]>;
export function readDpSince(value: string | null | undefined): DpSince {
  try {
    const j = JSON.parse(value ?? "{}") as unknown;
    if (!j || typeof j !== "object" || Array.isArray(j)) return {};
    return Object.fromEntries(Object.entries(j).filter(([, v]) => Array.isArray(v) && v.length === 2 && (v[0] === null || typeof v[0] === "string") && typeof v[1] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v[1]))) as DpSince;
  } catch { return {}; }
}
/** Keeps a repo's day while its file's id stays the same; a new id (or a new repo) starts today. Repos no longer listed drop out. */
export const nextDpSince = (prev: DpSince, now: readonly (readonly [string, string | null])[], today: string): DpSince =>
  Object.fromEntries(now.map(([full, id]) => [full, prev[full] && prev[full][0] === id ? prev[full] : [id, today]]));

/** The stored cache, or {} when missing or unreadable (then every file is read). Entries from another parse version are dropped. */
export function readFilesCache(value: string | null | undefined): FilesCache {
  try {
    const j = JSON.parse(value ?? "{}");
    if (!j || typeof j !== "object" || Array.isArray(j)) return {};
    const ok: { [K in PartKey]: (p: any) => boolean } = {
      dp: (p) => !!p && Array.isArray(p.deps) && !!p.showcase && typeof p.showcase === "object" && Array.isArray(p.showcase.links),
      rm: (p) => !!p && typeof p === "object" && "readme" in p && "image" in p,
      nt: (p) => !!p && typeof p === "object" && "stage" in p && "updated" in p,
    };
    const out: FilesCache = {};
    for (const [full, e] of Object.entries(j as Record<string, any>)) {
      if (!e || e.v !== FILES_PARSE) continue;
      const r: CachedRepo = { v: FILES_PARSE };
      for (const k of PARTS) if (e[k] && typeof e[k].id === "string" && ok[k](e[k].p)) (r as any)[k] = { id: e[k].id, p: e[k].p };
      out[full] = r;
    }
    return out;
  } catch { return {}; }
}

/** Which of a repo's files must be read now, and the parts already known (from the cache, or empty for a file the sync doesn't read). */
export function planFiles(n: GqlRepo, hit: CachedRepo | undefined): { read: FileKey[]; known: Partial<FileParts>; ids: Partial<Record<PartKey, string>> } {
  const wanted = wantedFiles(n), read: FileKey[] = [], known: Partial<FileParts> = {}, ids: Partial<Record<PartKey, string>> = {};
  const oid = { dp: n.object?.oid, rm: n.readme?.oid, nt: n.notes?.oid };
  for (const k of PARTS) {
    const file: FileKey | null = wanted.includes(k) ? k : k === "nt" && wanted.includes("np") ? "np" : null;
    if (!file) { (known as any)[k] = PARSE[k](null); continue; } // missing or over its size limit: never read
    const id = file === "np" ? null : oid[k]; // the repo list doesn't ask the second notes path's id: read it every time
    if (typeof id === "string" && id) { ids[k] = id; if (hit?.[k]?.id === id) { (known as any)[k] = hit[k]!.p; continue; } }
    read.push(file);
  }
  return { read, known, ids };
}

const RETRYABLE = new Set(["graphql 502", "graphql 503", "graphql 504"]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Change check: same ordering and fields the fingerprint needs, none of the heavy ones (languages, README, history).
const CHECK_REPOS = 100; // ponytail: fingerprint covers the 100 most recently pushed repos; the hourly full sync is the safety net for the rest
const CHECK_QUERY = `query{viewer{repositories(first:${CHECK_REPOS},ownerAffiliations:OWNER,isFork:false,orderBy:{field:PUSHED_AT,direction:DESC}){nodes{id nameWithOwner pushedAt updatedAt isPrivate isArchived defaultBranchRef{target{...on Commit{statusCheckRollup{state}}}}}}}}`;
// The calendar, and the last 30 days' commits per repo for "Top 30d": the stored commits are only the newest few of each repo, so
// counting those named the wrong project (28 of its commits, when another had 148).
const CAL_QUERY = "query($login:String!,$from:DateTime!,$to:DateTime!,$month:DateTime!){user(login:$login){contributionsCollection(from:$from,to:$to){contributionCalendar{weeks{contributionDays{date contributionCount}}}} month:contributionsCollection(from:$month,to:$to){commitContributionsByRepository(maxRepositories:100){repository{nameWithOwner isPrivate} contributions{totalCount}}}}}";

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

/** The oldest date a repo's listed commits cover ("" when they are its whole history). */
const listedSince = (r: { commits: { ts: string }[]; commit_count: number }): string =>
  r.commit_count <= r.commits.length ? "" : r.commits.map((c) => c.ts).reduce((a, b) => (b < a ? b : a));

const RENAMED: (readonly [string, string])[] = [...["projects", "languages", "code_freq", "commits_recent"].map((t) => [t, "repo"] as const),
  ...["uptime_summary", "daily_uptime", "incidents", "checks", "lighthouse"].map((t) => [t, "project"] as const)];

/** True when the newest stored heatmap day is older than yesterday (UTC). Unknown (no row read) counts as not behind. */
export const heatmapBehind = (last: string | null | undefined, now: Date): boolean =>
  !!last && last < new Date(now.getTime() - 864e5).toISOString().slice(0, 10);

export async function syncGithub(env: Env, now = new Date()): Promise<void> {
  if (!env.GITHUB_TOKEN) return console.warn("GITHUB_TOKEN missing, skipping GitHub sync");
  const db = env.DB;

  // (1) one GraphQL query per page of public repos (<= MAX_REPO_PAGES), then one for private repos. Any failure throws before a
  // single write, so a bad sync never deletes data.
  const pubNodes: GqlRepo[] = [];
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
    pubNodes.push(...conn.nodes.filter((n): n is GqlRepo => !!n && !n.isPrivate));
    more = conn.pageInfo.hasNextPage;
    if (!more) break;
    after = conn.pageInfo.endCursor;
  }
  const privConn = (await gql<ReposResp>(env, PRIV_QUERY, {})).data?.viewer?.repositories;
  if (!privConn) throw new JobError("parse", "graphql private repositories: no data");
  const privMore = privConn.pageInfo?.hasNextPage ?? true; // no answer about more pages: treat the list as cut, keep the old totals
  // One list, newest push first, like the change check's, so the stored fingerprint matches the next check's.
  const nodes = [...pubNodes, ...privConn.nodes.filter((n): n is GqlRepo => !!n && n.isPrivate)]
    .sort((a, b) => (b.pushedAt ?? "").localeCompare(a.pushedAt ?? ""));
  // Wipe guard input and each project's stored file data (the fallback), plus the files cache, in one batch.
  const [prevRes, cacheRes, sinceRes] = (await db.batch([
    db.prepare("SELECT repo, repo_id, deps, tagline, featured, cover_path, links_json, readme_excerpt, stage, stage_updated, url FROM projects"),
    db.prepare("SELECT value FROM meta WHERE key='files'"),
    db.prepare("SELECT value FROM meta WHERE key='dp_since'"),
  ])) as [D1Result<{ repo: string; repo_id: string | null } & StoredExtra>, D1Result<{ value: string }>, D1Result<{ value: string }>];
  const prev = prevRes.results;

  // (2) each public repo's files (.devpulse.json, README, progress notes), in their own call. A failure here never fails the sync:
  // those projects keep what they showed last time, and repos remembered as Scrapped stay hidden.
  // Only files whose git id changed are read (see FILES_PARSE); the daily 00:00 UTC sync reads them all.
  const byName = new Map(nodes.map((n) => [n.nameWithOwner, n]));
  const candidates = noteCandidates(nodes, Infinity);
  const daily = now.getUTCHours() === 0 && now.getUTCMinutes() === 0;
  const cache = daily ? {} : readFilesCache(cacheRes.results[0]?.value);
  const plans = new Map(candidates.slice(0, BLOBS_MAX).map((full) => [full, planFiles(byName.get(full)!, cache[full])]));
  let texts: Map<string, Partial<Record<FileKey, string | null>>> | null = null;
  try { texts = await fetchFiles(env, [...plans].map(([full, p]) => ({ full, files: p.read }))); } catch (e) { console.warn(`repo files sync failed: ${errCode(e)} (${errDetail(e)}), keeping stored project data`); }
  const fresh = new Map<string, Extra>();
  const nextCache: FilesCache = {};
  for (const [full, p] of plans) {
    const t = p.read.length ? texts?.get(full) : {};
    if (!t) { if (cache[full]) nextCache[full] = cache[full]; continue; } // read failed: keep what it showed, ask again next time
    const parts = { ...p.known } as FileParts;
    for (const f of p.read) { const k: PartKey = f === "np" ? "nt" : f; (parts as any)[k] = PARSE[k](t[f]); }
    fresh.set(full, extraFromParts(parts));
    const entry: CachedRepo = { v: FILES_PARSE };
    for (const k of PARTS) { const id = p.ids[k]; if (id) (entry as any)[k] = { id, p: parts[k] }; }
    nextCache[full] = entry;
  }
  // Stored data only for projects whose files weren't read or reused this sync (the fallback; each costs a little CPU).
  const extras = new Map<string, Extra>(prev.flatMap((p) => (fresh.has(p.repo) ? [] : [[p.repo, extraFromRow(p)] as const])));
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
  if (more) console.warn(`public repo list truncated at ${pubNodes.length} repos`);
  if (privMore) console.warn(`private repo list truncated at ${PRIV_REPOS} repos, keeping previous private aggregates`);
  const ts = now.toISOString();
  // The day the sync first saw each public repo's current .devpulse.json (or that it has none), for /api/health `maybeStale`.
  const dpSince = nextDpSince(readDpSince(sinceRes.results[0]?.value), repos.map((r) => [r.full_name, byName.get(r.full_name)?.object?.oid ?? null] as const), ts.slice(0, 10));

  // Wipe guard: an empty or less-than-half answer while rows exist is a bad response, never a mass delete. It counts the public
  // repos GitHub answered with, before the hub's own hiding (Scrapped notes, archived, devpulse-ignore, HIDDEN_REPOS): those
  // are deliberate, and counting only the shown ones made every sync fail for good once most projects were hidden at once.
  const answered = nodes.filter((n) => !n.isPrivate).length;
  if (prev.length && answered * 2 < prev.length) throw new JobError("parse", `sync returned ${answered} of ${prev.length} repos, refusing to delete`);
  // Rename: same permanent id under a new name. Re-key every table in this batch (OR IGNORE: a PK clash leaves the old row for orphan cleanup).
  const idToRepo = new Map(prev.flatMap((p) => (p.repo_id ? [[p.repo_id, p.repo] as const] : [])));
  const renames = repos.flatMap((r) => { const old = r.repo_id ? idToRepo.get(r.repo_id) : undefined; return old && old !== r.full_name ? [{ old, to: r.full_name, name: r.name }] : []; });
  const bare = (full: string) => full.split("/").pop()!;
  // A repo can take a name another one gave up, just now (app -> app-old, app-v2 -> app) or days ago when it left the hub. Moved straight
  // there, their histories would mix. So whatever holds a name steps aside first; what a departed repo leaves there is pruned as an orphan.
  const olds = new Set(renames.map((x) => x.old)), aside = (full: string) => `moving:${full}`;
  const moves = [...olds, ...renames.map((x) => x.to).filter((n) => !olds.has(n))].map((n) => [n, aside(n)]).concat(renames.map((x) => [aside(x.old), x.to]));
  // A different repo under the same name (the first was deleted or renamed out of sight and made private): its commits aren't this one's.
  const moved = new Set(renames.map((x) => x.to));
  const replaced = repos.filter((r) => r.repo_id && !moved.has(r.full_name) && prev.some((p) => p.repo === r.full_name && p.repo_id && p.repo_id !== r.repo_id)).map((r) => r.full_name);

  // A project row is written only when something in it changed (updated_at = when it last changed); projects that left the
  // list go by name (one bound JSON param, however many repos).
  // Private repos: aggregates only (language bytes, repo + commit counts); nothing identifying is ever bound.
  // The commits the trim at the end of this batch keeps (each repo's newest COMMITS_PER_REPO, and the newest COMMITS_KEPT of all).
  const newest = repos.flatMap((r) => r.commits).sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, COMMITS_KEPT);
  const keep = new Set([...newest, ...repos.flatMap((r) => [...r.commits].sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, COMMITS_PER_REPO))].map((c) => c.sha));
  const kept = (r: (typeof repos)[number]) => r.commits.filter((c) => keep.has(c.sha));
  await db.batch([
    ...moves.flatMap(([from, to]) => [
      ...RENAMED.map(([t, col]) => db.prepare(`UPDATE OR IGNORE ${t} SET ${col}=? WHERE ${col}=?`).bind(to, from)),
      db.prepare("UPDATE repo_alias SET repo=? WHERE repo=?").bind(to, from), // chains: a -> b -> c
    ]),
    // Case-only renames need no alias: lookups are case-insensitive.
    ...renames.flatMap((x) => (bare(x.old).toLowerCase() === x.name.toLowerCase() ? [] : [db.prepare("INSERT INTO repo_alias (old_name,repo) VALUES (?,?) ON CONFLICT(old_name) DO UPDATE SET repo=excluded.repo").bind(bare(x.old), x.to)])),
    ...renames.map((x) => db.prepare("DELETE FROM repo_alias WHERE old_name=?").bind(x.name)), // renamed back, or another repo's old name
    ...(replaced.length ? [db.prepare("DELETE FROM commits_recent WHERE repo IN (SELECT value FROM json_each(?))").bind(JSON.stringify(replaced))] : []),
    ...repos.flatMap((r) => [
      db.prepare(
        "INSERT INTO projects (repo,name,url,topics,deps,description,language,stars,forks,created_at,pushed_at,release_tag,release_at,license,commit_count,ci_state,tagline,featured,cover_path,readme_excerpt,links_json,updated_at,repo_id,stage,stage_updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) " +
        "ON CONFLICT(repo) DO UPDATE SET name=excluded.name,url=excluded.url,topics=excluded.topics,deps=excluded.deps,description=excluded.description,language=excluded.language,stars=excluded.stars,forks=excluded.forks,created_at=excluded.created_at,pushed_at=excluded.pushed_at,release_tag=excluded.release_tag,release_at=excluded.release_at,license=excluded.license,commit_count=excluded.commit_count,ci_state=excluded.ci_state,tagline=excluded.tagline,featured=excluded.featured,cover_path=excluded.cover_path,readme_excerpt=excluded.readme_excerpt,links_json=excluded.links_json,updated_at=excluded.updated_at,repo_id=excluded.repo_id,stage=excluded.stage,stage_updated=excluded.stage_updated " +
        // only a row that changed is written: D1's free plan allows 100,000 rows written a day (docs/HOW-IT-UPDATES.md, "Free plan")
        "WHERE projects.name IS NOT excluded.name OR projects.url IS NOT excluded.url OR projects.topics IS NOT excluded.topics OR projects.deps IS NOT excluded.deps OR projects.description IS NOT excluded.description OR projects.language IS NOT excluded.language OR projects.stars IS NOT excluded.stars OR projects.forks IS NOT excluded.forks OR projects.created_at IS NOT excluded.created_at OR projects.pushed_at IS NOT excluded.pushed_at OR projects.release_tag IS NOT excluded.release_tag OR projects.release_at IS NOT excluded.release_at OR projects.license IS NOT excluded.license OR projects.commit_count IS NOT excluded.commit_count OR projects.ci_state IS NOT excluded.ci_state OR projects.tagline IS NOT excluded.tagline OR projects.featured IS NOT excluded.featured OR projects.cover_path IS NOT excluded.cover_path OR projects.readme_excerpt IS NOT excluded.readme_excerpt OR projects.links_json IS NOT excluded.links_json OR projects.repo_id IS NOT excluded.repo_id OR projects.stage IS NOT excluded.stage OR projects.stage_updated IS NOT excluded.stage_updated",
      ).bind(r.full_name, r.name, siteUrl(r), JSON.stringify(r.topics), JSON.stringify(r.deps), r.description, r.language, r.stars, r.forks, r.created_at, r.pushed_at ?? null, r.release_tag, r.release_at, r.license, r.commit_count, r.ci_state, r.showcase.tagline, r.showcase.featured ? 1 : 0, r.showcase.image, r.readme, JSON.stringify(r.showcase.links), ts, r.repo_id, r.stage ?? null, r.stage_updated),
      // Languages: changed byte counts and colours only, then the ones the repo no longer has (was: delete all, insert all).
      ...(r.langs.length ? [db.prepare(`INSERT INTO languages (repo,lang,bytes,color) VALUES ${rows(r.langs.length, 4)} ON CONFLICT(repo,lang) DO UPDATE SET bytes=excluded.bytes,color=excluded.color WHERE languages.bytes IS NOT excluded.bytes OR languages.color IS NOT excluded.color`).bind(...r.langs.flatMap((l) => [r.full_name, l.lang, l.bytes, l.color]))] : []),
      db.prepare("DELETE FROM languages WHERE repo=? AND lang NOT IN (SELECT value FROM json_each(?))").bind(r.full_name, JSON.stringify(r.langs.map((l) => l.lang))),
      // Only the commits the trim below keeps: inserting all ten and trimming half again wrote every one of them every sync.
      ...(kept(r).length ? [db.prepare(`INSERT INTO commits_recent (repo,sha,message,author,ts,url) VALUES ${rows(kept(r).length, 6)} ON CONFLICT(sha) DO UPDATE SET repo=excluded.repo WHERE repo NOT IN (SELECT repo FROM projects)`).bind(...kept(r).flatMap((c) => [c.repo, c.sha, c.message, c.author, c.ts, c.url]))] : []),
    ]),
    // A commit taken off its branch (history rewritten, a force push) goes from the feed too: anything as new as the commits
    // GitHub just listed for that repo, but not among them, is no longer there. Older ones are past the list, so they stay.
    db.prepare("DELETE FROM commits_recent WHERE EXISTS (SELECT 1 FROM json_each(?1) j WHERE json_extract(j.value,'$.r') = commits_recent.repo AND commits_recent.ts >= json_extract(j.value,'$.t')) AND sha NOT IN (SELECT value FROM json_each(?2))")
      .bind(JSON.stringify(repos.flatMap((r) => (r.commits.length ? [{ r: r.full_name, t: listedSince(r) }] : []))), JSON.stringify(repos.flatMap((r) => r.commits.map((c) => c.sha)))),
    db.prepare("DELETE FROM projects WHERE repo NOT IN (SELECT value FROM json_each(?))").bind(JSON.stringify(repos.map((r) => r.full_name))),
    ...["commits_recent", "languages", "code_freq"].map((t) => db.prepare(`DELETE FROM ${t} WHERE repo NOT IN (SELECT repo FROM projects)`)),
    db.prepare("DELETE FROM commits_recent WHERE sha NOT IN (SELECT sha FROM commits_recent ORDER BY ts DESC LIMIT ?) AND sha NOT IN (SELECT sha FROM (SELECT sha, ROW_NUMBER() OVER (PARTITION BY repo ORDER BY ts DESC) AS rn FROM commits_recent) WHERE rn <= ?)").bind(COMMITS_KEPT, COMMITS_PER_REPO),
    db.prepare("INSERT INTO meta (key,value) VALUES ('fp',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE meta.value IS NOT excluded.value").bind(texts ? await fingerprint(nodes) : ""), // files call failed: the next 15-min check must sync again, not wait for the hour
    // Counts only (no names): /api/health tells the owner when public repos were left off (cap reached or repo list cut at MAX_REPO_PAGES).
    db.prepare("INSERT INTO meta (key,value) VALUES ('repo_cap',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE meta.value IS NOT excluded.value").bind(JSON.stringify({ shown: repos.length, eligible, truncated: more })),
    // Public projects whose hub entry is thin: /api/health lists them so a session can fill the gap at its source (public names only).
    db.prepare("INSERT INTO meta (key,value) VALUES ('gaps',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE meta.value IS NOT excluded.value").bind(JSON.stringify({ ...hubGaps(repos, undefined, { now: now.getTime(), dpSince: Object.fromEntries(Object.entries(dpSince).map(([k, v]) => [k, v[1]])) }), files: fileProblems(repos, byName, extras, README_MAX_BYTES, NOTES_MAX_BYTES) })),
    db.prepare("INSERT INTO meta (key,value) VALUES ('dp_since',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE meta.value IS NOT excluded.value").bind(JSON.stringify(dpSince)),
    // Public repos whose notes say Scrapped: they have no projects row, so this is how they stay hidden when a notes call fails.
    db.prepare("INSERT INTO meta (key,value) VALUES ('scrapped',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE meta.value IS NOT excluded.value").bind(JSON.stringify(scrapped)),
    // Each public repo's file results with the git ids they came from (public repos only; the same data its projects row shows).
    db.prepare("INSERT INTO meta (key,value) VALUES ('files',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE meta.value IS NOT excluded.value").bind(JSON.stringify(nextCache)),
    // Truncated list = incomplete private totals: keep the previous ones.
    ...(privMore ? [] : [
      db.prepare("DELETE FROM totals_private WHERE lang NOT IN (SELECT value FROM json_each(?))").bind(JSON.stringify(priv.langs.map((l) => l.lang))),
      ...priv.langs.map((l) => db.prepare("INSERT INTO totals_private (lang,bytes,color) VALUES (?,?,?) ON CONFLICT(lang) DO UPDATE SET bytes=excluded.bytes,color=excluded.color WHERE totals_private.bytes IS NOT excluded.bytes OR totals_private.color IS NOT excluded.color").bind(l.lang, l.bytes, l.color)),
      // loc is owned by the daily code_frequency slot; this only refreshes counts.
      db.prepare("INSERT INTO private_agg (id,repos,commit_count) VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET repos=excluded.repos,commit_count=excluded.commit_count WHERE private_agg.repos IS NOT excluded.repos OR private_agg.commit_count IS NOT excluded.commit_count").bind(priv.repos, priv.commits),
    ]),
  ]);

  // (3) heatmap and the month's commits per repo: daily at 00 UTC, when either was never stored, or on the hour when the newest stored
  // day is older than yesterday (UTC): a 00 UTC run that failed (a GitHub error, a slot over its budget) then catches up within the
  // hour instead of leaving the map and the streak a day behind until the next midnight. Every full sync already counts one heatmap call.
  const have = await db.prepare("SELECT (SELECT COUNT(*) FROM commits_daily) > 0 AND (SELECT COUNT(*) FROM meta WHERE key='month') > 0 AS n, (SELECT MAX(date) FROM commits_daily) AS last").first<{ n: number; last?: string | null }>();
  if ((now.getUTCHours() === 0 && now.getUTCMinutes() === 0) || !have?.n || (now.getUTCMinutes() === 0 && heatmapBehind(have.last, now))) {
    try {
      const from = new Date(now.getTime() - HEATMAP_DAYS * 864e5).toISOString();
      const cal = await gql<CalendarResp>(env, CAL_QUERY, { login: env.GITHUB_OWNER, from, to: ts, month: new Date(now.getTime() - 30 * 864e5).toISOString() });
      const month = db.prepare("INSERT INTO meta (key,value) VALUES ('month',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(mapMonth(cal)));
      await db.batch([month, ...mapCalendar(cal).map((d) => db.prepare("INSERT INTO commits_daily (date,count) VALUES (?,?) ON CONFLICT(date) DO UPDATE SET count=excluded.count").bind(d.date, d.count))]);
    } catch (e) { console.warn("heatmap sync failed", (e as Error)?.name); }
  }
}
