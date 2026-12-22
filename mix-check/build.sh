#!/usr/bin/env bash
# Puts the app's built mixer and a page with the app's exact security policy (from src/renderer/index.html) in $1.
set -euo pipefail
out="$1"; mkdir -p "$out"
cp app/src/renderer/public/qmo-mix-worklet.js "$out/"
cp check/mix-check/check.js "$out/"
csp=$(node -e 'const s=require("fs").readFileSync("app/src/renderer/index.html","utf8");const m=s.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/);if(!m)process.exit(1);process.stdout.write(m[1])')
printf '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="%s"><title>mix</title><script src="./check.js"></script>\n' "$csp" > "$out/check.html"
echo "policy: $csp"
