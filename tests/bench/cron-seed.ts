// A sync-sized GitHub answer for the cron CPU check (cron-cpu.check.ts): today's shape of the account, rounded up.
// 25 public repos with READMEs and progress notes of the sizes seen on 23 Dec 2026, 20 private repos, every list at its query cap.
// Fixtures only: never shipped. Text is generated markdown (headings, lists, code fences, pictures, a Status block).
const SIZES: [number, number, boolean][] = [ // README bytes, notes bytes, has .devpulse.json (23 Dec 2026)
  [23772, 0, false], [6290, 2783, true], [5362, 6615, true], [3370, 8813, true], [9893, 0, false], [4023, 1028, true], [6459, 1050, false],
  [2827, 1097, false], [8443, 5991, true], [2966, 3734, false], [11292, 3262, false], [17383, 2215, true], [25040, 0, false], [4271, 2303, true],
  [15760, 0, false], [13527, 22241, true], [9, 0, false], [5482, 3838, false], [4548, 1792, false], [1691, 9991, false], [6243, 2466, true],
  [8007, 8152, false], [5065, 4138, true], [5081, 11311, true], [5783, 733, false],
];
const WORDS = "the hub reads each repo once an hour and keeps what it showed last time when GitHub fails to answer".split(" ");
function markdown(bytes: number, seed: number, status: boolean): string {
  const out: string[] = status ? ["# Next session", "", "## Status", `Stage: Building`, `Updated: 2026-12-${10 + (seed % 12)}`, ""] : [`# Project ${seed}`, "", `![cover](docs/img/shot-${seed}.png)`, ""];
  for (let i = 0; out.join("\n").length < bytes; i++) {
    const para = Array.from({ length: 40 }, (_, k) => WORDS[(i * 7 + k + seed) % WORDS.length]).join(" ");
    if (i % 6 === 0) out.push(`## Section ${i}`, "");
    if (i % 5 === 4) out.push("```ts", "const x = await fetch(url); // not part of the excerpt", "```", "");
    else if (i % 4 === 3) out.push(`- ${para.slice(0, 80)}`, `- ${para.slice(80, 160)}`, "");
    else out.push(para + ".", "");
  }
  return out.join("\n").slice(0, bytes);
}
const commit = (r: string, k: number) => ({ oid: `${r}-${k}`.padEnd(40, "0"), messageHeadline: `Fix the thing in ${r} (${k})`, committedDate: new Date(Date.UTC(2026, 11, 22, 12) - k * 3600e3).toISOString(), author: { name: "vincentwesley", user: { login: "vincentwesley" } } });
const LANGS = ["TypeScript", "JavaScript", "CSS", "HTML", "Rust", "Python", "GLSL", "Shell", "Go", "Svelte"];

