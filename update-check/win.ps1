# Update check (test, not shipped): installs the RELEASED Qmo for Windows, points it at a local feed that offers
# 99.0.0 (the same released installer), and checks the native update dialog (0.1.137+, Youssef 2026-12-18: one button
# "Update now", no What's new, no Later):
#   1. it appears once the download finished, always on top (FindWindow "Qmo update" + screenshot)
#   2. its only button is "Update now" and it has no What's new (UI Automation)
#   3. Update now (Enter) quits Qmo, runs the installer and reopens Qmo
# env: VERSION, REPO
param([string]$Out)
$ErrorActionPreference = 'Continue'
New-Item -ItemType Directory -Force $Out | Out-Null
$script:Fail = 0
function Log($m) { $l = "[$(Get-Date -Format HH:mm:ss)] $m"; Write-Host $l; Add-Content "$Out\log.txt" $l }
function Ok($m) { Log "PASS $m" }
function Bad($m) { Log "FAIL $m"; $script:Fail = 1 }
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices;
public class W {
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  public struct RECT { public int L, T, R, B; }
  public static string Text(IntPtr h) { var s = new StringBuilder(256); GetWindowText(h, s, 256); return s.ToString(); }
  public static string Fg() { return Text(GetForegroundWindow()); }
}
'@
function Shot($n) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save("$Out\$n.png"); Log "screenshot $n.png"
}
function Dialog { [W]::FindWindow([NullString]::Value, 'Qmo update') }
function Describe {
  $h = Dialog
  if ($h -eq [IntPtr]::Zero) { return 'no dialog' }
  $r = New-Object W+RECT; [W]::GetWindowRect($h, [ref]$r) | Out-Null
  $owner = [W]::GetWindow($h, 4)
  $topOwner = ([W]::GetWindowLong($owner, -20) -band 0x8) -ne 0
  $top = ([W]::GetWindowLong($h, -20) -band 0x8) -ne 0
  "dialog at $($r.L),$($r.T) $($r.R - $r.L)x$($r.B - $r.T), topmost=$top, owner='$([W]::Text($owner))' ownerTopmost=$topOwner, foreground='$([W]::Fg())'"
}

$base = "https://github.com/$env:REPO/releases/download/v$env:VERSION"
$setup = "Qmo-$env:VERSION-win-x64-setup.exe"
Invoke-WebRequest "$base/$setup" -OutFile "$env:RUNNER_TEMP\$setup"
$size = (Get-Item "$env:RUNNER_TEMP\$setup").Length
Unblock-File "$env:RUNNER_TEMP\$setup" -ErrorAction SilentlyContinue
$ip = Start-Process "$env:RUNNER_TEMP\$setup" -ArgumentList '/S', '/currentuser' -Wait -PassThru
Log "installer exit code $($ip.ExitCode), LOCALAPPDATA=$env:LOCALAPPDATA"
foreach ($k in 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*') {
  Get-ItemProperty $k -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like '*Qmo*' } | ForEach-Object { Log "uninstall entry '$($_.DisplayName)' $($_.DisplayVersion) at '$($_.InstallLocation)'" }
}
Start-Sleep 3
Get-Process Qmo -ErrorAction SilentlyContinue | Stop-Process -Force
# The per-user installer picks the folder (Programs\Qmo or Programs\qmo-desktop); find it instead of guessing.
$exe = $null
for ($i = 1; $i -le 60 -and !$exe; $i++) {
  $exe = Get-ChildItem "$env:LOCALAPPDATA\Programs", "$env:ProgramFiles", "$env:LOCALAPPDATA" -Filter Qmo.exe -Recurse -Depth 3 -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
  if (!$exe) { Start-Sleep 1 }
}
if (!$exe) {
  Get-ChildItem "$env:LOCALAPPDATA\Programs", "$env:LOCALAPPDATA" -ErrorAction SilentlyContinue | ForEach-Object { Log "has $($_.FullName)" }
  Get-WinEvent -LogName Application -MaxEvents 15 -ErrorAction SilentlyContinue | ForEach-Object { Log "event $($_.ProviderName): $($_.Message -replace '\s+', ' ')" }
  Bad 'Qmo.exe installed'; exit 1
}
Log "found $exe" 
Log "installed Qmo $((Get-Item $exe).VersionInfo.ProductVersion) at $exe, installer $size bytes, OS $([Environment]::OSVersion.VersionString)"

