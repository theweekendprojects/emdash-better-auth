#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FIXTURE="$ROOT/fixtures/consumer-site"

cd "$ROOT"
pnpm run build:css
pnpm --dir "$FIXTURE" install --frozen-lockfile
pnpm --dir "$FIXTURE" run typecheck
pnpm --dir "$FIXTURE" run build
