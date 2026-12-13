#!/usr/bin/env bash
# Run this site's own tests before it is built and deployed; any failure stops the deploy.
#   package.json with a "test" script: npm test (after npm ci when package-lock.json is there)
#   else tests/*.test.mjs (or .test.js): node --test on them
#   else nothing to run.
# Seeded by SovereignWebsite__IaC; called by .github/workflows/pages.yml and tools/check.sh.
# cl-1.google.dev's review of Site__Template__Health-Check (V1, medium), via cl-1.google.conductor, 12 Dec 2026;
# Dinis, 13 Dec 2026, in cl-1.infra's session: "yes to 2 and 3".
set -euo pipefail
cd "$(dirname "$0")/../.."
if [ -f package.json ] && node -e 'process.exit(require("./package.json").scripts?.test ? 0 : 1)'; then
  [ -f package-lock.json ] && npm ci --no-audit --no-fund --loglevel=error
  npm test
  exit 0
fi
shopt -s nullglob
files=(tests/*.test.mjs tests/*.test.js)
if [ ${#files[@]} -eq 0 ]; then echo "No tests in this site (tests/*.test.mjs)."; exit 0; fi
node --test "${files[@]}"
