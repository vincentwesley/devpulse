// CPU of one cron slot, the Worker's own JS only (fetch and D1 waits are not CPU time; parsing their answers is).
// Run: `npx vitest run --config tests/bench/vitest.config.ts tests/bench/cron-cpu.check.ts` (not part of `npm test`).
// @ts-ignore no @types/node
import process from "node:process";
import { it, vi } from "vitest";
import { fingerprint, githubTick, syncGithub } from "../../src/worker/github";
import { extraFromText } from "../../src/worker/lib/github-parse";
import { runUptime } from "../../src/worker/uptime";
import type { Env } from "../../src/worker/env";
import { fakeDb } from "../unit/_db";
import { cronFixture } from "./cron-seed";

const fx = cronFixture(Number(process.env.BENCH_PUBLIC ?? 25)); // BENCH_PUBLIC=60: the hub with 60 public projects
const respond = (body: string) => new Response(body, { headers: { "Content-Type": "application/json", "GitHub-Authentication-Token-Expiration": "2027-10-23 00:00:00 UTC" } });
vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.includes("api.github.com")) return new Response("<!doctype html><p>ok</p>".repeat(2000), { headers: { "Content-Type": "text/html" } });
  const { query, variables } = JSON.parse(String(init?.body));
  return respond(fx.answer(query, variables));
});
const fp = await fingerprint(fx.nodes as never);
const files: { value: string }[] = []; // the files cache: empty until a sync has written it
const { db, log } = fakeDb({ "FROM projects": fx.prevRows, "SELECT value FROM meta WHERE key='fp'": [{ value: fp }], "WHERE key='files'": files });
const env = { DB: db, GITHUB_TOKEN: "t", GITHUB_OWNER: "vincentwesley" } as unknown as Env;
const fillCache = () => { const q = [...log].reverse().find((x) => x.sql.includes("VALUES ('files',?)")); files.splice(0, 1, { value: q!.args[0] as string }); };
const at = new Date("2026-12-23T01:15:00Z");

const cpu = async (fn: () => Promise<unknown>) => { const c0 = process.cpuUsage(); await fn(); const c = process.cpuUsage(c0); return (c.user + c.system) / 1000; };

it("prints CPU per job, first run (cold JIT, like a fresh isolate) then warm medians", async () => {
  const jobs: [string, () => Promise<unknown>][] = [
    ["full sync, every file read", () => (files.length = 0, syncGithub(env, at))],
    ["full sync, no file changed", async () => { if (!files.length) { await syncGithub(env, at); fillCache(); } return syncGithub(env, at); }],
    ["change check", () => githubTick(env, at, false)],
    ["uptime", () => runUptime(env, false)],
    ["repo files", async () => { for (const f of fx.texts) extraFromText(f.dp, f.rm, f.nt); }],
  ];
  const lines: string[] = [];
  for (const [name, fn] of jobs) {
    const first = await cpu(fn);
    const runs: number[] = [];
    for (let i = 0; i < 40; i++) runs.push(await cpu(fn));
    runs.sort((a, b) => a - b);
    lines.push(`${name.padEnd(28)} first ${first.toFixed(1)} ms   warm median ${runs[20].toFixed(2)} ms`);
  }
  console.log(lines.join("\n"));
});

it("prints the size of the stored files cache", () => {
  console.log(`files cache: ${(files[0]?.value.length ?? 0) / 1024 | 0} KB for ${Object.keys(JSON.parse(files[0]?.value ?? "{}")).length} repos`);
});
