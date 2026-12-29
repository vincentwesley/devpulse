// Pure GitHub response parsers (no I/O).
import { HIDDEN_REPOS, HIDDEN_TAGS, IDLE_DAYS, MAYBE_STALE_DAYS, MAYBE_STALE_PUSHES, QUIET_STAGES, STALE_STAGE_DAYS } from "../config";
export interface Repo { full_name: string; name: string; homepage: string | null; topics?: string[]; private?: boolean; fork?: boolean; archived?: boolean; pushed_at?: string; default_branch?: string; stage?: Stage | null }

const IGNORE = "devpulse-ignore";
export const MAX_DEPS_FILE = 8 * 1024;

export const isHttps = (u: string | null | undefined): boolean => {
  if (!u) return false; // most repos have no homepage: skip the URL parser's throw (the cron has 10 ms of CPU)
  try { return new URL(u).protocol === "https:"; } catch { return false; }
};

/** Valid https homepage or null (= no site to monitor). */
export const siteUrl = (r: Repo): string | null => (isHttps(r.homepage?.trim()) ? r.homepage!.trim() : null);

/** 8-hex FNV-1a: a short tag for cache busting and for HIDDEN_TAGS. It keeps a name out of plain sight; it is not security. */
export const nameTag = (s: string): string => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return (h >>> 0).toString(16).padStart(8, "0"); };

/** True for a project on the HIDDEN_REPOS or HIDDEN_TAGS list ("owner/name" or "name", any case), or for the
 *  owner's GitHub profile README repo ("owner/owner"), which is a profile page, not a project. */
export const isHidden = (name: string | undefined, hidden: readonly string[] = HIDDEN_REPOS, tags: readonly string[] = HIDDEN_TAGS): boolean => {
  const parts = (name ?? "").toLowerCase().split("/");
  const n = parts.pop()!;
  return n !== "" && (hidden.includes(n) || tags.includes(nameTag(n)) || (parts.length === 1 && parts[0] === n));
};

/** Non-fork, non-archived, not `devpulse-ignore`, not hidden (scrapped by name, the profile README repo, or scrapped in a public repo's progress notes). */
export const isEligible = (r: Pick<Repo, "fork" | "archived" | "topics" | "stage"> & { name?: string; full_name?: string }): boolean =>
  !r.fork && !r.archived && !r.topics?.includes(IGNORE) && !isHidden(r.full_name ?? r.name) && !(r.stage && HIDE_STAGES.has(r.stage));

