# Hub stage coverage

Which public repos the hub lists can show a stage, read from the `## Status` block in each repo's progress notes on its default branch.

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
