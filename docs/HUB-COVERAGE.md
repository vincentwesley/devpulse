# Hub stage coverage

Which public repos the hub lists can show a stage, read from the `## Status` block in each repo's progress notes on its default branch.

## Recheck on 23 Dec 2026 (live hub, round 6)

Method: the live `/api/health`, `/api/projects` and the Cloudflare Pages project list (read only), plus each repo's README links opened in a browser.

- Health: ok, 21 listed, the same 6 without a stage (table below). Two of its numbers were wrong and are fixed on this branch: the hub's own uptime (shown down since 14 Dec) and the `psi` job (ok, though no Lighthouse score was ever stored).
- Line counts: glass-compiler, little-sql, safe-regex and sdf-forge showed 1 line and raftkeep 15, because GitHub answered 202 on the day of a push and only never-counted repos were retried. Fixed on this branch; the counts correct themselves within a day of the deploy.
- Live link: editelier.pages.dev is live with no link on the hub: editelier #16 adds `showcase.site`. circuit-and-cpu-sim #13 and raftkeep #7 do the same for theirs. lenia-atlas stays as it is (Vin: leave it). little-sql and squeeze link a GitHub Pages site from their README, but GitHub Pages is off in both (404), so the hub is right to show none (Vin Steps 42 and 44 turn them on).
- Cover: editelier stays without one on purpose: every Editelier picture shows Netflix's Chimera footage (CC BY 4.0), and a hub card has no place for its credit line. (The 22 Dec note below named editelier #15 for a cover; #15 is the site deploy workflow.) Since 31 Dec it shows a drawn cover (its name over its last weeks of work, `src/web/art.ts`) instead of one letter.

## Recheck on 22 Dec 2026 (live hub, after the 22 Dec deploy)

Method: the live `/api/health` at 10:55 PM SGT, plus a fresh read of every listed repo's default branch and open PR heads (`.devpulse.json`, `docs/next-session.md` or `docs/prompts/next-session.md`, `README.md`) through this repo's own `parseStage`, `parseShowcase` and `readmeExcerpt`. Live sites from the Cloudflare Pages project list (read only). Nothing private was read.

- Listed: 21 repos (not capped). Hidden on purpose: DueReminder, access-ease, sg-rail (`HIDDEN_REPOS`) and the profile README repo.
- Blurb: 21 of 21 (`gaps.noBlurb` empty).
- Stage: 15 of 21 (was 3 on 21 Dec). `gaps.staleStage` empty.
- Cover picture: 10 of 21 on default branches. With this branch's README fallback, 15 (black-hole, safe-regex, sdf-forge, squeeze and tldr-panel take their README's first picture). Each of those five README pictures was checked on 23 Dec: the file is in the repo and under the 2 MB cap of `/img/`. Still none: MetaLensVGC and sg-time-machine (no picture in the README), clearslip (being unpublished), and three that wait on a draft: editelier #15, koi-pond #7 and raftkeep #7 (a 1280 px shot of raftkeep.pages.dev).
- Live link: 9 repos have a GitHub Website field. 4 more are live on Cloudflare Pages with no Website field, so the hub showed no link and never checked them: raftkeep, lenia-atlas, circuit-and-cpu-sim, editelier. From this branch on, a repo can name its site in `.devpulse.json` `showcase.site` (README, "Project showcase").

| Repo | Stage on main | What closes the gap |
|---|---|---|
| black-hole | none | docs PR #11 (Shipped, cover) |
| clearslip | none | #4 carries a Status block (In review); no `.devpulse.json` anywhere |
| safe-regex | none | docs PR #8 (Shipped, cover) |
| sdf-forge | none | docs PR #22 (Shipped, cover) |
| sg-time-machine | none | #21 carries a Status block (Shipped); no `.devpulse.json` anywhere |
| squeeze | none | docs PR #13 (In review, cover) |
| tldr-panel | In review (2026-12-11) | cover waits in docs PR #13 |
| MetaLensVGC, editelier, koi-pond, raftkeep | yes | covers wait in editelier #15, koi-pond #7 and raftkeep #7; MetaLensVGC has none yet (a shot of its live page would do) |

Stage against the tracker's Status column (Vin's Projects): every listed repo matches except DevPulse and MossPDF (tracker Shipped, notes In review) and Circuit & CPU Sim (tracker Building, notes In review). The notes say In review whenever a PR waits on Vin, even for a live project; that is the repos' convention, so it was left as is.

The 21 Dec audit below is kept as it was.

## 21 Dec audit

