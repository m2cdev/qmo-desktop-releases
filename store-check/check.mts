// Store check (Youssef 2026-12-17: "in the app have the extension reroute to downloading it to chrome"): on a real Mac
// and a real Windows machine, with the app's own recorder-store.ts from qmo-desktop at <ref>:
//   1. a public store page reads as live, an item the store does not show reads as in review (never a dead link),
//      and recorder.json in this repo is read as it is now;
//   2. "Get Qmo for Chrome" opens a store page in Google Chrome itself (chromeCommand, the same call the app makes).
// Chrome then shows the page with its own Add to Chrome button: nothing is installed by this check.
import { execFileSync, spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { chromeCommand, recorderState, RECORDER_CONFIG_URL, storeUrl } from "../../app/src/main/recorder-store"

const OUT = process.env.STOREOUT || "storeout"
fs.mkdirSync(OUT, { recursive: true })
const LIVE = "ddkjiahejlhfcafbddmgiahcphecmpfh" // uBlock Origin Lite, a public item
const HIDDEN = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
const checks: Array<{ name: string; pass: boolean; detail: string }> = []
const ok = (name: string, pass: boolean, detail: string) => { checks.push({ name, pass, detail }); console.log(`${pass ? "PASS" : "FAIL"} ${name}: ${detail}`) }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const get = async (u: string) => { const r = await fetch(u, { cache: "no-store", headers: { "user-agent": "Mozilla/5.0 Chrome/131.0 Safari/537.36" } }); return { ok: r.ok, url: r.url, text: () => r.text() } }
const withConfig = (itemId: string) => async (u: string) => (u === RECORDER_CONFIG_URL ? { ok: true, url: u, text: async () => JSON.stringify({ itemId }) } : get(u))

const live = await recorderState(withConfig(LIVE), null)
ok("public store page reads as live", live.result.state === "live", JSON.stringify(live))
const hidden = await recorderState(withConfig(HIDDEN), null)
ok("item the store does not show reads as in review", hidden.result.state === "review", JSON.stringify(hidden))
const now = await recorderState(get, null)
ok("recorder.json as it is now", now.result.state !== "offline", `${RECORDER_CONFIG_URL}: ${JSON.stringify(now)}`)

const url = storeUrl(LIVE)
const c = chromeCommand(process.platform, url, process.env, (p) => fs.existsSync(p))
ok("Chrome found for this computer", Boolean(c), JSON.stringify(c))
if (c) {
  const p = spawn(c.cmd, c.args, { detached: true, stdio: "ignore" }); p.unref()
  await sleep(15_000)
  let procs = ""
  try {
    procs = process.platform === "win32"
      ? execFileSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Select-Object -ExpandProperty CommandLine"]).toString()
      : execFileSync("ps", ["-axo", "command"]).toString().split("\n").filter((l) => l.includes("Google Chrome")).join("\n")
  } catch (e) { procs = String(e) }
  ok("Google Chrome is running after Get Qmo for Chrome", /chrome/i.test(procs), procs.split("\n").filter(Boolean).slice(0, 2).map((l) => l.slice(0, 160)).join(" | "))
  if (process.platform === "win32") ok("Chrome was handed the store page", procs.includes(url), "command lines include " + url)
  try {
    const shot = path.join(OUT, `chrome-${process.platform}.png`)
    if (process.platform === "darwin") execFileSync("screencapture", ["-x", shot])
    else execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $i.Save('${shot}')`])
    console.log("screenshot " + shot)
  } catch (e) { console.log("screenshot failed " + e) }
}
fs.writeFileSync(path.join(OUT, `store-check-${process.platform}.json`), JSON.stringify({ live, hidden, now, checks }, null, 2))
if (checks.some((x) => !x.pass)) process.exit(1)
