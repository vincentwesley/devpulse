-- Additive only: project stage from each repo's docs/next-session.md `## Status` block (public repos only; never written for private ones).
ALTER TABLE projects ADD COLUMN stage TEXT;         -- Next | Planning | Building | In review | Shipped | Paused (Scrapped repos are not kept)
ALTER TABLE projects ADD COLUMN stage_updated TEXT; -- YYYY-MM-DD from the block's `Updated:` line
