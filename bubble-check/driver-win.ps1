# OS input + capture for bubble-check on Windows, run by the workflow shell: the harness writes CMD\NNN.cmd
# ("key coach", "click X Y", ... in physical pixels), this sends it with keybd_event / SetCursorPos + mouse_event
# and writes CMD\NNN.done. Stops when CMD\stop appears.
param([string]$Cmd)
$ErrorActionPreference = 'Continue'
New-Item -ItemType Directory -Force -Path $Cmd | Out-Null
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices;
public class I {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  public static string Rect(IntPtr h) { R r; GetWindowRect(h, out r); return r.L + "," + r.T + "," + r.Rt + "," + r.B; }
  public delegate bool EP(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EP f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static string Cls(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
  public static string Title(IntPtr h) { var s = new StringBuilder(256); GetWindowText(h, s, 256); return s.ToString(); }
  public static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
  // Visible top-level windows of the given processes, as handles.
  public static IntPtr[] Wins(uint[] pids) { var l = new System.Collections.Generic.List<IntPtr>(); EnumWindows((h, x) => { if (IsWindowVisible(h) && Array.IndexOf(pids, Pid(h)) >= 0) l.Add(h); return true; }, IntPtr.Zero); return l.ToArray(); }
  public static string Fg() { var s = new StringBuilder(256); GetWindowText(GetForegroundWindow(), s, 256); return s.ToString(); }
  public static void Keys(byte[] vks) { foreach (var v in vks) { keybd_event(v, 0, 0, UIntPtr.Zero); System.Threading.Thread.Sleep(30); } System.Threading.Thread.Sleep(60); for (int i = vks.Length - 1; i >= 0; i--) { keybd_event(vks[i], 0, 2, UIntPtr.Zero); System.Threading.Thread.Sleep(30); } }
}
'@
[I]::SetProcessDPIAware() | Out-Null
$rec = $null
# Zoom's windows: ConfMultiTabContentWndClass is its in-meeting window.
function ZoomHandles { $zp = [uint32[]]@(Get-Process -Name Zoom -ErrorAction SilentlyContinue | ForEach-Object { [uint32]$_.Id }); if ($zp.Count) { [I]::Wins($zp) } else { @() } }
function ZoomList { (@(ZoomHandles) | ForEach-Object { "$([I]::Cls($_))/'$([I]::Title($_))'@$([I]::Rect($_))" }) -join ' | ' }
function ZoomMeeting { @(ZoomHandles) | Where-Object { [I]::Cls($_) -eq 'ConfMultiTabContentWndClass' -or [I]::Title($_) -match '^Zoom Meeting' } | Select-Object -First 1 }
function Shot($file) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save($file, [System.Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $bmp.Dispose(); "$($b.Width)x$($b.Height)"
}
while (-not (Test-Path (Join-Path $Cmd 'stop'))) {
  foreach ($f in (Get-ChildItem -Path $Cmd -Filter '*.cmd' | Sort-Object Name)) {
    $parts = (Get-Content $f.FullName -Raw).Trim() -split '\s+'
    $verb = $parts[0]; $out = ''
    try {
      switch ($verb) {
        'key' {
          switch ($parts[1]) { 'coach' { [I]::Keys([byte[]](0x11, 0x10, 0x51)) } 'alt' { [I]::Keys([byte[]](0x11, 0x12, 0x4B)) } 'esc' { [I]::Keys([byte[]](0x1B)) } }
          $out = "sent $($parts[1]); foreground='$([I]::Fg())'"
        }
        'click' { [I]::SetCursorPos([int]$parts[1], [int]$parts[2]) | Out-Null; Start-Sleep -Milliseconds 250; [I]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 90; [I]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); $out = 'clicked' }
        'rclick' { [I]::SetCursorPos([int]$parts[1], [int]$parts[2]) | Out-Null; Start-Sleep -Milliseconds 250; [I]::mouse_event(8, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 90; [I]::mouse_event(16, 0, 0, 0, [UIntPtr]::Zero); $out = 'right clicked' }
        'drag' {
          $x1 = [int]$parts[1]; $y1 = [int]$parts[2]; $x2 = [int]$parts[3]; $y2 = [int]$parts[4]
          [I]::SetCursorPos($x1, $y1) | Out-Null; Start-Sleep -Milliseconds 250; [I]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 120
          for ($i = 1; $i -le 40; $i++) { [I]::SetCursorPos([int]($x1 + ($x2 - $x1) * $i / 40), [int]($y1 + ($y2 - $y1) * $i / 40)) | Out-Null; Start-Sleep -Milliseconds 14 }
          Start-Sleep -Milliseconds 120; [I]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); $out = 'dragged'
        }
        'shot' { $out = Shot $parts[1] }
        'rec-start' {
          $ff = Get-Command ffmpeg -ErrorAction SilentlyContinue
          if ($ff) { $rec = Start-Process -FilePath $ff.Source -ArgumentList @('-y', '-loglevel', 'error', '-f', 'gdigrab', '-framerate', '15', '-t', $parts[1], '-i', 'desktop', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', $parts[2]) -PassThru -WindowStyle Hidden; $out = "recording pid $($rec.Id)" } else { $out = 'no ffmpeg on this runner' }
        }
        'rec-wait' { if ($rec) { $rec.WaitForExit(); $out = "recording done exit=$($rec.ExitCode) size=$((Get-Item $parts[1] -ErrorAction SilentlyContinue).Length)" } else { $out = 'no recording' } }
        'zoom-join' {
          Start-Process $env:ZOOMMTG; $log = "sent join link for meeting $($env:ZOOM_ID); "
          for ($i = 1; $i -le 30; $i++) {
            Start-Sleep -Seconds 3; $m = ZoomMeeting
            if ($m) { $log += "meeting window '$([I]::Title($m))' after $($i * 3) s; windows: $(ZoomList)"; break }
            if ($i -eq 8 -or $i -eq 16) { Start-Process $env:ZOOMMTG; $log += "re-sent join link at $($i * 3) s (windows: $(ZoomList)); " }
          }
          if (-not (ZoomMeeting)) { $log += "NOT in meeting after 90 s; windows: $(ZoomList)" }
          $out = $log
        }
        'zoom-full' {
          $m = ZoomMeeting
          if ($m) {
            # Zoom's test meeting opens its audio test ("Do you hear a ringtone?") as a popup owned by the meeting
            # window (and its own zDeviceTestWizardClass window): close those popups (same as their X), then Alt+F (Zoom's full-screen shortcut) on the meeting.
            $closed = @(); foreach ($h in (ZoomHandles)) { if ($h -ne $m -and ([I]::GetWindow($h, 4) -eq $m -or [I]::Cls($h) -eq 'zDeviceTestWizardClass')) { $closed += "$([I]::Cls($h))/'$([I]::Title($h))'"; [I]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null } }
            Start-Sleep -Seconds 2
            [I]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); [I]::SetForegroundWindow($m) | Out-Null; [I]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero); Start-Sleep -Milliseconds 800
            [I]::Keys([byte[]](0x12, 0x46)); Start-Sleep -Seconds 2
            $out = "closed popups: $($closed -join ', '); Alt+F sent to '$([I]::Title($m))'; foreground='$([I]::Fg())'; windows: $(ZoomList)"
          } else { $out = "no Zoom meeting window: $(ZoomList)" }
        }
        'zoom-state' {
          $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $fg = [I]::GetForegroundWindow(); $r = [I]::Rect($fg) -split ','
          $full = ([int]$r[0] -le 0 -and [int]$r[1] -le 0 -and [int]$r[2] -ge $b.Width -and [int]$r[3] -ge $b.Height)
          $zp = @(Get-Process -Name Zoom -ErrorAction SilentlyContinue | ForEach-Object { [uint32]$_.Id })
          $m = ZoomMeeting
          $out = (@{ front = [I]::Fg(); frontClass = [I]::Cls($fg); windows = (ZoomList); frontRect = ($r -join ','); screen = "$($b.Width)x$($b.Height)"; inMeeting = [bool]$m; fullScreen = ($full -and ($zp -contains [I]::Pid($fg))) } | ConvertTo-Json -Compress)
        }
        'zoom-leave' { Stop-Process -Name Zoom -Force -ErrorAction SilentlyContinue; $out = 'quit Zoom' }
        'front' { $out = [I]::Fg() }
        default { $out = "unknown verb $verb" }
      }
    } catch { $out = "error: $_" }
    Add-Content -Path (Join-Path $Cmd 'driver.log') -Value "$((Get-Date).ToUniversalTime().ToString('HH:mm:ss')) $($parts -join ' ') -> $out"
    $done = $f.FullName -replace '\.cmd$', '.done'
    Set-Content -Path "$done.tmp" -Value $out -NoNewline; Move-Item -Force "$done.tmp" $done; Remove-Item $f.FullName
  }
  Start-Sleep -Milliseconds 100
}
