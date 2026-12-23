import { add, el, type Project, type Res, type Stats, type Status } from "./api";

let onAttn: () => void = () => {};
/** main.ts wires the verdict pill to the ledger's Failing filter (keeps this module free of DOM-heavy imports). */
export const setAttnHandler = (f: () => void) => { onAttn = f; };
/** Same action as the verdict pill: Failing filter + jump to the ledger (used by the Pulse tile's "+N more"). */
export const showAttention = () => onAttn();

export interface Verdict { level: "ok" | "attn" | "none"; attention: number; ok: number; names: string[]; text: string }

const failing = (p: Project) => p.ci?.conclusion === "failure" || p.ciState === "FAILURE" || p.ciState === "ERROR";

/** Overall health from projects with CI or uptime data. Attention = CI failure, site down or an open incident. */
export function verdict(projects: Project[], status: Status | null): Verdict {
  const watched = projects.filter((p) => p.url || p.ci || p.ciState);
  if (!watched.length) return { level: "none", attention: 0, ok: 0, names: [], text: "No data yet" };
  const bad = new Set<string>();
  for (const p of watched) if (failing(p) || p.up === false) bad.add(p.repo);
  for (const i of status?.incidents ?? []) {
    if (i.end !== null) continue;
    bad.add(status?.sites.find((s) => s.name === i.name)?.repo ?? i.name);
  }
  const n = bad.size;
  const ok = Math.max(0, watched.length - n), names = watched.filter((p) => bad.has(p.repo)).map((p) => p.name);
  return n ? { level: "attn", attention: n, ok, names, text: `${n} need${n === 1 ? "s" : ""} attention` } : { level: "ok", attention: 0, ok, names, text: "All systems normal" };
}

/** "1 minute ago", "4 hours ago", "1 day ago": whole units, long words (the banner is read, not scanned). */
export function agoLong(min: number): string {
  const [n, u] = min < 60 ? [Math.max(1, Math.floor(min)), "minute"] : min < 1440 ? [Math.floor(min / 60), "hour"] : [Math.floor(min / 1440), "day"];
  return `${n} ${u}${n === 1 ? "" : "s"} ago`;
}
const GITHUB_STALE_MIN = 180, UPTIME_STALE_MIN = 45; // same limits as the worker (lib/jobs.ts)
const minSince = (iso: string | null | undefined, now: number) => { const t = iso ? Date.parse(iso) : NaN; return Number.isNaN(t) ? null : Math.max(0, (now - t) / 6e4); };

/**
 * The stale line, in plain words: how old the data is and which side stopped answering. Never names the cause
 * (an expired or refused token is for Vin's alert email, not the public page). null = not stale.
 */
export function staleNote(h: Stats["health"] | undefined, now = Date.now()): string | null {
  if (!h?.stale) return null;
  const gh = h.jobs?.github, up = h.jobs?.uptime;
  const late = (j: typeof gh, limit: number) => !!j && (j.ageMin == null ? !j.ok : j.ageMin > limit);
  const since = minSince(h.since, now);
  if (late(gh, GITHUB_STALE_MIN) || (!late(up, UPTIME_STALE_MIN) && gh && !gh.ok)) {
    const m = gh?.ageMin ?? since;
    return `${m == null ? "" : `Last updated ${agoLong(m)}. `}GitHub isn't answering right now, so this is the newest data the hub has.`;
  }
  if (late(up, UPTIME_STALE_MIN)) {
    const m = up?.ageMin ?? since;
    return `Site checks last ran ${m == null ? "a while ago" : agoLong(m)}, so up and down may be out of date.`;
  }
  return since == null ? "This may not be the newest data." : `Last updated ${agoLong(since)}. This is the newest data the hub has.`;
}

/** Banner lines: stale data, token near expiry. Empty = hide the banner. */
export function bannerMessages(h: Stats["health"] | undefined, now = Date.now()): string[] {
  const out: string[] = [];
  const s = staleNote(h, now);
  if (s) out.push(s);
  const d = h?.tokenDaysLeft;
  if (typeof d === "number" && d <= 14) out.push(d <= 0 ? "GitHub token has expired" : `GitHub token expires in ${d} day${d === 1 ? "" : "s"}`);
  return out;
}

let summary = "";
/** Plain-text status line for the palette's "Copy status summary" (public repo names only). Empty before the first load. */
export const statusSummary = () => summary;

const pill = () => document.getElementById("verdict")!;
const banner = () => document.getElementById("banner")!;

function setVerdict(level: string, text: string) {
  const p = pill();
  p.dataset.s = level;
  p.replaceChildren();
  add(p, el("span", "", "dp-glyph", { "aria-hidden": "true" }));
  if (level === "attn") { // the pill is a shortcut to the Failing filter
    const b = el("button", text, "verdict__t verdict__btn", { type: "button" });
    b.addEventListener("click", () => onAttn());
    add(p, b);
  } else add(p, el("span", text, "verdict__t"));
}

/** Fill the header verdict pill and the slim banner from the three shared fetches. */
export function renderHealth(projects: Res<Project[]>, stats: Res<Stats>, status: Res<Status>) {
  if (projects.state === "ok") {
    const v = verdict(projects.data, status.state === "ok" ? status.data : null);
    setVerdict(v.level, v.text);
    const when = document.getElementById("updated")?.textContent?.trim();
    summary = v.level === "none" ? "" : `DevPulse: ${v.text}. ${v.ok} ok / ${v.attention} attention${v.names.length ? ` (${v.names.join(", ")})` : ""}.${when ? ` ${when}.` : ""}`;
  } else if (!pill().dataset.s || projects.state === "empty") setVerdict("none", projects.state === "error" ? "Status unavailable" : "No data yet");
  const b = banner();
  if (stats.state === "error") return; // a failed refresh keeps the last banner
  const msgs = stats.state === "ok" ? bannerMessages(stats.data.health) : [];
  b.replaceChildren();
  for (const m of msgs) add(b, el("span", m, "banner__msg"));
  b.hidden = !msgs.length;
}
