#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
mkdir -p .build
sed '/static func call/,$d' Sources/Stock.swift > .build/ArchiveCheck.swift
cat >>.build/ArchiveCheck.swift <<'SWIFT'
}
let id = CommandLine.arguments[2]
let url = "https://detail.1688.com/offer/\(id).html?spm=test"
precondition(Stock.offer(url) == id)
for bad in ["http://detail.1688.com/offer/1.html",url.replacingOccurrences(of:"1688.com",with:"1688.com.example.org"),"https://a@detail.1688.com/offer/1.html","https://detail.1688.com/offer/1xhtml"] { precondition(Stock.offer(bad) == nil) }
let file = URL(fileURLWithPath:CommandLine.arguments[1])
precondition(Stock.valid(file,id))
precondition(!Stock.valid(file,"123"))
precondition(!Stock.valid(URL(fileURLWithPath:"Info.plist"),id))
print("Archive and URL tests passed")
SWIFT
swift -module-cache-path .build/cache .build/ArchiveCheck.swift "$1" "$2"
