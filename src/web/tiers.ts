// Showcase tiers: how confident Vin is in showing each project, so the hub's default order puts the strongest first.
// Source of truth: the "Showcase tier" and "Tier order" columns (AD, AF) of Vin's Projects tracker
// (Focus Projects, Autopilot Projects, IRL & Robotics). Copy changes from there; never invent a tier here.
// Keys are bare repo names, lower case. A repo not listed sorts after every tiered one.
// "Hidden" projects are never listed: they go in HIDDEN_REPOS (src/worker/config.ts), which the sync applies.
// Set with Vin on 2026-12-22. Public repos only: this file is public and ships to every visitor, and a private repo never shows
// on the hub, so its name must not be here either. Add its line when it is made public.

export type Tier = 1 | 2 | 3 | 4; // 1 Lead, 2 Strong, 3 Middle, 4 Back
export interface TierEntry { tier: Tier; order?: number } // order: 1 = first in its tier; unset = after the numbered ones

export const TIERS: Readonly<Record<string, TierEntry>> = {
  // 1 Lead
  mosspdf: { tier: 1 }, editelier: { tier: 1 },
  // 2 Strong
  devpulse: { tier: 2 }, metalensvgc: { tier: 2 }, clearslip: { tier: 2 },
  // 3 Middle (Glass Compiler's repo also holds Glass Kernel, Glass Wasm, Small C, Glass Console and the language tools)
  "glass-compiler": { tier: 3, order: 1 }, "bus-board": { tier: 3, order: 2 },
  "little-sql": { tier: 3 }, "llm-microscope": { tier: 3 }, "tiny-gpt-lab": { tier: 3 }, raftkeep: { tier: 3 },
  "black-hole": { tier: 3 }, "circuit-and-cpu-sim": { tier: 3 }, "earth-through-time": { tier: 3 },
  "sg-time-machine": { tier: 3 }, squeeze: { tier: 3 }, "tldr-panel": { tier: 3 }, "sdf-forge": { tier: 3 },
  // 4 Back
  "safe-regex": { tier: 4, order: 1 },
  "lenia-atlas": { tier: 4 }, "koi-pond": { tier: 4 }, vincentwesley: { tier: 4 },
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
