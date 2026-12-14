-- Real Zoom app on the macOS runner, for bubble-check's Zoom mode (Zoom's own test meeting from zoom.us/test, nobody
-- else on it). "join <zoommtg link>": starts Zoom, gets past its first-run prompts (install notice, local network,
-- camera/mic, video preview, join audio) and re-sends the join link until a "Zoom Meeting" window exists.
-- "full": that window full screen. "state": JSON of the front app and Zoom's windows.
on clickAny(pn, names)
	set did to ""
	tell application "System Events"
		try
			tell process pn
				repeat with w in windows
					repeat with bn in names
						try
							click (first button of w whose name is (bn as text))
							set did to did & "clicked " & bn & " in " & pn & "; "
						end try
						try
							click (first button of sheet 1 of w whose name is (bn as text))
							set did to did & "clicked " & bn & " (sheet) in " & pn & "; "
						end try
					end repeat
				end repeat
			end tell
		end try
	end tell
	return did
end clickAny

on zoomWindows()
	tell application "System Events"
		try
			set wn to name of every window of process "zoom.us"
			set AppleScript's text item delimiters to "|"
			return wn as text
		end try
	end tell
	return ""
end zoomWindows

on run argv
	set act to item 1 of argv
	if act is "join" then
		set link to item 2 of argv
		do shell script "open -a zoom.us"
		set logx to ""
		repeat with i from 1 to 30
			delay 3
			repeat with pn in {"UserNotificationCenter", "CoreServicesUIAgent", "SecurityAgent", "universalAccessAuthWarn"}
				set logx to logx & my clickAny(pn as text, {"Allow", "OK"})
			end repeat
			set logx to logx & my clickAny("zoom.us", {"Done", "Join", "Join with Computer Audio", "Join Audio by Computer", "Continue without audio or video", "Got it", "Allow"})
			set wn to my zoomWindows()
			if wn contains "Zoom Meeting" then return logx & "in meeting after " & (i * 3) & " s; windows: " & wn
			if i = 2 or i = 6 or i = 12 or i = 20 then
				do shell script "open " & quoted form of link
				set logx to logx & "sent join link at " & (i * 3) & " s (windows: " & wn & "); "
			end if
		end repeat
		return logx & "NOT in meeting after 90 s; windows: " & my zoomWindows()
	else if act is "full" then
		set pre to my clickAny("zoom.us", {"Join with Computer Audio", "Join Audio by Computer", "Continue without audio or video", "Got it"})
		tell application "zoom.us" to activate
		delay 1.5
		tell application "System Events" to tell process "zoom.us"
			try
				set value of attribute "AXFullScreen" of window "Zoom Meeting" to true
				return pre & "AXFullScreen set"
			on error e
				keystroke "f" using {command down, shift down}
				return pre & "cmd-shift-f sent: " & e
			end try
		end tell
	else if act is "state" then
		tell application "System Events"
			set fr to name of first application process whose frontmost is true
			set fs to false
			try
				set fs to value of attribute "AXFullScreen" of window "Zoom Meeting" of process "zoom.us"
			end try
		end tell
		set wn to my zoomWindows()
		return "{\"front\":\"" & fr & "\",\"windows\":\"" & wn & "\",\"inMeeting\":" & (wn contains "Zoom Meeting") & ",\"fullScreen\":" & fs & "}"
	end if
end run
