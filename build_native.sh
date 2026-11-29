#!/usr/bin/env bash
# Thin wrapper so callers at repo root still work. Real logic lives in scripts/build_native.sh.
exec "$(dirname "$0")/scripts/build_native.sh" "$@"
