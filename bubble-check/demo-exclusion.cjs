// Demo window capture exclusion check (test harness, not shipped; Demo Engine PRD 1.0 gate G6, 2026-12-22).
// On a real Mac and a real Windows machine, opens windows with EXACTLY the Demo Engine window's options from
// qmo-desktop src/main/demo-engine-window.ts (frameless, transparent, panel/toolbar, always on top at "screen-saver",
// visible on all workspaces, setContentProtection(true)), painted solid red, plus the same window WITHOUT protection
// as the positive control, over a plain gray backdrop. Then it captures the screen the ways a meeting app does:
//   1. desktopCapturer screen thumbnail (Chromium's screen capturer, what Electron apps and Zoom-like tools use),
//   2. getDisplayMedia of the whole screen in a page (the WebRTC path Google Meet / Teams in a browser use),
//   3. the OS tool: macOS `screencapture`, Windows GDI CopyFromScreen (BitBlt),
// and samples the pixel at the centre of each window. Pass = the protected window is NOT red in every capture while
// the control IS red in the same capture; then protection is turned off on the same window and it must show up red.
// env: RESULT, SHOTS
const electron = require("electron")
const { app, BrowserWindow, desktopCapturer, screen, session, nativeImage } = electron
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process")
const { RESULT, SHOTS } = process.env
fs.mkdirSync(SHOTS, { recursive: true })
const res = { platform: process.platform, arch: process.arch, electron: process.versions.electron, os: os.release(), checks: [], info: {} }
const check = (name, ok, d) => { res.checks.push({ name, ok: !!ok, d }); console.log(`${ok ? "PASS" : "FAIL"} ${name}`, d !== undefined ? JSON.stringify(d).slice(0, 400) : "") }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const RED = "data:text/html,<body style='margin:0;background:%23ff0000;width:100vw;height:100vh'></body>"
const GRAY = "data:text/html,<body style='margin:0;background:%23808080;width:100vw;height:100vh'></body>"
const isRed = (p) => p && p.r > 190 && p.g < 70 && p.b < 70

function demoLike(bounds, title, protect) {
  const w = new BrowserWindow({
    ...bounds, title, frame: false, transparent: true, backgroundColor: "#00000000", resizable: true, alwaysOnTop: true,
    skipTaskbar: true, fullscreenable: false, hasShadow: false, focusable: true, show: false,
    ...(process.platform === "darwin" ? { type: "panel" } : process.platform === "win32" ? { type: "toolbar" } : {}),
  })
  if (protect) w.setContentProtection(true)
  w.setAlwaysOnTop(true, "screen-saver", 1)
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  if (process.platform === "darwin") w.setHiddenInMissionControl(true)
  w.setIgnoreMouseEvents(true, { forward: true })
  return w
}

// pixel of a NativeImage at display point (x, y), image covering the whole primary display
function px(img, d, x, y) {
  const s = img.getSize(); if (!s.width) return null
  const bx = Math.round((x - d.bounds.x) * s.width / d.bounds.width), by = Math.round((y - d.bounds.y) * s.height / d.bounds.height)
  const buf = img.toBitmap(); const i = (by * s.width + bx) * 4
  return { b: buf[i], g: buf[i + 1], r: buf[i + 2], size: s }
}

async function viaThumbnail(d) {
  const src = (await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: Math.round(d.bounds.width * d.scaleFactor), height: Math.round(d.bounds.height * d.scaleFactor) } }))[0]
  return src ? src.thumbnail : null
}
async function viaDisplayMedia(probe, d) {
  const dataUrl = await probe.webContents.executeJavaScript(`(async () => {
    const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
    const v = document.createElement("video"); v.muted = true; v.srcObject = s; await v.play()
    await new Promise((r) => setTimeout(r, 1500))
    const c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight
    c.getContext("2d").drawImage(v, 0, 0); s.getTracks().forEach((t) => t.stop())
    return c.toDataURL("image/png")
  })()`)
  return nativeImage.createFromDataURL(dataUrl)
}
function viaOs(file) {
  if (process.platform === "darwin") cp.execFileSync("screencapture", ["-x", "-m", file])
  else if (process.platform === "win32") cp.execFileSync("powershell", ["-NoProfile", "-Command",
    `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $i.Save('${file}')`])
  else return null
  return nativeImage.createFromPath(file)
}

