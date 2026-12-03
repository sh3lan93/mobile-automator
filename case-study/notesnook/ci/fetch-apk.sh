#!/usr/bin/env bash
# Download the pinned Notesnook APK for one ABI and verify its SHA-256 (#374).
#
# Usage:
#   fetch-apk.sh <x86_64|arm64-v8a> <dest>
#
# The URL and the SHA-256 come from case-study/notesnook/app.env (the one
# source the workflow, the README and the guards share). app.env is parsed as
# KEY=value lines, never sourced, so nothing in it runs.
#
# Fails closed: on a checksum mismatch <dest> is deleted and the exit is 1.
#
# Environment:
#   CASE_APP_ENV  the app.env to read (default: ../app.env next to this script)
#
# Exit status: 0 with a verified <dest>; 1 on a download failure, a missing
# key or a checksum mismatch; 64 on bad usage.

set -euo pipefail

usage() {
  echo "usage: fetch-apk.sh <x86_64|arm64-v8a> <dest>" >&2
  exit 64
}

[ "$#" -eq 2 ] || usage
abi="$1"
dest="$2"
case "$abi" in
  x86_64) suffix=X86_64 ;;
  arm64-v8a) suffix=ARM64_V8A ;;
  *) usage ;;
esac

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
app_env="${CASE_APP_ENV:-$here/../app.env}"

# The value of KEY in app.env: the first `KEY=value` line, comments ignored.
value_of() {
  local key="$1" line
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      "$key="*) printf '%s\n' "${line#"$key="}"; return 0 ;;
    esac
  done < "$app_env"
  echo "fetch-apk.sh: $key is not set in $app_env" >&2
  return 1
}

url="$(value_of "APK_URL_$suffix")"
want="$(value_of "APK_SHA256_$suffix")"

if command -v sha256sum >/dev/null 2>&1; then
  sha256() { sha256sum "$1" | cut -d' ' -f1; }
elif command -v shasum >/dev/null 2>&1; then
  sha256() { shasum -a 256 "$1" | cut -d' ' -f1; }
else
  echo "fetch-apk.sh: needs sha256sum or shasum" >&2
  exit 1
fi

mkdir -p "$(dirname "$dest")"
curl -fsSL -o "$dest" "$url" || { rm -f "$dest"; echo "fetch-apk.sh: download failed: $url" >&2; exit 1; }

got="$(sha256 "$dest")"
if [ "$got" != "$want" ]; then
  rm -f "$dest"
  echo "::error title=APK checksum mismatch::$url: expected $want got $got" >&2
  exit 1
fi

echo "fetch-apk.sh: $dest verified ($got)"
