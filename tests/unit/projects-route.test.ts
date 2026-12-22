import { describe, expect, it } from "vitest";
import { route } from "../../src/worker/routes/projects";
import type { Env } from "../../src/worker/env";
import { sqliteDb } from "./_sqlite";

// /api/projects reads languages and code_freq as one row per repo (a JSON list each), which cut its CPU at 100 repos
// (docs/next-session.md, CPU check 2026-12-21). These run the real SQL, so the grouping, order and value types are checked.
describe("GET /api/projects on real SQLite", () => {
  const seed = () => {
    const { db, raw, stmts } = sqliteDb();
    for (const [repo, name] of [["o/one", "one"], ["o/two", "two"], ["o/three", "three"]]) raw.prepare("INSERT INTO projects (repo, name) VALUES (?, ?)").run(repo, name);
    const lang = raw.prepare("INSERT INTO languages (repo, lang, bytes, color) VALUES (?, ?, ?, ?)");
    lang.run("o/one", "CSS", 1, null); lang.run("o/one", "TypeScript", 3, "#3178c6"); lang.run("o/two", "Rust", 10, "#dea584");
    lang.run("o/two", "Say \"hi\", [x]", 2, "#000000"); // odd characters survive the JSON round trip
    const cf = raw.prepare('INSERT INTO code_freq (repo, week, "add", "del") VALUES (?, ?, ?, ?)');
    cf.run("o/one", 1_700_604_800, 7, 1); cf.run("o/one", 1_700_000_000, 5, 2); cf.run("o/two", 1_700_000_000, 0, 0); // inserted out of order
    return { env: { DB: db } as unknown as Env, stmts };
  };
  const get = async (env: Env) => (await (await route(new Request("http://x/api/projects"), env, "/api/projects"))!.json()) as any[];

  it("gives each project its own languages (by size, with %) and code frequency (oldest week first)", async () => {
    const { env } = seed();
    const [one, three, two] = await get(env); // ORDER BY name
    expect(one.languages).toEqual([{ lang: "TypeScript", bytes: 3, color: "#3178c6", pct: 75 }, { lang: "CSS", bytes: 1, color: null, pct: 25 }]);
    expect(one.codeFreq).toEqual([{ week: 1_700_000_000, add: 5, del: 2 }, { week: 1_700_604_800, add: 7, del: 1 }]);
    expect(two.languages.map((l: any) => [l.lang, l.bytes])).toEqual([["Rust", 10], ['Say "hi", [x]', 2]]);
    expect(two.codeFreq).toEqual([{ week: 1_700_000_000, add: 0, del: 0 }]);
    expect(three).toMatchObject({ name: "three", languages: [], codeFreq: [] });
  });

  it("still uses a fixed number of D1 statements however many projects there are", async () => {
    const { env, stmts } = seed();
    await get(env);
    const n = stmts.n;
    const more = seed();
    for (let i = 0; i < 40; i++) (more.env.DB as any).prepare("INSERT INTO projects (repo, name) VALUES (?, ?)").bind(`o/x${i}`, `x${i}`).run();
    more.stmts.n = 0;
    await get(more.env);
    expect(more.stmts.n).toBe(n);
  });
});