async function captureAll(probe, d, tag) {
  const out = {}
  for (const [name, fn] of [["thumbnail", () => viaThumbnail(d)], ["getDisplayMedia", () => viaDisplayMedia(probe, d)], ["os", async () => viaOs(path.join(SHOTS, `os-${tag}.png`))]]) {
    try { const img = await fn(); if (img && !img.isEmpty()) { out[name] = img; fs.writeFileSync(path.join(SHOTS, `${name}-${tag}.png`), img.toPNG()) } else out[name] = null }
    catch (e) { out[name] = null; res.info[`${name}-${tag}-error`] = String(e && e.message || e).slice(0, 300) }
  }
  return out
}

async function run() {
  const d = screen.getPrimaryDisplay(), a = d.workArea
  res.info.display = { bounds: d.bounds, scaleFactor: d.scaleFactor }
  session.defaultSession.setDisplayMediaRequestHandler(async (_req, cb) => {
    const s = (await desktopCapturer.getSources({ types: ["screen"] }))[0]; cb(s ? { video: s } : {})
  })
  const back = new BrowserWindow({ ...a, frame: false, show: false, backgroundColor: "#808080" }); await back.loadURL(GRAY); back.showInactive()
  const W = 360, H = 360, y = a.y + Math.round((a.height - H) / 2)
  const prot = demoLike({ x: a.x + Math.round(a.width * 0.6), y, width: W, height: H }, "Qmo Demo coach (protected)", true)
  const ctrl = demoLike({ x: a.x + Math.round(a.width * 0.1), y, width: W, height: H }, "Qmo Demo coach (control)", false)
  await Promise.all([prot.loadURL(RED), ctrl.loadURL(RED)]); prot.showInactive(); ctrl.showInactive()
  const probe = new BrowserWindow({ width: 200, height: 200, show: false }); await probe.loadURL("data:text/html,<body>probe</body>")
  await wait(2500)
  check("both demo-like windows are shown on screen", prot.isVisible() && ctrl.isVisible(), { prot: prot.getBounds(), ctrl: ctrl.getBounds() })
  const pc = (w) => { const b = w.getBounds(); return [b.x + b.width / 2, b.y + b.height / 2] }
  const list = await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 0, height: 0 } }).catch(() => [])
  res.info.windowPickerListsProtected = list.some((s) => /protected/.test(s.name))
  res.info.windowPickerListsControl = list.some((s) => /control/.test(s.name))

  const on = await captureAll(probe, d, "protected-on")
  for (const [name, img] of Object.entries(on)) {
    if (!img) { check(`${name}: screen captured`, false, res.info[`${name}-protected-on-error`]); continue }
    const c = px(img, d, ...pc(ctrl)), p = px(img, d, ...pc(prot))
    check(`${name}: unprotected control window IS in the capture (red)`, isRed(c), c)
    check(`${name}: Demo coach window (content protection on) is NOT in the capture`, isRed(c) && !isRed(p), p)
  }
  prot.setContentProtection(false); await wait(1500)
  const off = await captureAll(probe, d, "protected-off")
  for (const [name, img] of Object.entries(off)) {
    if (!img) continue
    const p = px(img, d, ...pc(prot))
    check(`${name}: same window with protection turned off shows up (proves the hiding is the protection)`, isRed(p), p)
  }
}

app.whenReady().then(() => run()).catch((e) => check("run", false, String(e && e.stack || e)))
  .finally(() => { fs.writeFileSync(RESULT, JSON.stringify(res, null, 2)); setTimeout(() => app.exit(0), 300) })
