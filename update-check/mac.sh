#!/bin/bash
# Update check (test, not shipped): installs the RELEASED Qmo for this Mac's architecture, points it at a local feed
# that offers 99.0.0 (the same released zip), and checks the native update dialog (0.1.137+, Youssef 2026-12-18: one
# button "Update now", no What's new, no Later):
#   1. it appears once the download finished (window list + screenshot)
#   2. its only button is "Update now" and it has no What's new
#   3. Update now (Return) quits Qmo, swaps the app bundle and reopens it
# usage: mac.sh <out dir>   env: VERSION, ARCH (arm64 | x64), REPO
set -u
OUT="$1"; mkdir -p "$OUT"
FAIL=0
log() { echo "[$(date +%T)] $*" | tee -a "$OUT/log.txt"; }
ok() { log "PASS $*"; }
bad() { log "FAIL $*"; FAIL=1; }
shot() { screencapture -x "$OUT/$1.png" && log "screenshot $1.png"; }
wins() { osascript -e 'tell application "System Events" to get {name, subrole, position, size} of every window of process "Qmo"' 2>&1; }
# The update dialog is the window holding the Update now button (Qmo also has a small 64x64 AXDialog helper window).
dialog_up() { [ "$(osascript -e 'tell application "System Events" to tell process "Qmo"
  repeat with w in windows
    if exists button "Update now" of w then return "yes"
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
# ── 2. Only "Update now", no What's new
DLG=$(osascript -e 'tell application "System Events" to tell process "Qmo"
  repeat with w in windows
    if exists button "Update now" of w then
      set AppleScript'"'"'s text item delimiters to "|"
      return ((name of every button of w) as text) & " // " & ((value of every static text of w) as text)
    end if
  end repeat
  return ""
end tell' 2>&1)
log "dialog: $DLG"
BTNS="${DLG%% // *}"
if [ "$BTNS" = "Update now" ]; then ok "only button is Update now"; else bad "only button is Update now (got: $BTNS)"; fi
if echo "$DLG" | grep -qi "what.s new\|later"; then bad "no What's new / Later in the dialog"; else ok "no What's new / Later in the dialog"; fi

# ── 3. Update now
INODE0=$(stat -f %i "$APP/Contents/Info.plist")
OLD=$PID
osascript -e 'tell application "System Events" to set frontmost of process "Qmo" to true' -e 'tell application "System Events" to key code 36' 2>&1 | tee -a "$OUT/log.txt"
for i in $(seq 1 30); do kill -0 "$OLD" 2>/dev/null || break; sleep 1; done
if kill -0 "$OLD" 2>/dev/null; then bad "Update now quits Qmo"; else ok "Update now quits Qmo (${i}s)"; fi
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
