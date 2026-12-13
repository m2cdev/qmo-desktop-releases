#!/bin/bash
# Focuses TextEdit (another app) and presses Cmd+Option+K at OS level through System Events, then reports the
# front app and the TCC grants the runner image has. Used by native-check.yml phase 2.
open -a TextEdit; sleep 4
# Activate only: "make new document" waits on TextEdit's first-launch Open panel and times out (-1712).
osascript -e 'with timeout of 15 seconds' -e 'tell application "TextEdit" to activate' -e 'end timeout' 2>&1; echo "activate exit=$?"
sleep 1
echo "front app: $(osascript -e 'tell application "System Events" to get name of first application process whose frontmost is true' 2>&1)"
osascript -e 'tell application "System Events" to keystroke "k" using {command down, option down}' 2>&1; echo "keystroke exit=$?"
echo "TCC grants (system db, Accessibility / ScreenCapture / PostEvent):"
sudo sqlite3 "/Library/Application Support/com.apple.TCC/TCC.db" "select service, client, auth_value from access where service in ('kTCCServiceAccessibility','kTCCServiceScreenCapture','kTCCServicePostEvent')" 2>&1 | head -40
