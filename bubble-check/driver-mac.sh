#!/bin/bash
# OS input + capture for bubble-check on macOS, run by the workflow shell (it holds the PostEvent and ScreenCapture
# grants; the Electron harness does not). The harness writes CMD/NNN.cmd ("key coach", "click X Y", ...); this
# runs it and writes CMD/NNN.done with what happened. Stops when CMD/stop appears.
CMD="$1"; IN="$2"; mkdir -p "$CMD"; rec=""
while [ ! -f "$CMD/stop" ]; do
  for f in "$CMD"/*.cmd; do
    [ -f "$f" ] || continue
    read -r verb a1 a2 a3 a4 < "$f"
    case "$verb" in
      key)
        case "$a1" in
          coach) out=$(osascript -e 'tell application "System Events" to keystroke "q" using {control down, shift down}' 2>&1) ;;
          alt) out=$(osascript -e 'tell application "System Events" to keystroke "k" using {command down, option down}' 2>&1) ;;
          esc) out=$(osascript -e 'tell application "System Events" to key code 53' 2>&1) ;;
        esac ;;
      click|rclick) out=$("$IN" "$verb" "$a1" "$a2" 2>&1) ;;
      drag) out=$("$IN" drag "$a1" "$a2" "$a3" "$a4" 2>&1) ;;
      shot) out=$(screencapture -x -m "$a1" 2>&1) ;;
      rec-start) screencapture -V "$a1" -k -x "$a2" > "$CMD/rec.log" 2>&1 & rec=$!; out="recording pid $rec" ;;
      rec-wait) [ -n "$rec" ] && wait "$rec"; out="recording done exit=$? $(ls -la "$a1" 2>&1)" ;;
      zoom-join) out=$(osascript "$(dirname "$0")/zoom-mac.applescript" join "$ZOOMMTG" 2>&1) ;;
      zoom-full) out=$(osascript "$(dirname "$0")/zoom-mac.applescript" full 2>&1) ;;
      zoom-state) out=$(osascript "$(dirname "$0")/zoom-mac.applescript" state 2>&1) ;;
      zoom-leave) out=$(osascript -e 'tell application "zoom.us" to quit' 2>&1; echo "quit Zoom") ;;
      front) out=$(osascript -e 'tell application "System Events" to get name of first application process whose frontmost is true' 2>&1) ;;
      *) out="unknown verb $verb" ;;
    esac
    echo "$(date -u +%H:%M:%S) $verb $a1 $a2 $a3 $a4 -> $out" >> "$CMD/driver.log"
    printf '%s' "$out" > "${f%.cmd}.tmp"; mv "${f%.cmd}.tmp" "${f%.cmd}.done"; rm -f "$f"
  done
  sleep 0.1
done
