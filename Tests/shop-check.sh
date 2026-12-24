#!/bin/bash
set -eu
tool="${2:-$PWD/Social Media Operations.app/Contents/MacOS/Tool}"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp "$1/main-001.png" "$tmp/main-001.png"
printf '标题：样稿\r\n正文：第一段\r\n\r\n第二段\r\n#品牌 #测试 #测试\r\n\r\n图片为 AI 视觉演绎\r\n' >"$tmp/note.txt"
result=$("$tool" --check-shop "$tmp")
[[ "$result" == *$'图片为 AI 视觉演绎\n\n#品牌 #测试' ]]
cp "$tmp/main-001.png" "$tmp/main-003.png"
if "$tool" --check-shop "$tmp"; then exit 1; fi
mv "$tmp/main-003.png" "$tmp/main-1.png"
if "$tool" --check-shop "$tmp"; then exit 1; fi
rm "$tmp/main-1.png"
printf '正文\n测试' >"$tmp/note.txt"
if "$tool" --check-shop "$tmp"; then exit 1; fi
echo PASS
