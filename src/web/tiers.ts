// Showcase tiers: how confident Vin is in showing each project, so the hub's default order puts the strongest first.
// Source of truth: the "Showcase tier" and "Tier order" columns (AD, AF) of Vin's Projects tracker
// (Focus Projects, Autopilot Projects, IRL & Robotics). Copy changes from there; never invent a tier here.
// Keys are bare repo names, lower case. A repo not listed sorts after every tiered one.
// "Hidden" projects are never listed: they go in HIDDEN_REPOS (src/worker/config.ts), which the sync applies.
// Set with Vin on 2026-12-22. Public repos only: this file is public and ships to every visitor, and a private repo never shows
// on the hub, so its name must not be here either. Add its line when it is made public.

export type Tier = 1 | 2 | 3 | 4; // 1 Lead, 2 Strong, 3 Middle, 4 Back
// order: 1 = first in its tier; unset = after the numbered ones. series: the tracker's "Series" column (V), word for word; related
// projects share one, and the list can group by it (?group=series).
export interface TierEntry { tier: Tier; order?: number; series?: string }

export const TIERS: Readonly<Record<string, TierEntry>> = {
  // 1 Lead
  mosspdf: { tier: 1, series: "Local-First Tools" }, editelier: { tier: 1, series: "Local-First Tools" },
  // 2 Strong
  devpulse: { tier: 2, series: "Dev Workflow" }, metalensvgc: { tier: 2, series: "MetaLens" },
  // (Clearslip left on 25 Dec: it goes private, Vin Steps 59. Its line comes back if it's made public again.)
  // 3 Middle (Glass Compiler's repo also holds Glass Kernel, Glass Wasm, Small C, Glass Console and the language tools)
  "glass-compiler": { tier: 3, order: 1, series: "How It Works" }, "bus-board": { tier: 3, order: 2, series: "Singapore" },
  "little-sql": { tier: 3, series: "Proven by Tests" }, "llm-microscope": { tier: 3, series: "AI in the Browser" },
  "tiny-gpt-lab": { tier: 3, series: "AI in the Browser" }, raftkeep: { tier: 3, series: "Backend & Systems" },
  "black-hole": { tier: 3, series: "Cosmos" }, "circuit-and-cpu-sim": { tier: 3, series: "How It Works" },
  "earth-through-time": { tier: 3, series: "Cosmos" },
  "sg-time-machine": { tier: 3, series: "Singapore" }, squeeze: { tier: 3, series: "Proven by Tests" },
  "tldr-panel": { tier: 3, series: "Browser Extensions" }, "sdf-forge": { tier: 3, series: "Graphics Lab" },
  // 4 Back
  "safe-regex": { tier: 4, order: 1, series: "Proven by Tests" },
  "lenia-atlas": { tier: 4, series: "Physics Toys" }, "koi-pond": { tier: 4, series: "Physics Toys" },
  vincentwesley: { tier: 4, series: "Foundation" },
};

const bare = (repoOrName: string | null | undefined) => ((repoOrName ?? "").split("/").pop() ?? "").toLowerCase();
/** The tracker's tier for "owner/name" or "name" (any case); undefined when the project has none. */
export const tierOf = (repoOrName: string | null | undefined): TierEntry | undefined =>
  Object.prototype.hasOwnProperty.call(TIERS, bare(repoOrName)) ? TIERS[bare(repoOrName)] : undefined;
/** Sort keys: tier (untiered last), then order within the tier (unset after numbered). Lower sorts first. */
export const tierRank = (repoOrName: string | null | undefined): [number, number] => {
  const t = tierOf(repoOrName);
  return [t?.tier ?? 5, t?.order ?? Number.MAX_SAFE_INTEGER];
};
/** The tracker's series for "owner/name" or "name"; "" when it has none. */
export const seriesOf = (repoOrName: string | null | undefined): string => tierOf(repoOrName)?.series ?? "";
/** The hub's "Highlights" button: Lead and Strong (tiers 1 and 2). Only this yes/no reaches the page; the tier names
 *  stay out of the hub on purpose, so no visitor reads which projects Vin rates lower (Vin, via the manager, 26 Dec). */
export const isHighlight = (repoOrName: string | null | undefined): boolean => (tierOf(repoOrName)?.tier ?? 5) <= 2;
