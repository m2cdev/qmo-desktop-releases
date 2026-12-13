# Focuses Notepad (another app) and presses Ctrl+Alt+K at OS level with keybd_event (SendInput path), then reports
# which window had the focus. Used by native-check.yml phase 2.
$ErrorActionPreference = 'Continue'
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices;
public class K {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  public static string Fg() { var s = new StringBuilder(256); GetWindowText(GetForegroundWindow(), s, 256); return s.ToString(); }
}
'@
$p = Start-Process notepad.exe -PassThru
Start-Sleep -Seconds 4
$w = New-Object -ComObject WScript.Shell
$act = $w.AppActivate($p.Id)
$np = Get-Process notepad -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if ($np) { [K]::SetForegroundWindow($np.MainWindowHandle) | Out-Null }
Start-Sleep -Milliseconds 800
"notepad pid=$($p.Id) appActivate=$act foreground='$([K]::Fg())'"
$KEYUP = 2
[K]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero)   # Ctrl
[K]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)   # Alt
[K]::keybd_event(0x4B, 0, 0, [UIntPtr]::Zero)   # K
Start-Sleep -Milliseconds 80
[K]::keybd_event(0x4B, 0, $KEYUP, [UIntPtr]::Zero)
[K]::keybd_event(0x12, 0, $KEYUP, [UIntPtr]::Zero)
[K]::keybd_event(0x11, 0, $KEYUP, [UIntPtr]::Zero)
"sent Ctrl+Alt+K via keybd_event; foreground after='$([K]::Fg())'"