$feed = "$env:RUNNER_TEMP\feed"; New-Item -ItemType Directory -Force $feed | Out-Null
$json = '{"version":"99.0.0","notes":"Update check on a real runner.","mac":{"arm64":"' + "$base/Qmo-$env:VERSION-mac-arm64.zip" + '","x64":"' + "$base/Qmo-$env:VERSION-mac-x64.zip" + '"},"win":{"x64":"' + "$base/$setup" + '"}}'
[IO.File]::WriteAllText("$feed\latest.json", $json)
Start-Process python -ArgumentList '-m', 'http.server', '8765', '--bind', '127.0.0.1' -WorkingDirectory $feed -WindowStyle Hidden
# Python can take more than 3 s to start on a busy runner: wait up to 30 s for the stand-in feed.
$up = $false
for ($i = 1; $i -le 30 -and !$up; $i++) {
  Start-Sleep 1
  try { Invoke-WebRequest 'http://127.0.0.1:8765/latest.json' -UseBasicParsing -TimeoutSec 3 | Out-Null; $up = $true; Log "feed up after $i s" } catch {}
}
if (!$up) { Bad 'feed' }
$env:QMO_RELEASES_URL = 'http://127.0.0.1:8765/latest.json'
$sh = New-Object -ComObject WScript.Shell

function Launch { Remove-Item "$env:TEMP\qmo-update-*" -Recurse -Force -ErrorAction SilentlyContinue; $p = Start-Process $exe -PassThru; Log "launched pid $($p.Id)"; $p.Id }
function WaitDownload { for ($i = 1; $i -le 180; $i++) { $f = Get-ChildItem "$env:TEMP\qmo-update-*\$setup" -ErrorAction SilentlyContinue | Select-Object -First 1; if ($f -and $f.Length -eq $size) { Log "downloaded after ${i}s: $($f.FullName)"; return $true }; Start-Sleep 1 }; $false }
function WaitDialog { for ($i = 1; $i -le 40; $i++) { if ((Dialog) -ne [IntPtr]::Zero) { Log "dialog after ${i}s"; return $true }; Start-Sleep 1 }; $false }
function Press($keys) { $sh.AppActivate('Qmo update') | Out-Null; Start-Sleep -Milliseconds 600; Log "pressing $keys with foreground '$([W]::Fg())'"; $sh.SendKeys($keys) }
function Alive($id) { $null -ne (Get-Process -Id $id -ErrorAction SilentlyContinue) }

# 1. The dialog appears, on top
$id = Launch
if (!(WaitDownload)) { Bad 'update downloaded' }
if (WaitDialog) { Ok 'native dialog shown' } else { Bad 'native dialog shown' }
$d = Describe; Log $d
if ($d -match 'topmost=True|ownerTopmost=True') { Ok 'dialog is always on top' } else { Bad 'dialog is always on top' }
Start-Sleep 2
Shot '1-dialog'
# 2. Only "Update now", no What's new
$h = Dialog
if ($h -eq [IntPtr]::Zero) { Bad 'dialog still up for the button check'; $btns = @(); $texts = '' } else {
$el = [System.Windows.Automation.AutomationElement]::FromHandle($h)
# A Windows task dialog does not expose its button as a Button control, so read every named element and drop the
# icon, the message and the detail: what is left is the buttons.
$names = @($el.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.Name } | Where-Object { $_ })
$texts = $names -join ' | '
$btns = @($names | Where-Object { $_ -notmatch 'Icon$|is ready to install|restarts to finish|^Qmo update$|^(Close|Schlie|Fermer|Cerrar|Fechar|Chiudi)' } | Select-Object -Unique)
}
Log "dialog buttons: $($btns -join ', ') // texts: $texts"
if ($btns.Count -eq 1 -and $btns[0] -eq 'Update now') { Ok 'only button is Update now' } else { Bad "only button is Update now (got: $($btns -join ', '))" }
if ($texts -match "What.s new|Later") { Bad "no What's new / Later in the dialog" } else { Ok "no What's new / Later in the dialog" }

# 3. Update now
$created0 = (Get-Item $exe).LastWriteTimeUtc
$old = $id
Press '~'
$installer = $false
for ($i = 1; $i -le 30; $i++) { if (Get-Process | Where-Object { $_.Path -like '*qmo-update-*' }) { $installer = $true }; if (!(Alive $old)) { break }; Start-Sleep 1 }
if (!(Alive $old)) { Ok "Update now quits Qmo (${i}s)" } else { Bad 'Update now quits Qmo' }
$new = $null
for ($i = 1; $i -le 120; $i++) {
  if (Get-Process | Where-Object { $_.Path -like '*qmo-update-*' }) { $installer = $true }
  $new = Get-Process Qmo -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $old -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if ($new) { break }; Start-Sleep 1
}
if ($installer) { Ok 'the downloaded installer ran' } else { Log 'installer process not caught by the 1 s poll (it can finish in between)' }
if ($new) { Ok "Qmo reopened on its own (pid $($new.Id), ${i}s)" } else { Bad 'Qmo reopened on its own' }
$created1 = (Get-Item $exe).LastWriteTimeUtc
Log "Qmo.exe written $created0 -> $created1, version $((Get-Item $exe).VersionInfo.ProductVersion)"
if ($created1 -ne $created0) { Ok 'Qmo.exe reinstalled' } else { Log 'Qmo.exe write time unchanged (NSIS keeps file times)' }
Start-Sleep 8
Shot '4-reopened'
Log (Describe)
Get-Process Qmo -ErrorAction SilentlyContinue | Stop-Process -Force
exit $script:Fail
