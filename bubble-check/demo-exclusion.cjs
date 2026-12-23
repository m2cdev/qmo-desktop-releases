// Demo window capture exclusion check (test harness, not shipped; Demo Engine PRD 1.0 gate G6, 2026-12-22).
// On a real Mac and a real Windows machine, opens windows with EXACTLY the Demo Engine window's options from
// qmo-desktop src/main/demo-engine-window.ts (frameless, transparent, panel/toolbar, always on top at "screen-saver",
// visible on all workspaces, setContentProtection(true)), painted solid red, plus the same window WITHOUT protection
// as the positive control, over a plain gray backdrop. Then it captures the screen the ways a meeting app does:
//   1. desktopCapturer screen thumbnail (Chromium's screen capturer, what Electron apps and Zoom-like tools use),
//   2. getDisplayMedia of the whole screen in a page (the WebRTC path Google Meet / Teams in a browser use),
//   3. the OS tool: macOS `screencapture`, Windows GDI CopyFromScreen (BitBlt),
//   4. (Dec 23) the runner's real Google Chrome stable, a separate browser process, sharing "Entire screen" through
//      getDisplayMedia exactly as a Google Meet / Teams web tab does (auto-picked with Chrome's own command line switch),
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
// The app's own helper (src/main/capture-protection.ts at the checked-out ref), compiled here with the app's esbuild.
function appHelper() {
  const f = path.join(process.cwd(), "src/main/capture-protection.ts")
  if (!fs.existsSync(f)) return null
  const esbuild = require(require.resolve("esbuild", { paths: [process.cwd()] }))
  const js = esbuild.transformSync(fs.readFileSync(f, "utf8"), { loader: "ts", format: "cjs" }).code
  const m = { exports: {} }; new Function("module", "exports", "require", js)(m, m.exports, require); return m.exports.setCaptureProtection
}
const helper = appHelper()
res.info.protectionCall = helper ? "app setCaptureProtection (src/main/capture-protection.ts)" : "w.setContentProtection(true) before show (as shipped up to 0.1.142)"
const isRed = (p) => p && p.r > 190 && p.g < 70 && p.b < 70

function demoLike(bounds, title, protect, opts = {}) {
  const transparent = opts.transparent !== false
  const w = new BrowserWindow({
    ...bounds, title, frame: false, transparent, backgroundColor: transparent ? "#00000000" : "#ff0000", resizable: true, alwaysOnTop: true,
    skipTaskbar: true, fullscreenable: false, hasShadow: false, focusable: true, show: false,
    ...(process.platform === "darwin" ? { type: "panel" } : process.platform === "win32" ? { type: "toolbar" } : {}),
  })
  if (protect && !opts.after) (opts.useHelper && helper ? helper(w, true) : w.setContentProtection(true))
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

// Real Google Chrome stable: a page on a local server calls getDisplayMedia, Chrome auto-picks the entire screen
// (--auto-select-desktop-capture-source), the page draws one frame and posts it back as a PNG.
const http = require("http")
const CHROME = process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  : process.platform === "win32" ? ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe"].find((f) => fs.existsSync(f)) : null
const CAP_PAGE = `<!doctype html><body style="margin:0;background:#fff"><script>
(async () => { let body
  try { const s = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: "monitor" }, audio: false, selfBrowserSurface: "exclude", surfaceSwitching: "exclude", monitorTypeSurfaces: "include" })
    const t = s.getVideoTracks()[0]; const v = document.createElement("video"); v.muted = true; v.srcObject = s; await v.play()
    await new Promise((r) => setTimeout(r, 1500)); const c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight
    c.getContext("2d").drawImage(v, 0, 0); body = JSON.stringify({ ok: true, label: t.label, settings: t.getSettings(), ua: navigator.userAgent, png: c.toDataURL("image/png") }); s.getTracks().forEach((x) => x.stop())
  } catch (e) { body = JSON.stringify({ ok: false, error: String(e && (e.name + ": " + e.message) || e), ua: navigator.userAgent }) }
  await fetch("/result", { method: "POST", body })
})()
</script></body>`
async function viaChrome(tag) {
  if (!CHROME || !fs.existsSync(CHROME)) throw new Error("Google Chrome not found on this runner")
  let done; const got = new Promise((r) => (done = r))
  const srv = http.createServer((req, res2) => {
    if (req.method === "POST") { let b = ""; req.on("data", (d) => (b += d)).on("end", () => { res2.end("ok"); done(JSON.parse(b)) }); return }
    res2.setHeader("content-type", "text/html"); res2.end(CAP_PAGE)
  })
  await new Promise((r) => srv.listen(0, "127.0.0.1", r))
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), "qmo-chrome-"))
  const ch = cp.spawn(CHROME, [`--user-data-dir=${prof}`, "--no-first-run", "--no-default-browser-check", "--disable-features=Translate,UseSCContentSharingPicker" + (process.platform === "darwin" ? ",ScreenCaptureKitMacScreen,ScreenCaptureKitMacWindow,ScreenCaptureKitStreamPickerSonoma,ScreenCaptureKitPickerScreen" : ""), "--enable-logging=stderr", "--v=0", ...(process.platform === "darwin" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-gpu-memory-buffer-video-frames", "--vmodule=*screen_capture*=2,*desktop_capture*=2,*video_capture*=1"] : []),
    "--auto-select-desktop-capture-source=Entire screen", "--use-fake-ui-for-media-stream", "--window-position=0,0", "--window-size=420,160",
    `--app=http://127.0.0.1:${srv.address().port}/`], { stdio: ["ignore", "ignore", fs.openSync(path.join(SHOTS, `chrome-${tag}.log`), "w")] })
  const r = await Promise.race([got, wait(45000).then(() => ({ ok: false, error: "timeout: Chrome did not post a frame in 45 s" }))])
  try { ch.kill() } catch {}
  srv.close(); await wait(1500)
  res.info[`chrome-${tag}`] = { ok: r.ok, error: r.error, label: r.label, settings: r.settings, ua: r.ua }
  if (!r.ok) throw new Error(r.error)
  return nativeImage.createFromDataURL(r.png)
}

