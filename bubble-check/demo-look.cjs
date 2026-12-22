// Demo window LOOK check (test harness, not shipped; Demo Engine PRD 1.0 section 8, Youssef 2026-12-22: "invisible so
// I can see the prospect"). On a real Mac and a real Windows machine, opens a window with EXACTLY the Demo Engine
// window's options from qmo-desktop src/main/demo-engine-window.ts (frameless, transparent, panel/toolbar, always on top
// at "screen-saver"), loads the demo coach page (the App's DemoCoachWindow, built into a harness: before = the old dark
// look, after = the clear look) over a meeting picture with a face, and takes the OS screenshot (macOS `screencapture`,
// Windows GDI CopyFromScreen). Content protection is OFF here on purpose: this check is about what the REP sees on
// their own screen; demo-exclusion-check proves the same window is missing from screen shares.
// Local harness numbers (Chrome, Dec 22): old look 5-6% unchanged, 46-59% brightness; clear look 57-66%, 88-94%.
// For each look it measures, inside the window's rectangle, the share of pixels left unchanged (within 40 levels) versus
// the same screen with the window hidden: the face must stay visible through the clear look.
// env: RESULT, SHOTS, HARNESS (coach-before.html, coach-after.html, before.js, after.js, meeting.jpg)
const { app, BrowserWindow, screen, nativeImage } = require("electron")
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process")
const { RESULT, SHOTS, HARNESS } = process.env
fs.mkdirSync(SHOTS, { recursive: true })
const res = { platform: process.platform, arch: process.arch, electron: process.versions.electron, os: os.release(), checks: [], info: {} }
const check = (name, ok, d) => { res.checks.push({ name, ok: !!ok, d }); console.log(`${ok ? "PASS" : "FAIL"} ${name}`, d !== undefined ? JSON.stringify(d).slice(0, 400) : "") }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

function viaOs(file) {
  if (process.platform === "darwin") cp.execFileSync("screencapture", ["-x", "-m", file])
  else if (process.platform === "win32") cp.execFileSync("powershell", ["-NoProfile", "-Command",
    `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $i.Save('${file}')`])
  else return null
  return nativeImage.createFromPath(file)
}

function demoWindow(bounds) {
  const w = new BrowserWindow({
    ...bounds, title: "Qmo Demo coach (look check)", frame: false, transparent: true, backgroundColor: "#00000000", resizable: true,
    alwaysOnTop: true, skipTaskbar: true, fullscreenable: false, hasShadow: false, focusable: true, show: false,
    ...(process.platform === "darwin" ? { type: "panel" } : process.platform === "win32" ? { type: "toolbar" } : {}),
    webPreferences: { contextIsolation: false, sandbox: false, backgroundThrottling: false },
  })
  w.setAlwaysOnTop(true, "screen-saver", 1)
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  w.setIgnoreMouseEvents(true, { forward: true })
  return w
}

// image rect (display points) -> pixel rect of the screenshot
function region(img, d, r) {
  const s = img.getSize(), kx = s.width / d.bounds.width, ky = s.height / d.bounds.height
  return { x: Math.round((r.x - d.bounds.x) * kx), y: Math.round((r.y - d.bounds.y) * ky), width: Math.round(r.width * kx), height: Math.round(r.height * ky) }
}
function unchangedShare(a, b, d, r) {
  const s = a.getSize(); if (!s.width || s.width !== b.getSize().width) return null
  const p = region(a, d, r), A = a.toBitmap(), B = b.toBitmap()
  let same = 0, n = 0, lumA = 0, lumB = 0
  for (let y = p.y; y < p.y + p.height; y += 2) for (let x = p.x; x < p.x + p.width; x += 2) {
    const i = (y * s.width + x) * 4
    const diff = Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2])
    if (diff <= 40) same++
    lumA += A[i] + A[i + 1] + A[i + 2]; lumB += B[i] + B[i + 1] + B[i + 2]; n++
  }
  return { unchanged: +(same / n).toFixed(3), brightness: +(lumA / Math.max(1, lumB)).toFixed(3) }
}

async function run() {
  const d = screen.getPrimaryDisplay(), a = d.workArea
  res.info.display = { bounds: d.bounds, workArea: a, scaleFactor: d.scaleFactor }
  const img = path.join(HARNESS, "meeting.jpg").replace(/\\/g, "/")
  const backHtml = path.join(SHOTS, "back.html")
  fs.writeFileSync(backHtml, `<!doctype html><body style="margin:0;width:100vw;height:100vh;background:#000 url('file:///${img.replace(/^\//, "")}') center/100% 100% no-repeat"></body>`)
  const back = new BrowserWindow({ ...a, frame: false, show: false, backgroundColor: "#000000" })
  await back.loadFile(backHtml); back.showInactive(); await wait(1500)
  // The window sits over the face: in meeting.jpg (1440x900) the face is behind x 560..906, y 250..700.
  const W = 346, H = Math.min(450, a.height - 20)
  const at = { x: a.x + Math.round(a.width * (733 / 1440) - W / 2), y: a.y + Math.max(10, Math.round(a.height * (475 / 900) - H / 2)), width: W, height: H }
  res.info.window = at
  const base = viaOs(path.join(SHOTS, "os-no-window.png"))
  const out = {}
  for (const look of ["before", "after"]) for (const scene of ["script", "branch"]) {
    const w = demoWindow(at)
    await w.loadFile(path.join(HARNESS, `coach-${look}.html`), { query: { scene } })
    w.showInactive(); await wait(3500)
    const tag = `${look}-${scene}`
    const shot = viaOs(path.join(SHOTS, `os-${tag}.png`))
    const p = region(shot, d, { x: at.x - 40, y: at.y - 40, width: at.width + 80, height: at.height + 80 })
    fs.writeFileSync(path.join(SHOTS, `crop-${tag}.png`), shot.crop(p).toPNG())
    out[tag] = unchangedShare(shot, base, d, at)
    console.log(tag, JSON.stringify(out[tag]))
    w.destroy(); await wait(600)
  }
  fs.writeFileSync(path.join(SHOTS, "crop-no-window.png"), base.crop(region(base, d, { x: at.x - 40, y: at.y - 40, width: at.width + 80, height: at.height + 80 })).toPNG())
  res.info.looks = out
  for (const scene of ["script", "branch"]) {
    const b = out[`before-${scene}`], f = out[`after-${scene}`]
    check(`${scene}: clear look leaves most of the prospect untouched (>= 45% of pixels under the window unchanged)`, f && f.unchanged >= 0.45, f)
    check(`${scene}: clear look keeps the picture's brightness (>= 80% of it)`, f && f.brightness >= 0.8, f)
    check(`${scene}: clear look shows much more of the prospect than the old dark look`, f && b && f.unchanged >= b.unchanged + 0.3, { before: b, after: f })
  }
}

app.whenReady().then(() => run()).catch((e) => check("run", false, String(e && e.stack || e)))
  .finally(() => { fs.writeFileSync(RESULT, JSON.stringify(res, null, 2)); setTimeout(() => app.exit(0), 300) })
