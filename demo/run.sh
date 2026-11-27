#!/usr/bin/env bash
# One-command offline demo. No network, no keys, no chain writes.
set -euo pipefail
cd "$(dirname "$0")/.."
exec node src/demo.mjs "$@"
