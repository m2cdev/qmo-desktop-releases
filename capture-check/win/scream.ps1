# Virtual sound card for GitHub's Windows runners (Dec 17 2026). VB-Cable (LABSN/sound-ci-helpers) installs and shows
# as the default speaker there, but its loopback is pure digital silence: a 1 kHz tone played at 0.5 peaked at 0.0 in a
# WASAPI loopback recording. Scream (https://github.com/duncanthrax/scream) carries it: the same test peaked at 0.5.
# Scream's catalog is re-signed with a throwaway certificate the runner is told to trust (runner-images issue 2528).
# No $ErrorActionPreference = "Stop": Windows PowerShell turns openssl's progress dots on stderr into errors. The check at the end fails the step.
Invoke-WebRequest https://github.com/duncanthrax/scream/releases/download/4.0/Scream4.0.zip -OutFile Scream.zip
Expand-Archive -Path Scream.zip -DestinationPath Scream -Force
openssl req -batch -x509 -newkey rsa -keyout ScreamCertificate.pvk -out ScreamCertificate.cer -nodes -extensions v3_req
openssl pkcs12 -export -nodes -in ScreamCertificate.cer -inkey ScreamCertificate.pvk -out ScreamCertificate.pfx -passout pass:
$signtool = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin\*\x64\signtool.exe" | Select-Object -Last 1
Import-Certificate -FilePath ScreamCertificate.cer -CertStoreLocation Cert:\LocalMachine\root | Out-Null
Import-Certificate -FilePath ScreamCertificate.cer -CertStoreLocation Cert:\LocalMachine\TrustedPublisher | Out-Null
& $signtool.FullName sign /fd SHA256 /f ScreamCertificate.pfx Scream\Install\driver\x64\Scream.cat | Out-Null
Start-Service audio*
Scream\Install\helpers\devcon-x64.exe install Scream\Install\driver\x64\Scream.inf *Scream | Out-Host
Install-PackageProvider -Name NuGet -Force -Scope CurrentUser | Out-Null
Install-Module -Name AudioDeviceCmdlets -Force -Scope CurrentUser -AllowClobber
Import-Module AudioDeviceCmdlets
$s = Get-AudioDevice -List | Where-Object { $_.Type -eq "Playback" -and $_.Name -match "Scream" } | Select-Object -First 1
if (-not $s) { throw "Scream speaker not found" }
Set-AudioDevice -ID $s.ID | Out-Null
Write-Host ("default speaker: " + (Get-AudioDevice -Playback).Name)