Audit date: 2026-12-21. Method: GitHub search listed the 25 public repos of `vincentwesley`. The audit read `docs/next-session.md`, and `docs/prompts/next-session.md` where the first file is missing, from each repo's default branch. Each file went through this branch's `parseStage` and `isEligible`, the code the sync runs. Every branch of every public repo was also scanned for Status blocks, to find formats the parser missed. Nothing private was read.

## Summary

- Listed on the hub: 21 repos. With this branch, 3 give a stage (14%). Before this branch, 2 did.
- 10 listed repos have notes on the default branch, but the notes have no `## Status` block yet.
- 8 listed repos have no progress notes on the default branch at all.
- 10 of those 18 already have a Status block on an unmerged branch. Their stage shows once that branch is merged. Nothing changes on the hub side for them.
- 4 public repos are not listed: DueReminder, access-ease and sg-rail are in `HIDDEN_REPOS`, and vincentwesley is the profile README repo.

## Listed repos

| Repo | Notes file on the default branch | Stage | Updated | Why no stage |
|---|---|---|---|---|
| devpulse | docs/next-session.md | In review | 2026-12-18 | |
| MetaLensVGC | docs/prompts/next-session.md | Shipped | 2026-12-19 | Read since this branch (the second notes path) |
| tldr-panel | docs/next-session.md | In review | 2026-12-11 | |
| black-hole | docs/next-session.md | none | none | No Status block on any branch |
| bus-board | docs/next-session.md | none | none | Block only on unmerged branches (readme-demo, unsaved-guard) |
| clearslip | docs/next-session.md | none | none | Block only on an unmerged branch (personal-youtube-fix) |
| earth-through-time | docs/next-session.md | none | none | Block only on unmerged branches |
| editelier | docs/next-session.md | none | none | No Status block on any branch |
| glass-compiler | docs/next-session.md | none | none | No Status block on any branch |
| koi-pond | docs/next-session.md | none | none | No Status block on any branch |
| llm-microscope | docs/next-session.md | none | none | Block only on unmerged branches |
| mosspdf | docs/next-session.md | none | none | Block only on unmerged branches (one of them has two blocks, now handled) |
| sg-time-machine | docs/next-session.md | none | none | No Status block on any branch |
| circuit-and-cpu-sim | none | none | none | Default branch holds the starter templates only; block on unmerged branches |
| lenia-atlas | none | none | none | Default branch holds the starter templates only; block on unmerged branches |
| little-sql | none | none | none | Block only on unmerged branches |
| raftkeep | none | none | none | Block only on unmerged branches |
| safe-regex | none | none | none | No notes file on any branch; CLAUDE.md already has the rule |
| sdf-forge | none | none | none | No notes file on any branch; CLAUDE.md already has the rule |
| squeeze | none | none | none | No notes file on any branch; CLAUDE.md already has the rule |
| tiny-gpt-lab | none | none | none | Default branch holds the starter templates only; block on the MVP branch (two new formats, now handled) |

## Formats found and what the parser does now

Across all branches, 84 Status blocks were found. Almost all use the standard five lines. These are the ones the parser missed before this branch, each now covered by a unit test in `tests/unit/stage.test.ts` ("parseStage on real formats"):

1. **Notes at `docs/prompts/next-session.md`** (MetaLensVGC, whose CLAUDE.md names that path). The sync now asks for that path in the separate files call, only for repos with no `docs/next-session.md`. That call never fails the sync. Its text is dropped when GitHub reports it over `NOTES_MAX_BYTES` (32 KB). The light repo list query is unchanged, so the number of GitHub calls per sync stays the same.
2. **Two Status blocks in one file** (mosspdf, IFC branch: a merge kept both sides). The block that has a stage and the latest `Updated` date wins, and the first block wins a tie. Before, the first block always won, which was wrong whenever a merge put the older block on top.
3. **`Updated: 18 Dec 2026`** (tiny-gpt-lab MVP branch). Day, month name and year now parse to `2026-12-18`. Impossible dates are still dropped.
4. **`Status: MVP built, waiting on Vin to merge the draft PR ...`** (tiny-gpt-lab MVP branch). A Status line that starts with no stage word but says it waits on a merge or review now reads as In review. An opening stage word still wins, and anything else stays empty rather than guessed.

## How to raise coverage (repo side, not hub code)

- Merging the open session PRs in the 10 repos above brings their blocks to the default branch.
- black-hole, editelier, glass-compiler, koi-pond and sg-time-machine need a `## Status` block added at the top of their `docs/next-session.md`, five lines as their CLAUDE.md asks. safe-regex, sdf-forge and squeeze need the file itself. Each repo's next session should add it.
- `/api/health` `gaps.noStage` lists the same repos live, so this list can be checked again there after a sync.
