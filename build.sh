#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
out="${1:-$PWD/dist}"
stage="$(mktemp -d "${TMPDIR:-/tmp}/studio-tool.XXXXXXXX")"
trap 'rm -rf "$stage"' EXIT
name='Social Media Operations'
trial=""
if [[ "${2:-}" == "--trial" ]]; then
  trial="${3:-}"
  if [[ ! "$trial" =~ ^[1-9][0-9]*$ ]]; then
    echo 'Usage: build.sh OUTPUT_DIR --trial BETA_NUMBER' >&2
    exit 2
  fi
  name="$name Beta $trial"
fi
app="$stage/$name.app"
resources="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$resources" "$out"
cp Info.plist "$app/Contents/Info.plist"
if [[ -n "$trial" ]]; then
  plist="$app/Contents/Info.plist"
  /usr/libexec/PlistBuddy -c "Add :StudioBetaNumber string $trial" "$plist"
  /usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier local.studio.private.media.beta.$trial" "$plist"
  /usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName 自媒体运营 Beta $trial" "$plist"
  /usr/libexec/PlistBuddy -c "Set :CFBundleName 自媒体运营 Beta $trial" "$plist"
fi
shopt -s nullglob
for file in *.js provider_paint.py vectorize.py Assets/*; do cp "$file" "$resources/"; done
/usr/bin/python3 -B package-automation.py "$resources"
swiftc -parse-as-library -swift-version 6 -O -target "$(uname -m)-apple-macosx13.0" \
  -module-cache-path "$stage/ModuleCache" Sources/*.swift -o "$app/Contents/MacOS/Tool"
signing_sha1="${STUDIO_TIME_ZONE_SIGNING_SHA1:-}"
if [[ ! "$signing_sha1" =~ ^[0-9A-Fa-f]{40}$ ]]; then
  echo 'Set STUDIO_TIME_ZONE_SIGNING_SHA1 to a code-signing certificate fingerprint.' >&2
  exit 2
fi
app_id=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist")
# A new signing identity needs a fresh service label. An identity reused on later
# builds retains its label and existing macOS approval.
helper_id="$app_id.timezone.v3.$(printf '%s' "${signing_sha1:0:12}" | tr '[:upper:]' '[:lower:]')"
client_requirement="identifier \"$app_id\" and certificate leaf = H\"$signing_sha1\""
helper_requirement="identifier \"$helper_id\" and certificate leaf = H\"$signing_sha1\""
helper="$app/Contents/MacOS/TimeZoneHelper"
mkdir -p "$app/Contents/Library/LaunchDaemons"
cat > "$app/Contents/Library/LaunchDaemons/$helper_id.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$helper_id</string>
  <key>BundleProgram</key><string>Contents/MacOS/TimeZoneHelper</string>
  <key>AssociatedBundleIdentifiers</key><array><string>$app_id</string></array>
  <key>MachServices</key><dict><key>$helper_id</key><true/></dict>
</dict></plist>
PLIST
cat > "$stage/app.entitlements" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>com.apple.security.automation.apple-events</key><true/>
</dict></plist>
PLIST
/usr/bin/plutil -insert StudioTimeZoneHelperRequirement -string "$helper_requirement" "$app/Contents/Info.plist"
/usr/bin/plutil -insert StudioTimeZoneHelperIdentifier -string "$helper_id" "$app/Contents/Info.plist"
client_requirement_literal="${client_requirement//\"/\\\"}"
clang -fobjc-arc -fblocks -Wall -Wextra -Werror -O2 -mmacosx-version-min=13.0 \
  "-DSTUDIO_ZONE_HELPER_ID=\"$helper_id\"" \
  "-DSTUDIO_ZONE_CLIENT_REQUIREMENT=\"$client_requirement_literal\"" \
  Helper/TimeZoneHelper.m -o "$helper"
sign=(codesign --force --options runtime --timestamp=none --sign "$signing_sha1")
if [[ -n "${STUDIO_TIME_ZONE_SIGNING_KEYCHAIN:-}" ]]; then
  sign+=(--keychain "$STUDIO_TIME_ZONE_SIGNING_KEYCHAIN")
fi
"${sign[@]}" --identifier "$helper_id" "$helper"
"${sign[@]}" --entitlements "$stage/app.entitlements" "$app"
codesign --verify --deep --strict "$app"
codesign --verify --strict -R "=$client_requirement" "$app"
codesign --verify --strict -R "=$helper_requirement" "$helper"
version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' Info.plist)
ditto -c -k --keepParent "$app" "$out/${name// /-}-$version-macOS-$(uname -m).zip"
