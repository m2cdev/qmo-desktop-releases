#!/bin/bash
# Update check (test, not shipped): installs the RELEASED Qmo for this Mac's architecture, points it at a local feed
# that offers 99.0.0 (the same released zip), and checks the native "Restart to update" dialog:
#   1. it appears once the download finished (window list + screenshot)
#   2. Later (Escape) closes it and Qmo keeps running
#   3. after a relaunch it appears again; Restart to update (Return) quits Qmo, swaps the app bundle and reopens it
# usage: mac.sh <out dir>   env: VERSION, ARCH (arm64 | x64), REPO
set -u
OUT="$1"; mkdir -p "$OUT"
FAIL=0
log() { echo "[$(date +%T)] $*" | tee -a "$OUT/log.txt"; }
ok() { log "PASS $*"; }
bad() { log "FAIL $*"; FAIL=1; }
shot() { screencapture -x "$OUT/$1.png" && log "screenshot $1.png"; }
wins() { osascript -e 'tell application "System Events" to get {name, subrole, position, size} of every window of process "Qmo"' 2>&1; }
# The update dialog is the window holding the Later button (Qmo also has a small 64x64 AXDialog helper window).
dialog_up() { [ "$(osascript -e 'tell application "System Events" to tell process "Qmo"
  repeat with w in windows
    if exists button "Later" of w then return "yes"
  end repeat
  return "no"
end tell' 2>/dev/null)" = "yes" ]; }
qpids() { pgrep -f "Qmo.app/Contents/MacOS/Qmo$" | tr '\n' ' '; }

BASE="https://github.com/$REPO/releases/download/v$VERSION"
ZIP="Qmo-$VERSION-mac-$ARCH.zip"
curl -fsSL -o "$RUNNER_TEMP/$ZIP" "$BASE/$ZIP" || { bad "download $ZIP"; exit 1; }
SIZE=$(stat -f %z "$RUNNER_TEMP/$ZIP")
mkdir -p "$HOME/Applications"; rm -rf "$HOME/Applications/Qmo.app"
ditto -x -k "$RUNNER_TEMP/$ZIP" "$HOME/Applications"
APP="$HOME/Applications/Qmo.app"
log "machine $(uname -m), installed Qmo $(defaults read "$APP/Contents/Info.plist" CFBundleShortVersionString), binary $(lipo -archs "$APP/Contents/MacOS/Qmo"), zip $SIZE bytes"

mkdir -p "$RUNNER_TEMP/feed"
cat > "$RUNNER_TEMP/feed/latest.json" <<EOF
{"version":"99.0.0","notes":"Update check on a real runner.","mac":{"arm64":"$BASE/Qmo-$VERSION-mac-arm64.zip","x64":"$BASE/Qmo-$VERSION-mac-x64.zip"},"win":{"x64":"$BASE/Qmo-$VERSION-win-x64-setup.exe"}}
EOF
(cd "$RUNNER_TEMP/feed" && nohup python3 -m http.server 8765 --bind 127.0.0.1 >/dev/null 2>&1 &)
sleep 2
curl -fsS http://127.0.0.1:8765/latest.json >/dev/null && log "feed up" || bad "feed"

T="${TMPDIR:-/tmp}"
launch() { rm -rf "$T"/qmo-update-*; QMO_RELEASES_URL=http://127.0.0.1:8765/latest.json nohup "$APP/Contents/MacOS/Qmo" >>"$OUT/app.log" 2>&1 & PID=$!; log "launched pid $PID"; }
wait_download() {
  for i in $(seq 1 180); do
    F=$(ls "$T"/qmo-update-*/"$ZIP" 2>/dev/null | head -1)
    if [ -n "$F" ] && [ "$(stat -f %z "$F")" = "$SIZE" ]; then log "downloaded after ${i}s: $F"; return 0; fi
    sleep 1
  done
  return 1
}
wait_dialog() { for i in $(seq 1 40); do dialog_up && { log "dialog after ${i}s"; return 0; }; sleep 1; done; return 1; }

# ── 1. The dialog appears
launch
wait_download || bad "update downloaded"
if wait_dialog; then ok "native dialog shown"; else bad "native dialog shown"; fi
log "windows: $(wins)"
log "frontmost: $(osascript -e 'tell application "System Events" to get name of first application process whose frontmost is true' 2>&1)"
shot 1-dialog
# ── 2. Later
osascript -e 'tell application "System Events" to set frontmost of process "Qmo" to true' -e 'tell application "System Events" to key code 53' 2>&1 | tee -a "$OUT/log.txt"
sleep 3
log "windows after Later: $(wins)"
if dialog_up; then bad "Later closes the dialog"; else ok "Later closes the dialog"; fi
if kill -0 "$PID" 2>/dev/null; then ok "Qmo keeps running after Later"; else bad "Qmo keeps running after Later"; fi
shot 2-after-later
sleep 12
if dialog_up; then bad "Later is not asked again right away"; else ok "Later is not asked again right away (12 s)"; fi

# ── 3. Relaunch, Restart to update
kill "$PID"; sleep 3; pkill -f "Qmo.app/Contents/MacOS/Qmo" ; sleep 1
INODE0=$(stat -f %i "$APP/Contents/Info.plist")
launch
OLD=$PID
wait_download || bad "update downloaded (relaunch)"
if wait_dialog; then ok "dialog shown again after relaunch"; else bad "dialog shown again after relaunch"; fi
shot 3-dialog-again
osascript -e 'tell application "System Events" to set frontmost of process "Qmo" to true' -e 'tell application "System Events" to key code 36' 2>&1 | tee -a "$OUT/log.txt"
for i in $(seq 1 30); do kill -0 "$OLD" 2>/dev/null || break; sleep 1; done
if kill -0 "$OLD" 2>/dev/null; then bad "Restart to update quits Qmo"; else ok "Restart to update quits Qmo (${i}s)"; fi
NEW=""
for i in $(seq 1 60); do NEW=$(pgrep -f "Qmo.app/Contents/MacOS/Qmo$" | grep -v "^$OLD$" | head -1); [ -n "$NEW" ] && break; sleep 1; done
if [ -n "$NEW" ]; then ok "Qmo reopened on its own (pid $NEW, ${i}s)"; else bad "Qmo reopened on its own"; fi
INODE1=$(stat -f %i "$APP/Contents/Info.plist" 2>/dev/null || echo missing)
if [ "$INODE1" != "$INODE0" ] && [ "$INODE1" != "missing" ]; then ok "app bundle replaced (Info.plist inode $INODE0 -> $INODE1)"; else bad "app bundle replaced ($INODE0 -> $INODE1)"; fi
[ -e "$APP.old" ] && bad "old bundle left behind" || ok "no Qmo.app.old left"
log "reopened Qmo $(defaults read "$APP/Contents/Info.plist" CFBundleShortVersionString 2>&1), process: $(ps -o pid,command -p "$NEW" 2>/dev/null | tail -1)"
sleep 8
shot 4-reopened
log "windows after reopen: $(wins)"
pkill -f "Qmo.app/Contents/MacOS/Qmo"
exit $FAIL
