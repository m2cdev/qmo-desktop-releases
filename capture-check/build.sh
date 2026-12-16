#!/bin/bash
# Bundles the check from the app checkout next to it (../../app). Run from anywhere.
set -euo pipefail
D="$(cd "$(dirname "$0")" && pwd)"
cp "$D/../../app/src/renderer/public/qmo-mix-worklet.js" "$D/qmo-mix-worklet.js"
E="$D/../../app/node_modules/.bin/esbuild"
"$E" "$D/entry-main.ts" --bundle --platform=node --format=cjs --external:electron --outfile="$D/main.js" --log-level=warning
"$E" "$D/meet-main.ts" --bundle --platform=node --format=cjs --external:electron --outfile="$D/meet-main.js" --log-level=warning
"$E" "$D/entry-preload.ts" --bundle --platform=node --format=cjs --external:electron --outfile="$D/preload.js" --log-level=warning
"$E" "$D/entry-render.ts" --bundle --format=iife --outfile="$D/render.js" --log-level=warning
