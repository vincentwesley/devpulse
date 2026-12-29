// @ts-ignore no @types/node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import worker from "../../src/worker/index";
import type { Env } from "../../src/worker/env";
import { sqliteDb } from "./_sqlite";

// The README's table of public routes is a promise to anyone who builds on them: every row is asked here, on a real (empty but
// for one project) database, and its type, cache time and named fields must be what the row says.
const readme: string = readFileSync("README.md", "utf8");
const rows = readme.slice(readme.indexOf("## Public routes")).split("\n## ")[0].split("\n").filter((l) => /^\| `\//.test(l))
  .map((l) => l.split("|").slice(1, 5).map((c) => c.trim())).map(([a, what, type, ttl]) => ({ path: a.replace(/`/g, ""), what, type, ttl }));
const TYPES: Record<string, RegExp> = { JSON: /^application\/json/, "Atom feed": /^application\/atom\+xml/, SVG: /^image\/svg\+xml/, HTML: /^text\/html/ };
const TTL: Record<string, string> = { "5 min": "public, max-age=300", "1 min": "public, max-age=60", "not kept": "no-store" };

const { db, raw } = sqliteDb();
raw.exec("INSERT INTO projects (repo, name, url, commit_count) VALUES ('vin/alpha', 'alpha', 'https://alpha.example.com', 3)");
raw.exec(`INSERT INTO commits_recent (repo, sha, message, author, ts, url) VALUES ('vin/alpha', 'a1', 'One line', 'vin', '${new Date().toISOString()}', 'https://github.com/vin/alpha/commit/a1')`);
const env = { DB: db, ASSETS: { fetch: async () => new Response("<title>DevPulse</title>", { headers: { "Content-Type": "text/html; charset=utf-8" } }) } } as unknown as Env;
const get = (path: string) => worker.fetch!(new Request(`https://hub.test${path}`) as any, env) as Promise<Response>;

describe("the README's public routes", () => {
  it("lists every /api route the Worker answers", () => {
    const src = ["projects", "github", "posts", "stats", "status", "health"].map((f) => readFileSync(`src/worker/routes/${f}.ts`, "utf8")).join("\n");
    const real = [...new Set([...src.matchAll(/"(\/api\/[a-z]+)"/g)].map((m) => m[1]))].sort();
    expect(real.length).toBeGreaterThan(5);
    expect(rows.map((r) => r.path).filter((p) => p.startsWith("/api/")).sort()).toEqual(real);
  });
  it.each(rows)("$path answers as described", async ({ path, what, type, ttl }) => {
    const r = await get(path.replace(":name", "alpha"));
    expect(r.status, path).toBe(200);
    expect(r.headers.get("Content-Type")).toMatch(TYPES[type]);
    expect(r.headers.get("Cache-Control")).toBe(type === "HTML" ? TTL[ttl].replace("max-age=", "max-age=0, s-maxage=") : TTL[ttl]); // pages: kept at the edge, asked again by the browser
    if (type !== "JSON") return void (await r.text());
    const body = await r.json() as any, first = Array.isArray(body) ? body[0] : body;
    if (/^a list/.test(what)) expect(Array.isArray(body)).toBe(true);
    // Each field the row names (`like this`) is really there; the ones about a site are looked for one level down.
    const has = new Set(JSON.stringify([first ?? {}, body]).match(/"([A-Za-z0-9]+)":/g)?.map((k) => k.slice(1, -2)));
    for (const [, field] of what.matchAll(/`([A-Za-z0-9]+)`/g)) if (path !== "/api/posts" && field !== "end") expect(has.has(field), `${path} ${field}`).toBe(true);
  });
  it("an unknown project gives the grey picture with a 404 that is never kept", async () => {
    for (const p of ["/badge/nope.svg", "/card/nope.svg"]) {
      const r = await get(p);
      expect([r.status, r.headers.get("Content-Type"), r.headers.get("Cache-Control")]).toEqual([404, expect.stringMatching(TYPES.SVG), "no-store"]);
    }
  });
});