// ---- Project stage, from the `## Status` block every repo keeps in docs/next-session.md ----
// Both of Vin's Claude accounts update that block at the end of every session (repo CLAUDE.md "Progress notes" rule),
// and the project tracker is synced from it, so the hub reads the same words without a second copy to keep current.
export const STAGES = ["Next", "Planning", "Building", "In review", "Shipped", "Paused", "Scrapped"] as const;
export type Stage = (typeof STAGES)[number];
/** Stages that take a project off the hub (its repo and data are left alone). */
export const HIDE_STAGES: ReadonlySet<Stage> = new Set<Stage>(["Scrapped"]);
// Leading words of the `Status:` line -> stage. The six canonical words plus the obvious synonyms a session might write.
const STAGE_WORDS: [RegExp, Stage][] = [
  [/^next\b/i, "Next"], [/^(planning|planned|idea)\b/i, "Planning"], [/^(building|in\s+progress|wip|active)\b/i, "Building"],
  [/^(in\s+review|review)\b/i, "In review"], [/^(shipped|done|complete[d]?|finished|live|maintenance)\b/i, "Shipped"],
  [/^(paused|parked|on\s+hold)\b/i, "Paused"], [/^(scrapped|archived|cancell?ed|dropped|abandoned)\b/i, "Scrapped"],
];
const NOTES_SCAN = 6 * 1024; // the block sits at the top; never scan a whole long file
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})\b/;
// "18 Dec 2026" / "18 December 2026": one session wrote the date this way (tiny-gpt-lab, 18 Dec 2026).
const DMY_RE = /^(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(\d{4})\b/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
// A Status line that opens with no stage word but says the work waits on a merge or review is "In review"
// ("MVP built, waiting on Vin to merge the draft PR", tiny-gpt-lab, 18 Dec 2026).
const REVIEW_RE = /\b(?:waiting|wait)\s+(?:on|for)\s+\S+\s+to\s+(?:merge|review)\b|\bawaiting\s+(?:a\s+)?(?:review|merge)\b/i;

/** "YYYY-MM-DD" or "D Mon YYYY" at the start of an `Updated:` value -> ISO date, real calendar dates only (no 2026-02-30). */
function parseUpdated(val: string): string | null {
  const d = DATE_RE.exec(val), dmy = d ? null : DMY_RE.exec(val);
  const iso = d ? `${d[1]}-${d[2]}-${d[3]}`
    : dmy ? `${dmy[3]}-${String(MONTHS.indexOf(dmy[2].toLowerCase()) + 1).padStart(2, "0")}-${dmy[1].padStart(2, "0")}` : "";
  const t = Date.parse(`${iso}T00:00:00Z`);
  return iso && !Number.isNaN(t) && new Date(t).toISOString().startsWith(iso) ? iso : null;
}

const stageOf = (val: string): Stage | null => STAGE_WORDS.find(([re]) => re.test(val))?.[1] ?? (REVIEW_RE.test(val) ? "In review" : null);

/** `## Status` block -> { stage, updated }. Only a known stage word and a real date are kept; every other line
 *  (what changed, next step, what waits on Vin) is ignored and never stored. Missing or unknown -> nulls (no placeholder).
 *  A merge can leave two Status blocks in one file (both sides kept, as on mosspdf's IFC branch, 17 Dec 2026): the block
 *  with a stage and the latest Updated date wins, the first one on a tie. */
export function parseStage(md: string | null | undefined): { stage: Stage | null; updated: string | null } {
  if (!md) return { stage: null, updated: null };
  const blocks: { stage: Stage | null; updated: string | null }[] = [];
  let cur: { stage: Stage | null; updated: string | null } | null = null;
  for (const raw of md.slice(0, NOTES_SCAN).split(/\r?\n/)) {
    const line = raw.trim();
    if (/^#{1,6}\s/.test(line)) { cur = /^#{1,6}\s+status\s*:?\s*$/i.test(line) ? { stage: null, updated: null } : null; if (cur) blocks.push(cur); continue; }
    if (!cur) continue;
    const m = /^(?:[-*+]\s+)?(?:\*\*|__)?(status|updated)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.*)$/i.exec(line);
    if (!m) continue;
    const [key, val] = [m[1].toLowerCase(), m[2].replace(/[*_`]/g, "").trim()];
    if (key === "status" && !cur.stage) cur.stage = stageOf(val);
    else if (key === "updated" && !cur.updated) cur.updated = parseUpdated(val);
  }
  let best = blocks[0] ?? { stage: null, updated: null };
  for (const b of blocks.slice(1)) {
    if (!b.stage) continue;
    if (!best.stage || (b.updated ?? "") > (best.updated ?? "")) best = b;
  }
  return { stage: best.stage, updated: best.updated };
}

/** Public, eligible; newest push first, capped at `max`. */
export const selectProjects = <R extends Repo>(repos: R[], max = Infinity): R[] =>
  repos
    .filter((r) => !r.private && isEligible(r))
    .sort((a, b) => (b.pushed_at ?? "").localeCompare(a.pushed_at ?? ""))
    .slice(0, max);

/** `.devpulse.json` text (or the stored JSON array) -> valid dependency URLs (https only, max 10). Invalid -> []. */
export function parseDeps(text: string): string[] {
  try {
    const j = JSON.parse(text) as { deps?: unknown } | null;
    const d = Array.isArray(j) ? j : j?.deps;
    return Array.isArray(d) && d.length <= 10 && d.every((u) => typeof u === "string" && isHttps(u)) ? (d as string[]) : [];
  } catch { return []; }
}

export interface Showcase { featured: boolean; tagline: string | null; image: string | null; links: { label: string; url: string }[]; site: string | null }
const IMAGE = /^[A-Za-z0-9._/-]{1,200}\.(png|jpe?g|webp|gif)$/;
// eslint-disable-next-line no-control-regex
const CTRL = /[\x00-\x1F\x7F]/;
// Characters that reorder or hide the text around them: a tagline or link label with one could show other words than it holds.
export const BIDI = /[\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/;
const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() && v.trim().length <= max && !CTRL.test(v.trim()) && !BIDI.test(v) ? v.trim() : null);
/** GitHub's own text (a description, a commit headline): control, direction and invisible characters taken out. */
export const plainText = (s: string): string => s.replace(new RegExp(`${CTRL.source}|${BIDI.source}`, "g"), "");

/** A repo-relative picture path the /img route may serve (png, jpeg, webp or gif; no "..", "." or leading "/"), else null. */
export function imagePath(v: unknown): string | null {
  const img = typeof v === "string" ? v : "";
  return IMAGE.test(img) && !img.startsWith("/") && !img.split("/").some((p) => p === ".." || p === ".") ? img : null;
}

/** Why the hub shows less from a repo's `.devpulse.json` than it says, in fixed words (never the file's own text), or null when all
 *  of it is used. A missing file is fine: it is optional. */
export function devpulseProblem(text: string | null | undefined): string | null {
  if (text == null) return null;
  let j: unknown;
  try { j = JSON.parse(text); } catch { return "not valid JSON, nothing in it is used"; }
  const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  if (!isObj(j)) return "not a JSON object, nothing in it is used";
  const bad: string[] = [];
  if (j.deps !== undefined && Array.isArray(j.deps) ? j.deps.length && !parseDeps(text).length : j.deps !== undefined) bad.push("deps");
  if (j.showcase !== undefined) {
    const s = j.showcase, used = parseShowcase(text);
    if (!isObj(s)) bad.push("showcase");
    else {
      for (const k of ["tagline", "image", "site"] as const) if (s[k] !== undefined && s[k] !== null && !used[k]) bad.push(`showcase.${k}`);
      if (s.featured !== undefined && typeof s.featured !== "boolean") bad.push("showcase.featured");
      if (s.links !== undefined && (!Array.isArray(s.links) || s.links.length !== used.links.length)) bad.push("showcase.links");
    }
  }
  return bad.length ? `not used because it isn't valid: ${bad.join(", ")}` : null;
}

const README_IMAGES = 32 * 1024, LINE_MAX = 2000;
/** The first picture a README shows from its own repo, as a cover when .devpulse.json names none. Markdown `![..](path)`
 *  and HTML `<img src="path">`, outside code fences and comments; links to other sites (badges, user-attachments) are skipped,
 *  "./" is dropped, and a still picture wins over a GIF (demo GIFs are often past the /img route's 2 MB cap). */
export function readmeImage(md: string | null | undefined): string | null {
  if (!md) return null;
  // One pass over the lines (this runs inside the cron's 10 ms CPU budget): drop fenced code and HTML comments.
  const keep: string[] = [];
  let fence: string | null = null, comment = false;
  for (let line of md.slice(0, README_IMAGES).split(/\r?\n/)) {
    const f = /^\s*(```|~~~)/.exec(line)?.[1];
    if (!comment && f) { fence = fence ? (fence === f ? null : fence) : f; continue; }
    if (fence) continue;
    let out = "";
    while (line) {
      if (comment) { const e = line.indexOf("-->"); if (e < 0) { line = ""; break; } comment = false; line = line.slice(e + 3); continue; }
      const b = line.indexOf("<!--");
      if (b < 0) { out += line; break; }
      out += line.slice(0, b); comment = true; line = line.slice(b + 4);
    }
    keep.push(out);
  }
  // indexOf scans, no regex over the whole text, so even a hostile README stays linear.
  const found: string[] = [];
  const add = (raw: string) => {
    const t = raw.trim().replace(/^<|>$/g, "").split(/\s/)[0] ?? "";
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(t)) return; // another site, or a data: URL
    const p = imagePath(t.replace(/^(\.\/)+/, "").split(/[?#]/)[0]);
    if (p) found.push(p);
  };
  for (const full of keep) {
    const line = full.slice(0, LINE_MAX);
    for (let i = line.indexOf("!["); i >= 0; ) {
      const close = line.indexOf("](", i + 2);
      if (close < 0) break;
      if (close - i > 302) { i = line.indexOf("![", close - 302); continue; } // alt text over 300 chars: not a picture
      const end = line.indexOf(")", close + 2);
      if (end < 0) break;
      if (end - close <= 400) add(line.slice(close + 2, end));
      i = line.indexOf("![", end + 1);
    }
    for (let i = line.indexOf("<img"); i >= 0; i = line.indexOf("<img", i + 4)) {
      const tag = line.slice(i, i + 500), gt = tag.indexOf(">");
      const src = /\ssrc *= *["']([^"']{1,300})["']/i.exec(gt < 0 ? tag : tag.slice(0, gt))?.[1];
      if (src) add(src);
    }
  }
  return found.find((p) => !/\.gif$/i.test(p)) ?? found[0] ?? null;
}

/** An https URL of at most 300 chars with no control characters and no credentials, trimmed; else null. */
export function httpsUrl(v: unknown): string | null {
  const url = typeof v === "string" ? v.trim() : "";
  if (!url || url.length > 300 || !isHttps(url) || CTRL.test(url)) return null;
  const u = new URL(url);
  return u.username || u.password ? null : url;
}

/** `.devpulse.json` `showcase` block. Strict: every invalid field is dropped, never coerced. */
export function parseShowcase(text: string): Showcase {
  const out: Showcase = { featured: false, tagline: null, image: null, links: [], site: null };
  try {
    const s = (JSON.parse(text) as { showcase?: Record<string, unknown> } | null)?.showcase;
    if (!s || typeof s !== "object" || Array.isArray(s)) return out;
    out.featured = s.featured === true;
    out.tagline = str(s.tagline, 140);
    out.image = imagePath(s.image);
    out.site = httpsUrl(s.site);
    if (Array.isArray(s.links) && s.links.length <= 5)
      out.links = s.links.flatMap((l: { label?: unknown; url?: unknown } | null) => {
        const label = str(l?.label, 30), url = httpsUrl(l?.url);
        return label && url ? [{ label, url }] : [];
      });
  } catch { /* invalid JSON -> defaults */ }
  return out;
}

const MAX_README = 8 * 1024, EXCERPT = 1200, BULLETS = 6, PARAS = 2;
const STRIP = /[\x00-\x08\x0B-\x1F\x7F\u202A-\u202E\u2066-\u2069]/g; // control and bidi characters, never in an excerpt
/** README markdown -> plain-text excerpt (<=1200 chars): first paragraphs + up to 6 bullets, no markup, badges, images, HTML or code. Null if nothing usable. */
// HTML character references a README writes ("&nbsp;", "&mu;", "&#8212;"): after the tags are gone, the hub shows text, so it
// shows the character. A name not listed here stays as written. Decoded text is only ever set as textContent (web/detail.ts).
const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ", shy: "",
  middot: "·", bull: "•", hellip: "…", mdash: "—", ndash: "–", minus: "−", times: "×", divide: "÷", plusmn: "±",
  deg: "°", micro: "µ", copy: "©", reg: "®", trade: "™", sect: "§", para: "¶", laquo: "«", raquo: "»",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", larr: "←", rarr: "→", uarr: "↑", darr: "↓", harr: "↔",
  le: "≤", ge: "≥", ne: "≠", asymp: "≈", infin: "∞", check: "✓", hearts: "♥", star: "☆",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", theta: "θ", lambda: "λ", mu: "μ", pi: "π", rho: "ρ",
  sigma: "σ", tau: "τ", phi: "φ", omega: "ω", Delta: "Δ", Sigma: "Σ", Omega: "Ω",
};
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,8});/gi, (m, e: string) => {
    if (e[0] !== "#") return ENTITIES[e] ?? m;
    const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : m;
  });
}

// Tags go, but only what is a tag: "n < 20" is text, and so is the <id> in `/api/d/<id>/frames`. A "<" in inline code waits
// behind a stand-in (a private-use character) until the tags are gone.
const HELD = "\uE000";
const untag = (md: string): string => md.replace(/<!--[\s\S]*?-->/g, "\n").replaceAll(HELD, "")
  .replace(/`[^`\n]+`/g, (c) => c.replaceAll("<", HELD)).replace(/<\/?[a-z][^<>]*>/gi, "").replaceAll(HELD, "<");

export function readmeExcerpt(md: string | null | undefined): string | null {
  if (!md) return null;
  const lines = decodeEntities(untag(md.slice(0, MAX_README))).split(/\r?\n/);
  const blocks: string[] = [];
  // `kept` is never more than the length of the excerpt the blocks so far make (each block counted after the same cleanup
  // and trim as the result, one character per gap between blocks). Once it passes EXCERPT, or no paragraph or bullet slot is
  // left, later lines can't change the excerpt, so the loop stops there: the cron has 10 ms of CPU for every repo's files.
  let para: string[] = [], bullet: string[] = [], paras = 0, bullets = 0, fence: string | null = null, kept = 0;
  const keep = (b: string) => { const n = b.replace(STRIP, "").trim().length; if (n) kept += (kept ? 1 : 0) + n; blocks.push(b); };
  // A paragraph with an unfilled template slot ("{{PROJECT}}", "Fill the {{ }} placeholders") is starter text, not the project's.
  const flush = () => { if (bullet.length) { if (bullets < BULLETS) { keep("- " + bullet.join(" ")); bullets++; } bullet = []; } if (para.length) { const t = para.join(" "); if (paras < PARAS && !/\{\{[^{}]*\}\}/.test(t)) { keep(t); paras++; } para = []; } };
  for (const raw of lines) {
    if ((paras >= PARAS && bullets >= BULLETS) || kept > EXCERPT) break;
    const f = /^\s*(```|~~~)/.exec(raw)?.[1];
    if (f) { fence = fence ? (fence === f ? null : fence) : f; flush(); continue; }
    if (fence) continue;
    let l = raw.trim();
    if (!l) { flush(); continue; }
    if (/^(#{1,6}\s|[=-]{3,}$|[*_]{3,}$|\||\[[^\]]+\]:\s)/.test(l)) { flush(); continue; }
    l = l.replace(/^>\s?/, "").replace(/!\[[^\]]*\]\([^)]*\)|!\[[^\]]*\]\[[^\]]*\]/g, "");
    l = l.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1");
    l = l.replace(/[`~]+|\*\*|__|(^|\s)[*_]+(?=\S)|(?<=\S)[*_]+(?=\s|$)/g, "$1").replace(/\s+/g, " ").trim();
    if (!l || /^[\s\p{P}\p{S}]*$/u.test(l)) continue; // emptied by stripping (badge/image-only line)
    const b = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(raw.trim().replace(/^>\s?/, ""));
    if (b) { flush(); bullet.push(l.replace(/^(?:[-*+]|\d+[.)])\s+/, "")); continue; }
    (bullet.length ? bullet : para).push(l); // a line right under a bullet goes on with it
  }
  flush();
  // Document order; bullets stay on adjacent lines, everything else is blank-line separated.
  const text = blocks.reduce((a, b, i) => a + (i ? (b.startsWith("- ") && blocks[i - 1].startsWith("- ") ? "\n" : "\n\n") : "") + b, "");
  const out = text.replace(STRIP, "").trim();
  return out ? (out.length > EXCERPT ? out.slice(0, EXCERPT - 1).trimEnd() + "…" : out) : null;
}

const LEAD_MIN = 20, LEAD_MAX = 200;
/** The first real paragraph of a stored README excerpt, for a project with no tagline and no GitHub description: one line, at most
 *  200 characters (cut at a word). Bullets and one-word lines don't count. Null when there is none. */
export function readmeLead(excerpt: string | null | undefined): string | null {
  // A row of links ("Website · Projects · Résumé · LinkedIn") is a menu, not a sentence about the project.
  const menu = (l: string) => { const parts = l.split(/\s*[·•|]\s*/).filter(Boolean); return parts.length >= 3 && parts.every((x) => x.split(" ").length <= 3); };
  const p = (excerpt ?? "").split(/\n+/).map((l) => l.trim()).find((l) => l.length >= LEAD_MIN && !l.startsWith("- ") && !menu(l));
  if (!p) return null;
  if (p.length <= LEAD_MAX) return p;
  const cut = p.slice(0, LEAD_MAX - 1), sp = cut.lastIndexOf(" ");
  return `${(sp > LEAD_MAX / 2 ? cut.slice(0, sp) : cut).replace(/[\s.,;:]+$/, "")}…`;
}

// ---- GraphQL `viewer.repositories` -> public project rows + private aggregates ----

export interface GqlRepo {
  id?: string; updatedAt?: string; nameWithOwner: string; name: string; isPrivate: boolean; isArchived?: boolean;
  description?: string | null; homepageUrl?: string | null;
  repositoryTopics?: { nodes?: ({ topic: { name: string } } | null)[] } | null;
  stargazerCount?: number; forkCount?: number; createdAt?: string; pushedAt?: string | null;
  primaryLanguage?: { name: string } | null;
  languages?: { edges?: ({ size: number; node: { name: string; color?: string | null } } | null)[] } | null;
  latestRelease?: { tagName: string; publishedAt?: string | null } | null;
  licenseInfo?: { spdxId?: string | null; name?: string | null } | null;
  // The repo list asks only for these files' sizes; their text comes from a separate call (see github.ts fetchBlobs).
  // `oid` is the file's git id: the sync reads a repo's files again only when one changed (github.ts filesKey).
  object?: { text?: string | null; byteSize?: number | null; oid?: string | null } | null; // .devpulse.json
  readme?: { text?: string | null; byteSize?: number | null; oid?: string | null } | null;
  notes?: { text?: string | null; byteSize?: number | null; oid?: string | null } | null; // docs/next-session.md

  defaultBranchRef?: { target?: {
    statusCheckRollup?: { state?: string } | null;
    history?: { totalCount?: number; nodes?: ({ oid: string; messageHeadline?: string; committedDate?: string; url?: string; author?: { name?: string | null; user?: { login?: string } | null } | null } | null)[] };
  } | null } | null;
}
export interface ReposResp { data?: { viewer?: { repositories: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: (GqlRepo | null)[] } } } }

export interface Lang { lang: string; bytes: number; color: string | null }
export interface PubRepo extends Repo {
  repo_id: string | null; description: string | null; language: string | null; stars: number; forks: number; created_at: string | null;
  release_tag: string | null; release_at: string | null; license: string | null; commit_count: number; ci_state: string | null;
  deps: string[]; langs: Lang[]; showcase: Showcase; readme: string | null;
  stage_updated: string | null; // YYYY-MM-DD from the notes' `Updated:` line
  commits: { repo: string; sha: string; message: string; author: string; ts: string; url: string }[];
}
/** Everything kept about private repos: counts and language bytes. No name, URL or message. */
export interface PrivAgg { repos: number; commits: number; langs: Lang[] }

const langsOf = (n: GqlRepo): Lang[] =>
  (n.languages?.edges ?? []).flatMap((e) => (e ? [{ lang: e.node.name, bytes: e.size, color: e.node.color ?? null }] : []));

/** A repo's stage and the date on its notes' `Updated:` line, keyed by `owner/name`. Public repos only. */
export interface StageInfo { stage: Stage | null; updated: string | null }
/** Everything the hub takes from a public repo's files: `.devpulse.json` (deps, showcase), README excerpt, notes stage. */
export interface Extra extends StageInfo { deps: string[]; showcase: Showcase; readme: string | null; bad?: FileProblem[] }
/** One file the hub can't use as written, for /api/health. `problem` is always our own words. */
export interface FileProblem { file: string; problem: string }
export type ExtraMap = ReadonlyMap<string, Extra>;

// What each file gives, on its own, so the sync can keep a file's result while its git id stays the same (github.ts).
export interface DpPart { deps: string[]; showcase: Showcase; bad?: string }
export interface RmPart { readme: string | null; image: string | null }
export type NtPart = StageInfo & { bad?: string };
export interface FileParts { dp: DpPart; rm: RmPart; nt: NtPart }
export const dpPart = (devpulse: string | null | undefined): DpPart => {
  const dp = devpulse && devpulse.length <= MAX_DEPS_FILE ? devpulse : "";
  const bad = devpulse && !dp ? "over 8 KB, not read" : devpulseProblem(devpulse);
  return { deps: dp ? parseDeps(dp) : [], showcase: parseShowcase(dp), ...(bad ? { bad } : {}) };
};
export const rmPart = (readme: string | null | undefined): RmPart => ({ readme: readmeExcerpt(readme), image: readmeImage(readme) });
/** Notes that exist but give no stage say why, so /api/health can tell "no Status line" from "a word the hub doesn't know". */
export const ntPart = (notes: string | null | undefined): NtPart => {
  const s = parseStage(notes);
  if (s.stage || notes == null) return s;
  return { ...s, bad: /^\s*(?:[-*+]\s+)?(?:\*\*|__)?status(?:\*\*|__)?\s*:/im.test(notes.slice(0, NOTES_SCAN)) ? "the Status line isn't under a \"## Status\" heading, or its word isn't a known stage" : "no Status line near the top" };
};
const DP_FILE = ".devpulse.json", NT_FILE = "docs/next-session.md";
/** One project's file data from its three parts. .devpulse.json's picture wins; else the README's first own picture. */
export const extraFromParts = ({ dp, rm, nt }: FileParts): Extra =>
  ({ deps: [...dp.deps], showcase: { ...dp.showcase, links: [...dp.showcase.links], image: dp.showcase.image ?? rm.image }, readme: rm.readme, stage: nt.stage, updated: nt.updated,
    bad: [...(dp.bad ? [{ file: DP_FILE, problem: dp.bad }] : []), ...(nt.bad ? [{ file: NT_FILE, problem: nt.bad }] : [])] });

/** Extra from the files' text (any may be null: missing, too big or not fetched). */
export function extraFromText(devpulse: string | null | undefined, readme: string | null | undefined, notes: string | null | undefined): Extra {
  return extraFromParts({ dp: dpPart(devpulse), rm: rmPart(readme), nt: ntPart(notes) });
}
export interface StoredExtra { deps: string | null; tagline: string | null; featured: number | null; cover_path: string | null; links_json: string | null; readme_excerpt: string | null; stage: string | null; stage_updated: string | null; url?: string | null }
/** Extra from a stored projects row: what the hub showed last time, kept when the files can't be read this sync. */
export function extraFromRow(r: StoredExtra): Extra {
  let links: Showcase["links"] = [];
  try { const j = JSON.parse(r.links_json ?? "[]"); if (Array.isArray(j)) links = j.filter((l) => l && typeof l.label === "string" && typeof l.url === "string"); } catch { /* none */ }
  const stage = (STAGES as readonly string[]).includes(r.stage ?? "") ? (r.stage as Stage) : null;
  // The stored site is kept as the fallback site, so a live link read from .devpulse.json survives a sync whose files call failed.
  // A GitHub Website field still wins in toRepo, so this never hides a newer one.
  return { deps: parseDeps(r.deps ?? "[]"), showcase: { featured: !!r.featured, tagline: r.tagline, image: r.cover_path, links, site: httpsUrl(r.url) }, readme: r.readme_excerpt, stage, updated: stage ? r.stage_updated : null };
}

const toRepo = (n: GqlRepo, extras: ExtraMap = new Map()): Repo & { stage_updated: string | null } => {
  const s = n.isPrivate ? undefined : extras.get(n.nameWithOwner); // private repos' files are never fetched
  return {
    // The GitHub "Website" field wins; a public repo without one (or with a non-https one, never kept) can name its live site in
    // .devpulse.json showcase.site, so a new project gets its link, uptime and Lighthouse without a repo setting.
    full_name: n.nameWithOwner, name: n.name, homepage: isHttps(n.homepageUrl?.trim()) ? n.homepageUrl! : s?.showcase.site ?? null, private: n.isPrivate, archived: !!n.isArchived,
    topics: (n.repositoryTopics?.nodes ?? []).flatMap((t) => (t ? [t.topic.name] : [])), pushed_at: n.pushedAt ?? undefined,
    stage: s?.stage ?? null, stage_updated: s?.stage ? s.updated : null,
  };
};

/** Public repos that could be shown (stage aside), most recently pushed first: the ones whose notes the sync reads. */
export const noteCandidates = (nodes: GqlRepo[], max: number): string[] =>
  selectProjects(nodes.map((n) => toRepo(n)), max).map((r) => r.full_name);

/** GitHub's own address for a commit (the repo list no longer asks for it: about 85 bytes per commit, 450 commits a sync). */
export const commitUrl = (full: string, oid: string): string => `https://github.com/${full}/commit/${oid}`;

function mapPublic(r: Repo & { stage_updated: string | null }, n: GqlRepo, x: Extra): PubRepo {
  const t = n.defaultBranchRef?.target;
  return {
    ...r,
    repo_id: n.id ?? null,
    description: plainText(n.description ?? "").trim() || null, language: n.primaryLanguage?.name ?? null,
    stars: n.stargazerCount ?? 0, forks: n.forkCount ?? 0, created_at: n.createdAt ?? null,
    release_tag: n.latestRelease?.tagName ?? null, release_at: n.latestRelease?.publishedAt ?? null,
    license: n.licenseInfo?.spdxId && n.licenseInfo.spdxId !== "NOASSERTION" ? n.licenseInfo.spdxId : n.licenseInfo?.name ?? null,
    commit_count: t?.history?.totalCount ?? 0, ci_state: t?.statusCheckRollup?.state ?? null,
    deps: x.deps,
    langs: langsOf(n),
    showcase: x.showcase,
    readme: x.readme, // public repos only: mapPublic never runs for private ones
    commits: (t?.history?.nodes ?? []).flatMap((c) =>
      c ? [{ repo: n.nameWithOwner, sha: c.oid, message: plainText((c.messageHeadline ?? "").split("\n")[0]), url: c.url ?? commitUrl(n.nameWithOwner, c.oid), author: plainText(c.author?.user?.login ?? c.author?.name ?? "") || "unknown", ts: c.committedDate ?? "" }] : []),
  };
}

/** Split into public project rows (capped) and private aggregates; private details die here. */
/** `extras` holds each public repo's file data; a repo missing from it is read from any text on its node (tests), else empty. */
export function mapRepos(nodes: GqlRepo[], max = Infinity, extras: ExtraMap = new Map()): { pub: PubRepo[]; priv: PrivAgg; eligible: number } {
  const byName = new Map(nodes.map((n) => [n.nameWithOwner, n]));
  const ex = new Map(extras);
  for (const n of nodes) if (!n.isPrivate && !ex.has(n.nameWithOwner)) ex.set(n.nameWithOwner, extraFromText(n.object?.text, n.readme?.text, n.notes?.text));
  const repos = nodes.map((n) => toRepo(n, ex));
  const all = selectProjects(repos);
  const pub = all.slice(0, max).map((r) => mapPublic(r, byName.get(r.full_name)!, ex.get(r.full_name)!));
  const bytes = new Map<string, Lang>();
  let count = 0, commits = 0;
  for (const r of repos) {
    if (!r.private || !isEligible(r)) continue;
    const n = byName.get(r.full_name)!;
    count++;
    commits += n.defaultBranchRef?.target?.history?.totalCount ?? 0;
    for (const l of langsOf(n)) bytes.set(l.lang, { lang: l.lang, bytes: (bytes.get(l.lang)?.bytes ?? 0) + l.bytes, color: bytes.get(l.lang)?.color ?? l.color });
  }
  return { pub, priv: { repos: count, commits, langs: [...bytes.values()] }, eligible: all.length };
}

const GAP_LIST = 30;
export interface HubGaps { noBlurb: string[]; noStage: string[]; staleStage: string[]; noCover: string[]; maybeStale: string[]; idleBuilding: string[] }
/** Newest default-branch commit date (YYYY-MM-DD) among the commits the sync read, or null. */
const lastCommitDay = (r: PubRepo): string | null => {
  const ts = r.commits.map((c) => c.ts).filter((t) => !Number.isNaN(Date.parse(t))).sort().pop();
  return ts ? new Date(ts).toISOString().slice(0, 10) : null;
};
/**
 * Public projects whose hub entry is thin or out of date, as a to-do list for the next session in that repo (public names only):
 * noBlurb = no GitHub description or showcase tagline; noStage = no `## Status` block in docs/next-session.md;
 * staleStage = the block's Updated date is more than STALE_STAGE_DAYS older than the newest default-branch commit.
 */
export function hubGaps(pub: PubRepo[], staleDays = STALE_STAGE_DAYS, at: { now?: number; dpSince?: Readonly<Record<string, string>> } = {}): HubGaps {
  const now = at.now ?? Date.now(), ago = (day: string | null | undefined) => (day && !Number.isNaN(Date.parse(day)) ? (now - Date.parse(day)) / 864e5 : null);
  const names = (f: (r: PubRepo) => boolean) => pub.filter(f).map((r) => r.name).sort().slice(0, GAP_LIST);
  const stale = (r: PubRepo) => {
    const last = lastCommitDay(r);
    return !!(r.stage && !QUIET_STAGES.has(r.stage) && r.stage_updated && last && Date.parse(last) - Date.parse(r.stage_updated) > staleDays * 864e5);
  };
  // noCover: no showcase.image, so the project page has no picture (a repo fixes it with a real screenshot in .devpulse.json).
  // maybeStale: busy lately, but neither the Status block nor .devpulse.json changed in MAYBE_STALE_DAYS (dpSince = the day the
  // sync first saw the file's current version; a repo it has no day for is left out, so nothing is flagged on a guess).
  const busy = (r: PubRepo) => r.commits.filter((c) => (ago(c.ts) ?? Infinity) <= MAYBE_STALE_DAYS).length >= MAYBE_STALE_PUSHES;
  const quiet = (day: string | null | undefined) => (ago(day) ?? Infinity) > MAYBE_STALE_DAYS;
  const since = at.dpSince ?? {};
  const maybeStale = (r: PubRepo) => !QUIET_STAGES.has(r.stage ?? "") && busy(r) && quiet(r.stage_updated) && r.full_name in since && quiet(since[r.full_name]);
  const idle = (r: PubRepo) => r.stage === "Building" && (ago(r.pushed_at) ?? 0) > IDLE_DAYS;
  return { noBlurb: names((r) => !r.description && !r.showcase.tagline), noStage: names((r) => !r.stage), staleStage: names(stale), noCover: names((r) => !r.showcase.image), maybeStale: names(maybeStale), idleBuilding: names(idle) };
}

const FILE_LIST = 60;
/** Files the hub shows less for, by public repo name: broken or oversized ones, and notes with no usable stage. From the sizes and
 *  text the sync already has, so no extra GitHub call. A repo whose files weren't read this time is left out rather than guessed. */
export function fileProblems(pub: PubRepo[], nodes: ReadonlyMap<string, GqlRepo>, extras: ExtraMap, readmeMax: number, notesMax: number): (FileProblem & { repo: string })[] {
  const over = (b: GqlRepo["object"], max: number) => typeof b?.byteSize === "number" && b.byteSize > max;
  return pub.flatMap((r) => {
    const n = nodes.get(r.full_name), out = [...(extras.get(r.full_name)?.bad ?? [])];
    if (over(n?.object, MAX_DEPS_FILE)) out.push({ file: DP_FILE, problem: "over 8 KB, not read" });
    if (over(n?.notes, notesMax)) out.push({ file: NT_FILE, problem: "over 32 KB, not read" });
    if (over(n?.readme, readmeMax)) out.push({ file: "README.md", problem: "over 32 KB, not read" });
    return out.map((p) => ({ repo: r.name, ...p }));
  }).sort((a, b) => a.repo.localeCompare(b.repo) || a.file.localeCompare(b.file)).slice(0, FILE_LIST);
}

export interface CalendarResp { data?: { user?: { contributionsCollection: { contributionCalendar: { weeks: { contributionDays: { date: string; contributionCount: number }[] }[] } }; month?: { commitContributionsByRepository?: ({ repository?: { nameWithOwner?: string; isPrivate?: boolean } | null; contributions?: { totalCount?: number } | null } | null)[] | null } | null } } }

export const mapCalendar = (j: CalendarResp): { date: string; count: number }[] =>
  (j.data?.user?.contributionsCollection.contributionCalendar.weeks ?? [])
    .flatMap((w) => w.contributionDays)
    .map((d) => ({ date: d.date, count: d.contributionCount }));

/** The owner's commits of the last 30 days per public repo, most first (GitHub's own count). A private repo's name is dropped here. */
export const mapMonth = (j: CalendarResp): [string, number][] =>
  (j.data?.user?.month?.commitContributionsByRepository ?? [])
    .flatMap((c): [string, number][] => (c?.repository?.isPrivate === false && c.repository.nameWithOwner && c.contributions?.totalCount ? [[c.repository.nameWithOwner, c.contributions.totalCount]] : []))
    .sort((a, b) => b[1] - a[1]);
