# Security review: worker and web (25 Dec 2026)

Builder Inbox 324. Read as an attacker who controls everything a public repo can hold: `.devpulse.json`, README, `docs/next-session.md`, the repo name, description, Website field, topics, commit messages and authors, release tags, and the portfolio's RSS feed. Base: the one waiting draft (#43's branch). Method: the finecomb checklist (root-cause facets, input handling, output encoding, caching, data exposure), reading every route in `src/worker/routes/`, the parsers in `src/worker/lib/github-parse.ts`, the sync's writes in `src/worker/github.ts` and `prune.ts`, the outbound fetches (uptime, status pages, PageSpeed, RSS, covers) and every place `src/web/` turns stored text into the page. No live site, token or database was touched.

## Fixed (each with a test in `tests/unit/security-review.test.ts`)

| # | Finding | Impact | Fix |
| --- | --- | --- | --- |
| S1 | Cutting a tagline, description or commit headline short could leave half of an emoji. A lone half is not allowed in XML, so the `/card` image or `/feed.xml` would not open; in the feed's entry id `encodeURI` threw, and the whole feed answered 500. | Low: one odd character in a repo or RSS title takes the card or feed down until the text changes. | `wellFormed()` in `routes/badge.ts` replaces a lone half with U+FFFD; `xml()` and the feed id use it. |
| S2 | Characters that reorder or hide text (right-to-left overrides, isolates, zero-width marks) were accepted in a `.devpulse.json` tagline and link labels, and kept in GitHub descriptions, commit headlines and author names. | Low: text on the hub, card, badge, feed and link preview could read as other words than it holds (for example a link label that looks like another site). | `parseShowcase` drops a tagline or label that has one (as with control characters, never coerced); `plainText()` takes them out of GitHub's own text. |
| S3 | A non-https Website field (for example `javascript:`) was kept on the parsed repo when `.devpulse.json` named no site. Nothing stored or rendered it (`siteUrl` and the page's `link()` both check https), so this was defence in depth only. | None found. | `toRepo` keeps only an https address. |

## Checked, nothing to fix

- **Output encoding.** The web app builds every node with `textContent` and `setAttribute` (`el()` in `src/web/api.ts`); no `innerHTML` or string HTML anywhere in `src/web/`; links go through `link()`, which renders an `<a>` only for https. The page CSP adds Trusted Types (`require-trusted-types-for 'script'`), so a future `innerHTML` would fail closed. Server-side: `/p/:name` and `/week` rewrite each head tag whole with every value escaped (`injectMeta`); badges, cards and the feed escape every interpolated string (`xml()`); card colours must be `#rrggbb`.
- **Link schemes.** `.devpulse.json` links and site: https only, at most 300 characters, no control characters, no user name or password (`httpsUrl`). Dependencies: https only, at most 10. Stored rows are read back through the same checks (`extraFromRow`, `parseDeps`, `linksOf`).
- **Covers (`/img`).** The path must be a repo-relative png, jpeg, webp or gif with no `..`, `.` or leading `/` (`imagePath`); the address is built from `GITHUB_OWNER` and the stored repo, never the request; redirects are not followed; SVG is never served (a picture type allowlist on GitHub's answer); 2 MB cap; `Cross-Origin-Resource-Policy: same-origin`. A cover kept at the edge is served only while the project still shows it (`stillShown`).
- **Huge or nested files.** `.devpulse.json` over 8 KB is not parsed; README and notes are cut to 32 KB before reading and scanned with linear `indexOf` loops, not backtracking regular expressions; the README excerpt stops once full. JSON nesting inside 8 KB stays within the parser's limits.
- **Private repos.** Their files are never fetched; only counts and language bytes leave `mapRepos`; the existing tests prove no private name, message, address or topic reaches D1. A repo that turns private, is archived, scrapped or hidden leaves `projects` at the next sync, and every table keyed by repo is pruned with it (commits, languages, code frequency, aliases; uptime history after 7 days). Cached answers (`/api/*`, `/p/`, `/card/`, `/badge/`, `/feed.xml`) live at most 5 minutes after that.
- **Caching.** The edge cache keys on the path only (a query string can't force a D1 read), stores only `public` answers, and every 404 or error is `no-store`, so made-up names can't grow it. Nothing personal is cached: the hub holds no user data.
- **D1.** Every query is a prepared statement with bound values; table names in `prune.ts` and `github.ts` come from fixed lists in the code. Batches keep the statement count constant however many projects there are.
- **Abuse.** All API routes except cached covers go through the per-IP rate limiter (fails open on a limiter outage, by design, so the hub stays up). Outbound fetches have a 10 s timeout and bounded reads; uptime checks don't follow redirects.
- **`/api/health`.** Public repo names only (gaps and files lists, in the hub's own words, never a file's text) and the token's expiry day. Never cached.
- **Unicode in names.** Repo names are limited to `[A-Za-z0-9._-]` (GitHub's own rule, and `NAME` on every route), so names can't carry look-alike letters.

## Not checked

- The live site and its Cloudflare settings (this session can't reach `*.workers.dev`, and Cloudflare is read only for the builder).
- The GitHub token's scopes: only Vin can see them (`docs/HOW-IT-UPDATES.md` says which ones it needs).
