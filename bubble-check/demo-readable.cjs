// Demo window READABLE check (test harness, not shipped; Dec 23, App #2212 "readable Qmo-branded default"). On a real Mac
// and a real Windows machine, opens a window with EXACTLY the Demo Engine window's options (frameless, transparent,
// panel/toolbar, always on top at "screen-saver") and loads the demo coach page as App main builds it today (the App's
// DemoCoachWindow with a stub bridge, default settings, so the shipped default opacity and look), over two backdrops:
// the meeting picture and a worst-case black/white stripe pattern. It photographs the screen with the OS tool (macOS
// `screencapture`, Windows GDI) and measures, inside the window's rectangle:
//   - bleed: how much of the difference between the two backdrops still shows through the card (low = readable),
//   - text contrast: WCAG contrast between the card background and its text, over the worst-case stripes,
//   - brand: the Qmo yellow (#FFC801) Q mark is on screen.
// env: RESULT, SHOTS, HARNESS (coach.html, app.js, meeting.jpg)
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
    ...bounds, title: "Qmo Demo coach (readable check)", frame: false, transparent: true, backgroundColor: "#00000000", resizable: true,
    alwaysOnTop: true, skipTaskbar: true, fullscreenable: false, hasShadow: false, focusable: true, show: false,
    ...(process.platform === "darwin" ? { type: "panel" } : process.platform === "win32" ? { type: "toolbar" } : {}),
    webPreferences: { contextIsolation: false, sandbox: false, backgroundThrottling: false },
  })
  w.setAlwaysOnTop(true, "screen-saver", 1)
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  w.setIgnoreMouseEvents(true, { forward: true })
  return w
}
function region(img, d, r) {
  const s = img.getSize(), kx = s.width / d.bounds.width, ky = s.height / d.bounds.height
  return { x: Math.round((r.x - d.bounds.x) * kx), y: Math.round((r.y - d.bounds.y) * ky), width: Math.round(r.width * kx), height: Math.round(r.height * ky) }
}
const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) }
const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
function pixels(img, d, r) {
  const s = img.getSize(), p = region(img, d, r), B = img.toBitmap(), out = []
  for (let y = p.y; y < p.y + p.height; y++) for (let x = p.x; x < p.x + p.width; x++) { const i = (y * s.width + x) * 4; out.push([B[i + 2], B[i + 1], B[i]]) }
  return out
}
function meanDiff(A, B) { let s = 0; for (let i = 0; i < A.length; i++) s += Math.abs(A[i][0] - B[i][0]) + Math.abs(A[i][1] - B[i][1]) + Math.abs(A[i][2] - B[i][2]); return s / A.length / 3 }
function textContrast(P) {
  // card background = the most common luminance band; text = the 1% most different from it (same side as the extremes)
  const L = P.map(([r, g, b]) => lum(r, g, b)).sort((a, b) => a - b)
  const bins = new Array(50).fill(0); for (const l of L) bins[Math.min(49, Math.floor(l * 50))]++
  const bgBin = bins.indexOf(Math.max(...bins)), bg = (bgBin + 0.5) / 50
  const darkBg = bg < 0.5
  const text = darkBg ? L[Math.floor(L.length * 0.99)] : L[Math.floor(L.length * 0.01)]
  return { bgLum: +bg.toFixed(3), textLum: +text.toFixed(3), ratio: +ratio(bg, text).toFixed(2), darkBg }
}
const isYellow = ([r, g, b]) => r > 220 && g > 170 && g < 230 && b < 90
async function run() {
  const d = screen.getPrimaryDisplay(), a = d.workArea
  res.info.display = { bounds: d.bounds, workArea: a, scaleFactor: d.scaleFactor }
  const img = path.join(HARNESS, "meeting.jpg").replace(/\\/g, "/")
  const backs = {
    meeting: `<!doctype html><body style="margin:0;width:100vw;height:100vh;background:#000 url('file:///${img.replace(/^\//, "")}') center/100% 100% no-repeat"></body>`,
    stripes: `<!doctype html><body style="margin:0;width:100vw;height:100vh;background:repeating-linear-gradient(45deg,#000 0 6px,#fff 6px 12px)"></body>`,
  }
  const W = 346, H = Math.min(450, a.height - 20)
  const at = { x: a.x + Math.round(a.width * (733 / 1440) - W / 2), y: a.y + Math.max(10, Math.round(a.height * (475 / 900) - H / 2)), width: W, height: H }
  res.info.window = at
  const shots = {}
  for (const [name, html] of Object.entries(backs)) {
    const f = path.join(SHOTS, `back-${name}.html`); fs.writeFileSync(f, html)
    const back = new BrowserWindow({ ...a, frame: false, show: false, backgroundColor: "#000000" })
    await back.loadFile(f); back.showInactive(); await wait(1500)
    const base = viaOs(path.join(SHOTS, `os-${name}-no-window.png`))
    const w = demoWindow(at)
    await w.loadFile(path.join(HARNESS, "coach.html"), { query: { scene: "script" } })
    w.showInactive(); await wait(4000)
    const shot = viaOs(path.join(SHOTS, `os-${name}-card.png`))
    const big = region(shot, d, { x: at.x - 40, y: at.y - 40, width: at.width + 80, height: at.height + 80 })
    fs.writeFileSync(path.join(SHOTS, `crop-${name}-card.png`), shot.crop(big).toPNG())
    res.info[`alpha-${name}`] = await w.webContents.executeJavaScript(`(() => { const el = [...document.querySelectorAll("*")].find((e) => /rgba\\(/.test(getComputedStyle(e).backgroundColor) && e.getBoundingClientRect().width > 250); return el ? getComputedStyle(el).backgroundColor : null })()`).catch(() => null)
    res.info[`text-${name}`] = (await w.webContents.executeJavaScript("document.body.innerText").catch(() => "")).slice(0, 300)
    shots[name] = { base, shot }
    w.destroy(); back.destroy(); await wait(600)
  }
  const cm = pixels(shots.meeting.shot, d, at), cs = pixels(shots.stripes.shot, d, at)
  const bm = pixels(shots.meeting.base, d, at), bs = pixels(shots.stripes.base, d, at)
  const backDiff = meanDiff(bm, bs), cardDiff = meanDiff(cm, cs), bleed = +(cardDiff / Math.max(1, backDiff)).toFixed(3)
  const shown = +(meanDiff(cm, bm) / 255).toFixed(3)
  const tc = textContrast(cs), tm = textContrast(cm)
  const yellow = cs.filter(isYellow).length
  res.info.metrics = { backDiff: +backDiff.toFixed(1), cardDiff: +cardDiff.toFixed(1), bleed, shown, textContrastStripes: tc, textContrastMeeting: tm, yellowPixels: yellow }
  check("the card is on screen (window region differs from the meeting picture)", shown > 0.05, { shown })
  check("readable: under 25% of the backdrop shows through the card (worst-case stripes vs meeting)", bleed <= 0.25, { bleed })
  check("readable: text contrast >= 4.5:1 (WCAG AA) over the worst-case stripe backdrop", tc.ratio >= 4.5, tc)
  check("readable: text contrast >= 4.5:1 (WCAG AA) over the meeting picture", tm.ratio >= 4.5, tm)
  check("Qmo branded: the yellow (#FFC801) Q mark is on screen", yellow >= 30, { yellow })
}
app.on("window-all-closed", () => {}) // keep running between backdrops
app.whenReady().then(() => run()).catch((e) => check("run", false, String(e && e.stack || e)))
  .finally(() => { fs.writeFileSync(RESULT, JSON.stringify(res, null, 2)); setTimeout(() => app.exit(0), 300) })
