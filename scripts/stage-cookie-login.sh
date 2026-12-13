#!/bin/bash
set -euo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
case "${2:-$(uname -m)}" in
  arm64) arch=arm64; target=arm64-apple-macos11.0 ;;
  x64|x86_64) arch=x64; target=x86_64-apple-macos10.15.4 ;;
  *) echo "Unsupported cookie login architecture" >&2; exit 1 ;;
esac
app="$1/sidecar/$arch/YaaglmCookieLogin.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$root/native/YaaglmCookieLogin-Info.plist" "$app/Contents/Info.plist"
printf 'APPL????' > "$app/Contents/PkgInfo"
swiftc -O -target "$target" \
  "$root/native/miyoushe-login.swift" \
  -framework Cocoa -framework WebKit \
  -o "$app/Contents/MacOS/yaaglm-cookie-login"
chmod 755 "$app/Contents/MacOS/yaaglm-cookie-login"
codesign --force --deep --sign - "$app"
