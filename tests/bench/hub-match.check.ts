// Compares what the hub would show for each public repo with the files on GitHub today.
// Run: `HUB_REAL=<file> npx vitest run --config tests/bench/vitest.config.ts tests/bench/hub-match.check.ts` (not part of `npm test`).
// Input: a JSON file made from public data only (repo list + README, .devpulse.json, notes), path in HUB_REAL.
import { readFileSync, writeFileSync } from "node:fs";
import { it } from "vitest";
import { devpulseProblem, isEligible, isHidden, parseShowcase, parseStage, readmeExcerpt, readmeImage, readmeLead, siteUrl } from "../../src/worker/lib/github-parse";
import { tierOf } from "../../src/web/tiers";

it("hub view of the real public repos", () => {
  const repos = JSON.parse(readFileSync(process.env.HUB_REAL!, "utf8")) as { name: string; homepage: string | null; description: string | null; topics: string[]; archived: boolean; files: Record<string, string | null> }[];
  const rows = repos.map((r) => {
    const f = r.files, notes = f["docs/next-session.md"] ?? f.np ?? null;
    const { stage, updated } = parseStage(notes);
    const sc = f[".devpulse.json"] ? parseShowcase(f[".devpulse.json"]!) : null;
    const listed = isEligible({ name: r.name, full_name: `vincentwesley/${r.name}`, topics: r.topics, archived: r.archived, stage }) && !isHidden(r.name);
    const lead = readmeLead(readmeExcerpt(f["README.md"]));
    const t = tierOf(r.name);
    return {
      name: r.name, listed, stage, updated, tier: t ? `${t.tier} ${t.series ?? ""}` : "-",
      tagline: sc?.tagline ? "devpulse" : r.description ? "github" : lead ? "readme" : "NONE",
      cover: sc?.image ? "devpulse" : readmeImage(f["README.md"]) ? "readme" : "NONE",
      site: siteUrl({ full_name: "", name: r.name, homepage: r.homepage }) ?? sc?.site ?? "-",
      problem: f[".devpulse.json"] ? devpulseProblem(f[".devpulse.json"]) ?? "" : "no file",
    };
  });
  writeFileSync(process.env.HUB_OUT ?? "hub-match.json", JSON.stringify(rows, null, 1));
});
