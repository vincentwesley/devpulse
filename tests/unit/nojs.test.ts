import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { injectNoJs, noJsList, route } from "../../src/worker/routes/page";
import type { Env } from "../../src/worker/env";
import { fakeDb } from "./_db";

// With JavaScript off, the hub and a project page still list the projects and their links (Inbox 333): the Worker writes them
// into index.html's <noscript>, from the same projects table the API serves (public repos only; private ones are never stored).
const SHELL = readFileSync("index.html", "utf8");
const env = (rows: unknown[]) => ({ DB: fakeDb({ "FROM projects": rows }).db, ASSETS: { fetch: async () => new Response(SHELL, { headers: { ETag: "e" } }) } }) as unknown as Env;
const get = async (e: Env, path: string) => (await route(new Request(`https://h${path}`), e, path))!;
const row = (name: string, o: Partial<{ tagline: string | null; description: string | null; stage: string | null; url: string | null; pushed_at: string }> = {}) =>
  ({ repo: `vincentwesley/${name}`, name, tagline: null, description: `About ${name}`, stage: "Shipped", url: null, pushed_at: "2026-12-01T00:00:00Z", ...o });
const noscript = (html: string) => html.match(/<noscript>([\s\S]*?)<\/noscript>/)![1];

describe("no JavaScript", () => {
  it("the home page lists every project in the hub's own order, with its stage, line and links", async () => {
    const r = await get(env([row("zeta-untiered", { pushed_at: "2026-12-24T00:00:00Z" }), row("devpulse", { url: "https://devpulse.vwesley.workers.dev", stage: "In review" }), row("mosspdf", { tagline: "PDF tools that never upload" })]), "/");
    expect(r.status).toBe(200);
    expect(r.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=300");
    const ns = noscript(await r.text());
    expect([...ns.matchAll(/<a href="\/p\/([^"]+)">/g)].map((m) => m[1])).toEqual(["mosspdf", "devpulse", "zeta-untiered"]); // tier 1, tier 2, untiered
    expect(ns).toContain('<span class="nojs-stage">In review</span>');
    expect(ns).toContain("<p>PDF tools that never upload</p>");
    expect(ns).toContain('<a href="https://devpulse.vwesley.workers.dev">Live site</a>');
    expect(ns).toContain('<a href="https://github.com/vincentwesley/mosspdf">Code on GitHub</a>');
  });
  it("a project page shows that project, not a link to itself", async () => {
    const ns = noscript(await (await get(env([row("mosspdf")]), "/p/mosspdf")).text());
    expect(ns).toContain("<strong>mosspdf</strong>");
    expect(ns).not.toContain('href="/p/mosspdf"');
  });
  it("repo text can't leave its place, and only https sites become links", () => {
    const evil = `</noscript><script>alert(1)</script>"'`;
    const out = noJsList([row("x", { tagline: evil, stage: evil, url: "javascript:alert(1)" })]);
    expect(out).not.toMatch(/<script>|<\/noscript>|javascript:/);
    expect(out).toContain("&lt;/noscript&gt;");
  });
  it("leaves a page without the marker alone, and an empty table adds nothing", () => {
    expect(injectNoJs("<p>x</p>", () => "LIST")).toBe("<p>x</p>");
    expect(noJsList([])).toBe("");
  });
  it("the real index.html has the marker inside a noscript, and hides the endless placeholders only without JavaScript", () => {
    expect(noscript(SHELL)).toContain("<!--nojs-projects-->");
    expect(SHELL).toContain('<html lang="en" data-theme="dark" class="no-js">');
    expect(readFileSync("public/logo-init.js", "utf8")).toContain('classList.remove("no-js")');
    expect(readFileSync("src/web/shell.css", "utf8")).toContain('.no-js [aria-busy="true"] { display: none; }');
  });
});