/** `publicRepos` (BENCH_PUBLIC in the CPU check): more public repos than today's 25 reuse the same sizes in turn (60 for Inbox 325). */
export function cronFixture(publicRepos = SIZES.length) {
  const files = new Map<string, { dp: string | null; rm: string | null; nt: string | null }>();
  const nodes = [
    ...Array.from({ length: publicRepos }, (_, i) => { const [rm, nt, dp] = SIZES[i % SIZES.length]; return { name: `public-${i}`, isPrivate: false, rm, nt, dp }; }),
    ...Array.from({ length: 20 }, (_, i) => ({ name: `private-${i}`, isPrivate: true, rm: 4000, nt: 3000, dp: false })),
  ].map(({ name, isPrivate, rm, nt, dp }, i) => {
    const text = { rm: rm ? markdown(rm, i, false) : null, nt: nt ? markdown(nt, i, true) : null, dp: dp ? JSON.stringify({ showcase: { tagline: `Project ${i}, one line`, image: `docs/img/shot-${i}.png`, site: `https://${name}.pages.dev` } }) : null };
    files.set(`vincentwesley/${name}`, text);
    const size = (t: string | null) => (t == null ? null : { byteSize: new TextEncoder().encode(t).length, oid: `oid-${i}-${t.length}` });
    return {
      id: `R_${i}`, nameWithOwner: `vincentwesley/${name}`, name, isPrivate, isArchived: false, updatedAt: "2026-12-22T12:00:00Z",
      description: `Description of ${name}, a project that does one thing well`, homepageUrl: i % 3 ? null : `https://${name}.pages.dev`,
      repositoryTopics: { nodes: Array.from({ length: 6 }, (_, k) => ({ topic: { name: `topic-${k}` } })) }, stargazerCount: i, forkCount: 0,
      createdAt: "2026-11-01T00:00:00Z", pushedAt: new Date(Date.UTC(2026, 11, 22, 12) - i * 3600e3).toISOString(), primaryLanguage: { name: "TypeScript" },
      languages: { edges: LANGS.map((l, k) => ({ size: 100_000 - k * 9000, node: { name: l, color: "#3178c6" } })) },
      latestRelease: i % 4 ? null : { tagName: "v1.0.0", publishedAt: "2026-12-01T00:00:00Z" }, licenseInfo: { spdxId: "MIT", name: "MIT License" },
      object: size(text.dp), readme: size(text.rm), notes: size(text.nt),
      defaultBranchRef: { target: { statusCheckRollup: { state: "SUCCESS" }, history: { totalCount: 300 + i, nodes: Array.from({ length: 10 }, (_, k) => commit(name, k)) } } },
    };
  });
  const PAGE = 35;
  const cache = new Map<string, string>(); // answers are built once, so the timed runs see only the Worker's own work
  const answer = (query: string, variables: Record<string, unknown>): string => {
    const key = query + JSON.stringify(variables);
    if (!cache.has(key)) cache.set(key, build(query, variables));
    return cache.get(key)!;
  };
  const build = (query: string, variables: Record<string, unknown>): string => {
    if (query.startsWith("query($o0")) {
      const data: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(variables)) if (k.startsWith("n")) {
        const f = files.get(`vincentwesley/${v}`)!, i = k.slice(1);
        const field = query.split(new RegExp(`\\br${i}:repository`))[1]?.split(/ r\d+:repository/)[0] ?? ""; // only the files asked for
        const blob = (t: string | null) => (t == null ? null : { text: t, byteSize: t.length });
        data[`r${i}`] = Object.fromEntries((["dp", "rm", "nt", "np"] as const).filter((x) => field.includes(`${x}:`)).map((x) => [x, blob(x === "np" ? null : f[x])]));
      }
      return JSON.stringify({ data });
    }
    if (query.includes("contributionCalendar")) return JSON.stringify({ data: { user: { contributionsCollection: { contributionCalendar: { weeks: Array.from({ length: 53 }, (_, w) => ({ contributionDays: Array.from({ length: 7 }, (_, d) => ({ date: new Date(Date.UTC(2025, 11, 22) + (w * 7 + d) * 864e5).toISOString().slice(0, 10), contributionCount: d })) })) } } } } });
    if (query.startsWith("query{viewer")) return JSON.stringify({ data: { viewer: { repositories: { nodes: nodes.map(({ id, nameWithOwner, pushedAt, updatedAt, isPrivate, isArchived }) => ({ id, nameWithOwner, pushedAt, updatedAt, isPrivate, isArchived, defaultBranchRef: { target: { statusCheckRollup: { state: "SUCCESS" } } } })) } } } });
    if (query.includes("privacy:PRIVATE")) return JSON.stringify({ data: { viewer: { repositories: { pageInfo: { hasNextPage: false }, nodes: nodes.filter((n) => n.isPrivate).map((n) => ({ id: n.id, nameWithOwner: n.nameWithOwner, name: n.name, isPrivate: true, isArchived: false, updatedAt: n.updatedAt, pushedAt: n.pushedAt, repositoryTopics: n.repositoryTopics, languages: n.languages, defaultBranchRef: { target: { statusCheckRollup: { state: "SUCCESS" }, history: { totalCount: n.defaultBranchRef.target.history.totalCount } } } })) } } } });
    const pub = nodes.filter((n) => !n.isPrivate);
    const start = variables.after ? Number(variables.after) : 0;
    const slice = pub.slice(start, start + PAGE);
    return JSON.stringify({ data: { viewer: { repositories: { pageInfo: { hasNextPage: start + PAGE < pub.length, endCursor: String(start + PAGE) }, nodes: slice } } } });
  };
  const prevRows = nodes.filter((n) => !n.isPrivate).map((n) => ({ repo: n.nameWithOwner, repo_id: n.id, deps: "[]", tagline: null, featured: 0, cover_path: null, links_json: "[]", readme_excerpt: "x", stage: "Building", stage_updated: "2026-12-20", url: n.homepageUrl }));
  /** Repo i got one new commit (its push date, newest commits, commit count and code size move), as a session's push does. */
  const push = (i: number) => {
    const n = nodes[i] as (typeof nodes)[number] & { pushedAt?: string; languages?: { edges?: { size: number }[] } };
    const h = n.defaultBranchRef.target.history;
    h.nodes = [{ ...commit(n.name, -1), committedDate: "2026-12-23T01:30:00Z" }, ...h.nodes.slice(0, 9)];
    h.totalCount++;
    n.pushedAt = "2026-12-23T01:30:00Z";
    if (n.languages?.edges?.[0]) n.languages.edges[0].size += 120;
    cache.clear();
  };
  return { nodes, answer, push, prevRows, texts: [...files.values()].slice(0, SIZES.length) };
}
