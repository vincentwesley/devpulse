#!/usr/bin/env bash
# Upgrade check (Inbox 328): the live version (master) fills a throwaway local D1 with three days of cron work, then this
# checkout's migrations are applied twice and this version runs a day on the same database. Nothing touches the real database.
# Run from the repo root: bash scripts/upgrade-check.sh   (needs node_modules; uses wrangler's local D1 only)
set -euo pipefail
export WRANGLER_SEND_METRICS=false CI=1
root="$(pwd)"
work="$(mktemp -d /tmp/devpulse-upgrade.XXXXXX)"
git fetch -q origin master
git worktree add -q --detach "$work/master" origin/master
trap 'git -C "$root" worktree remove --force "$work/master"' EXIT
ln -s "$root/node_modules" "$work/master/node_modules"
cp "$root/tests/bench/upgrade.check.ts" "$root/tests/bench/cron-seed.ts" "$root/tests/bench/vitest.config.ts" "$work/master/tests/bench/"

echo "1. master's migrations, then three days of master's cron"
(cd "$work/master" && npx wrangler d1 migrations apply devpulse --local --persist-to "$work/state" >/dev/null)
(cd "$work/master" && UP_PHASE=seed UP_STATE="$work/state" npx vitest run --config tests/bench/vitest.config.ts tests/bench/upgrade.check.ts)

echo "2. this version's migrations, twice (the second run must apply nothing)"
npx wrangler d1 migrations apply devpulse --local --persist-to "$work/state" >/dev/null
again="$(npx wrangler d1 migrations apply devpulse --local --persist-to "$work/state" 2>&1)"
grep -q "No migrations to apply" <<<"$again" || { echo "second migrations run applied something:"; echo "$again"; exit 1; }

echo "3. a day of this version's cron on the same database, then every public route"
UP_PHASE=upgrade UP_STATE="$work/state" npx vitest run --config tests/bench/vitest.config.ts tests/bench/upgrade.check.ts
echo "Upgrade check passed."