function affinity(w) {
  if (process.platform !== "win32") return null
  const h = w.getNativeWindowHandle(); const hwnd = h.length >= 8 ? h.readBigUInt64LE(0) : BigInt(h.readUInt32LE(0))
  try {
    return cp.execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -Name U -Namespace W -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool GetWindowDisplayAffinity(IntPtr h, out uint a);'; $a=0; $ok=[W.U]::GetWindowDisplayAffinity([IntPtr]${hwnd}, [ref]$a); "$ok $a"`]).toString().trim()
  } catch (e) { return "error " + String(e.message).slice(0, 200) }
}

async function captureAll(probe, d, tag) {
  const out = {}
  for (const [name, fn] of [["thumbnail", () => viaThumbnail(d)], ["getDisplayMedia", () => viaDisplayMedia(probe, d)], ["os", async () => viaOs(path.join(SHOTS, `os-${tag}.png`))], ["chromeStable", () => viaChrome(tag)]]) {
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
  const n = 5, gap = 8, W = Math.min(220, Math.floor((a.width - gap * (n + 1)) / n)), H = W, y = a.y + Math.round((a.height - H) / 2)
  const at = (i) => ({ x: a.x + gap + i * (W + gap), y, width: W, height: H })
  const ctrl = demoLike(at(0), "Qmo Demo coach (control)", false)
  const prot = demoLike(at(1), "Qmo Demo coach (protected)", true, { useHelper: true })  // the demo window as the ref builds it
  const variants = [
    ["transparent, protection set after show", demoLike(at(2), "v-after", true, { after: true }), true],
    ["opaque, protection set before show", demoLike(at(3), "v-opaque", true, { transparent: false }), false],
    ["opaque, protection set after show", demoLike(at(4), "v-opaque-after", true, { transparent: false, after: true }), true],
  ]
  await Promise.all([prot, ctrl, ...variants.map((v) => v[1])].map((w) => w.loadURL(RED)))
  for (const w of [prot, ctrl, ...variants.map((v) => v[1])]) w.showInactive()
  await wait(500)
  for (const [, w, after] of variants) if (after) w.setContentProtection(true)
  res.info.affinity = { shipped: affinity(prot), control: affinity(ctrl), ...Object.fromEntries(variants.map(([k, w]) => [k, affinity(w)])) }
  const probe = new BrowserWindow({ width: 200, height: 200, show: false }); const pf = path.join(SHOTS, "probe.html"); fs.writeFileSync(pf, "<body>probe</body>"); await probe.loadFile(pf)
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
    res.info[`variants-${name}`] = Object.fromEntries(variants.map(([k, w]) => [k, isRed(px(img, d, ...pc(w))) ? "CAPTURED" : "hidden"]))
  }
  prot.hide(); await wait(800); prot.showInactive(); await wait(1500)
  res.info.affinityAfterHideShow = affinity(prot)
  const again = await captureAll(probe, d, "after-hide-show")
  for (const [name, img] of Object.entries(again)) {
    if (!img) continue
    const c = px(img, d, ...pc(ctrl)), p = px(img, d, ...pc(prot))
    check(`${name}: still NOT in the capture after the window is hidden and shown again`, isRed(c) && !isRed(p), p)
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
