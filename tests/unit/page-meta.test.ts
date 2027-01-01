import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { injectMeta, route } from "../../src/worker/routes/page";
import type { Env } from "../../src/worker/env";
import { fakeDb } from "./_db";

// The head tags index.html carries (a short copy; the test below runs on the real file).
const SHELL = `<!doctype html><html><head><title>DevPulse</title>
<meta name="description" content="Live health of Vin's projects">
<link rel="canonical" href="https://devpulse.vwesley.workers.dev/">
<meta property="og:title" content="DevPulse"><meta property="og:description" content="x"><meta property="og:url" content="x"><meta property="og:image" content="x">
<meta name="twitter:title" content="x"><meta name="twitter:description" content="x"><meta name="twitter:image" content="x">
</head><body><div id="app"></div></body></html>`;

describe("/p/<name> social tags", () => {
  it("repo text can't leave its tag or attribute: every value is escaped, and $& / $1 in it stay literal", () => {
    const evil = `"><script>alert(1)</script><x a='$&$1$'`;
    const out = injectMeta(SHELL, { title: evil, description: evil, url: "https://h/p/a", image: "https://h/img/a" });
    expect(out).not.toContain("<script>");
    expect(out).toContain("<title>&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;x a=&#39;$&amp;$1$&#39;</title>");
    expect(out.match(/content="[^"]*"/g)!.every((a) => !a.slice(9, -1).includes("<"))).toBe(true);
    expect(out).toContain(`<body><div id="app"></div></body>`); // the rest of the page is untouched
  });
  it("sets every tag the page has and skips the ones it lacks", () => {
    const out = injectMeta(SHELL, { title: "T", description: "D", url: "U", image: "I" });
    for (const t of [`<title>T</title>`, `<meta name="description" content="D">`, `<link rel="canonical" href="U">`, `<meta property="og:title" content="T">`,
      `<meta property="og:description" content="D">`, `<meta property="og:url" content="U">`, `<meta property="og:image" content="I">`,
      `<meta name="twitter:title" content="T">`, `<meta name="twitter:description" content="D">`, `<meta name="twitter:image" content="I">`]) expect(out).toContain(t);
    expect(injectMeta("<head><title>a</title></head>", { title: "T", description: "D", url: "U", image: "I" })).toBe("<head><title>T</title></head>");
  });

  it("on the real index.html, every social tag gets the project's value (a renamed tag there would leave the hub's own)", () => {
    const real = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
    const out = injectMeta(real, { title: "T1", description: "D1", url: "https://u1", image: "https://i1" });
    for (const t of ["og:title", "og:description", "og:url", "og:image", "twitter:title", "twitter:description", "twitter:image", "description"])
      expect(out.match(new RegExp(`<meta (?:name|property)="${t}" content="([^"]*)"`))?.[1]).toMatch(/^(T1|D1|https:\/\/u1|https:\/\/i1)$/);
    expect(out).toContain('<link rel="canonical" href="https://u1">');
    expect(out).toContain('<meta property="og:image:width" content="1200">'); // left alone
  });

  const env = (rows: Record<string, unknown[]>) =>
    ({ DB: fakeDb(rows).db, ASSETS: { fetch: async () => new Response(SHELL, { headers: { "Content-Security-Policy": "default-src 'self'", ETag: "e", "Content-Length": "9" } }) } }) as unknown as Env;
  const get = (e: Env, path: string) => route(new Request(`https://h${path}`), e, path) as Promise<Response>;
  const row = { name: "alpha", description: "Desc", tagline: null, cover_path: null };

  it("uses the tagline, then the description, then a default; clips at 200 characters", async () => {
    const one = async (r: object) => (await (await get(env({ "FROM projects": [r] }), "/p/alpha")).text()).match(/<meta name="description" content="([^"]*)">/)![1];
    expect(await one({ ...row, tagline: "Tag" })).toBe("Tag");
    expect(await one(row)).toBe("Desc");
    expect(await one({ ...row, description: null })).toBe("Live health of alpha: uptime, CI, activity.");
    const long = await one({ ...row, description: "w ".repeat(150) });
    expect(long.length).toBeLessThanOrEqual(200);
    expect(long.endsWith("…")).toBe(true);
  });
  it("drops the hub card's size when the picture is the project's own", () => {
    const html = readFileSync("index.html", "utf8"), m = { title: "T", description: "D", url: "U", image: "I" };
    expect(injectMeta(html, m)).toContain("og:image:width");
    const own = injectMeta(html, { ...m, ownImage: true });
    expect(own).not.toMatch(/og:image:(width|height)/);
    expect(own).toContain('<meta property="og:image" content="I">');
  });
  it("points og:image at the project's cover only when it has one", async () => {
    const img = async (r: object) => (await (await get(env({ "FROM projects": [r] }), "/p/alpha")).text()).match(/og:image" content="([^"]*)"/)![1];
    expect(await img(row)).toBe("https://h/og.png");
    expect(await img({ ...row, cover_path: "docs/a.png" })).toBe("https://h/img/alpha");
  });
  it("keeps the page's own security headers, drops the stale length and ETag, caches 5 minutes", async () => {
    const r = await get(env({ "FROM projects": [row] }), "/p/alpha");
    expect([r.status, r.headers.get("Content-Security-Policy"), r.headers.get("ETag"), r.headers.get("Content-Length"), r.headers.get("Cache-Control")])
      .toEqual([200, "default-src 'self'", null, null, "public, max-age=0, s-maxage=300"]);
  });
  it("an unknown or malformed name gets the plain page with 404 and no-store; an old or differently-cased name redirects", async () => {
    for (const path of ["/p/nope", "/p/bad%20name", "/p/" + "a".repeat(101)]) {
      const r = await get(env({}), path);
      expect([r.status, r.headers.get("Cache-Control")]).toEqual([404, "no-store"]);
      expect(await r.text()).toContain("<title>DevPulse</title>");
    }
    const moved = await get(env({ "repo_alias": [{ name: "alpha" }] }), "/p/Alpha");
    expect([moved.status, moved.headers.get("Location")]).toEqual([301, "/p/alpha"]);
    expect(await route(new Request("https://h/p/alpha", { method: "POST" }), env({}), "/p/alpha")).toBeNull();
    expect(await route(new Request("https://h/x"), env({}), "/x")).toBeNull();
  });
  it("/week has its own title and preview, needs no database, and is cached 5 minutes", async () => {
    const r = await route(new Request("https://h/week"), env({}), "/week"), t = await r!.text();
    expect([r!.status, r!.headers.get("Cache-Control")]).toEqual([200, "public, max-age=0, s-maxage=300"]);
    expect(t).toContain("<title>This week · DevPulse</title>");
    expect(t).toContain('<link rel="canonical" href="https://h/week">');
    expect(await (await route(new Request("https://h/week", { method: "HEAD" }), env({}), "/week"))!.text()).toBe("");
  });
  it("/year has its own title and preview, and needs no database", async () => {
    const r = await route(new Request("https://h/year"), env({}), "/year"), t = await r!.text();
    expect(t).toContain("<title>The year in code · DevPulse</title>");
    expect(t).toContain('<link rel="canonical" href="https://h/year">');
  });
});
