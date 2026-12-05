#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
out="${1:-$PWD/dist}"
stage="$(mktemp -d "${TMPDIR:-/tmp}/studio-tool.XXXXXXXX")"
trap 'rm -rf "$stage"' EXIT
name='Social Media Operations'
app="$stage/$name.app"
resources="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$resources" "$out"
cp Info.plist "$app/Contents/Info.plist"
shopt -s nullglob
for file in *.js *.py Assets/*; do cp "$file" "$resources/"; done
swiftc -parse-as-library -swift-version 6 -O -target "$(uname -m)-apple-macosx13.0" \
  -module-cache-path "$stage/ModuleCache" Sources/*.swift -o "$app/Contents/MacOS/Tool"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' Info.plist)
ditto -c -k --keepParent "$app" "$out/${name// /-}-$version-macOS-$(uname -m).zip"
