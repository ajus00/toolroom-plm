#!/usr/bin/env bash
# Build the web app and wrap it in the desktop program for five systems, into ../dist/release.
set -euo pipefail
cd "$(dirname "$0")"
V=$(node -p "require('../project.json').version")
if [ "${SKIP_WEB:-0}" != "1" ]; then (cd ../web && npm ci --no-audit --no-fund && npm run build); fi
rm -rf web && mkdir web && cp -r ../web/dist/. web/
# the demo data and the PDF reader's bundled fonts are kept; source maps are not shipped
find web -name '*.map' -delete
OUT=../dist/release
mkdir -p "$OUT"
LD="-s -w -X main.version=$V"
export CGO_ENABLED=0
GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "$LD -H windowsgui" -o "$OUT/ToolroomPLM-windows-x64.exe" .
GOOS=windows GOARCH=arm64 go build -trimpath -ldflags "$LD -H windowsgui" -o "$OUT/ToolroomPLM-windows-arm64.exe" .
GOOS=darwin  GOARCH=arm64 go build -trimpath -ldflags "$LD" -o "$OUT/ToolroomPLM-macos-arm64" .
GOOS=darwin  GOARCH=amd64 go build -trimpath -ldflags "$LD" -o "$OUT/ToolroomPLM-macos-x64" .
GOOS=linux   GOARCH=amd64 go build -trimpath -ldflags "$LD" -o "$OUT/ToolroomPLM-linux-x64" .
ls -la "$OUT"
