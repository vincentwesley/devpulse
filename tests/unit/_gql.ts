import type { GqlRepo } from "../../src/worker/lib/github-parse";

type Blob = { text?: string | null; byteSize?: number | null } | null | undefined;
const size = (b: Blob) => (b && typeof b.text === "string" ? { byteSize: new TextEncoder().encode(b.text).length } : b === undefined ? undefined : null);

/** What the light repo-list query returns for a node: file sizes, never file text. */
export const listNode = (n: GqlRepo): GqlRepo => {
  const out = { ...n } as GqlRepo;
  for (const k of ["object", "readme", "notes"] as const) if (k in out) (out as any)[k] = size(n[k]);
  return out;
};

/** A test node's docs/prompts/next-session.md, set as `notesAlt: { text }`; the files call reports its size with the text. */
const alt = (n: GqlRepo | undefined) => {
  const b = (n as (GqlRepo & { notesAlt?: { text: string; byteSize?: number } }) | undefined)?.notesAlt;
  return b ? { byteSize: b.byteSize ?? new TextEncoder().encode(b.text).length, text: b.text } : null;
};

/** What the separate files call returns: for each aliased repo, the text of the files the query asks for. */
export const blobsData = (source: GqlRepo[], query: string, variables: Record<string, string>) => {
  const data: Record<string, unknown> = {};
  for (const [k, name] of Object.entries(variables)) {
    if (!k.startsWith("n")) continue;
    const i = k.slice(1);
    const n = source.find((x) => x.nameWithOwner === `${variables[`o${i}`]}/${name}`);
    const field = query.split(new RegExp(`\\br${i}:repository`))[1]?.split(/ r\d+:repository/)[0] ?? "";
    const r: Record<string, unknown> = {};
    if (field.includes("dp:")) r.dp = n?.object ?? null;
    if (field.includes("rm:")) r.rm = n?.readme ?? null;
    if (field.includes("nt:")) r.nt = n?.notes ?? null;
    if (field.includes("np:")) r.np = alt(n);
    data[`r${i}`] = n ? r : null;
  }
  return { data };
};
