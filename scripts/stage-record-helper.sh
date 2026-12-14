#!/bin/bash
set -euo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
case "${2:-$(uname -m)}" in
  arm64) arch=arm64; target=arm64-apple-macos11.0 ;;
  x64|x86_64) arch=x64; target=x86_64-apple-macos10.15.4 ;;
  *) echo "Unsupported record helper architecture" >&2; exit 1 ;;
esac
out="$1/sidecar/$arch"
mkdir -p "$out"
swiftc -O -target "$target" \
  "$root/native/miyoushe-record.swift" \
  -framework Cocoa -framework WebKit \
  -o "$out/yaaglm-record"
chmod 755 "$out/yaaglm-record"
codesign --force --sign - "$out/yaaglm-record"
