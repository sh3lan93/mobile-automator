#!/usr/bin/env bash
set -euo pipefail

# Pack this checkout with `npm pack` and install the tarball into a fresh
# prefix, the way a user's `npm i` would. Prints the installed `glight` bin's
# absolute path on stdout and nothing else; npm's own output goes to stderr.
#
# The one pack-and-install in the repo (#404): scripts/pack-smoke.sh and both
# sample-app E2E legs call it, so what CI tests is always built the same way.
# mobilecli ships its binaries as optionalDependencies, so --ignore-scripts is
# safe. The tarball is deleted once installed.
#
# Usage: scripts/install-packed-glight.sh <prefix-dir>

if [ "$#" -ne 1 ] || [ -z "$1" ]; then
  echo "usage: $0 <prefix-dir>" >&2
  exit 64
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "$1"
PREFIX="$(cd "$1" && pwd)"

cd "$REPO_ROOT"
# `npm pack --silent` prints just the tarball filename.
TARBALL_PATH="$REPO_ROOT/$(npm pack --silent)"
trap 'rm -f "$TARBALL_PATH"' EXIT

# npm links the declared bins into <prefix>/node_modules/.bin/.
npm install "$TARBALL_PATH" --prefix "$PREFIX" --no-save --ignore-scripts >&2

GLIGHT="$PREFIX/node_modules/.bin/glight"
if [ ! -x "$GLIGHT" ]; then
  echo "FAIL: glight bin missing at $GLIGHT" >&2
  exit 1
fi
printf '%s\n' "$GLIGHT"
