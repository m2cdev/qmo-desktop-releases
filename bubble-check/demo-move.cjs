// Demo card MOVE + SHARE TOGGLE check (test harness, not shipped; Youssef 2026-12-22: "why is the new demo card stuck on
// screen ... allow me to move it and bring back the allow to show on screen share", "hidden/shown in screen share with
// the og toggle on card"). On a real Mac and a real Windows machine it runs the REAL Demo Engine window module of
// qmo-desktop (src/main/demo-engine-window.ts + src/preload/demo-engine.ts, bundled into the harness) loading the REAL
// demo coach page (the App's DemoCoachWindow, bundled) from a local stand-in of the app, then uses OS mouse input
// (driver-mac.sh / driver-win.ps1) like a person:
//   1. drags the card by its top bar twice and measures how far the window moved (before = 0.1.144 + App main,
//      after = the fix);
//   2. (after) clicks the share toggle on the card both ways: the label, the saved setting and the OS screenshot
//      (macOS screencapture / Windows GDI, the same path screen sharing uses) must follow: hidden = the card is missing
//      from the capture, shown = it is in it;
//   3. (after) the template banner shows "Prep this meeting".
// One variant per process (VARIANT=before|after): the window module registers its IPC handlers once.
// env: VARIANT, HARNESS (before/, after/, page-before.js, page-after.js, plan.json, winrect.cjs), RESULT, SHOTS, CMD
const { app, BrowserWindow, screen, nativeImage } = require("electron")
const fs = require("fs"), path = require("path"), os = require("os"), http = require("http"), cp = require("child_process")
const { VARIANT, HARNESS, RESULT, SHOTS, CMD } = process.env
const WIN = process.platform === "win32"
fs.mkdirSync(SHOTS, { recursive: true })
const res = { platform: process.platform, arch: process.arch, electron: process.versions.electron, os: os.release(), variant: VARIANT, checks: [], info: {}, log: [] }
const check = (name, ok, d) => { res.checks.push({ name: `${VARIANT}: ${name}`, ok: !!ok, d }); console.log(`${ok ? "PASS" : "FAIL"} ${VARIANT}: ${name}`, d !== undefined ? JSON.stringify(d).slice(0, 400) : "") }
const log = (...a) => { res.log.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")); console.log(...a) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const save = () => fs.writeFileSync(RESULT, JSON.stringify(res, null, 1))

// ---- The app's stand-in: the coach page, its plan (a template plan, so the banner shows) and its prefs.
const PORT = 4799
const page = fs.readFileSync(path.join(HARNESS, `page-${VARIANT}.js`))
const plan = fs.readFileSync(path.join(HARNESS, "plan.json"))
const hits = []
http.createServer((req, rsp) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`)
  hits.push(`${req.method} ${u.pathname}`)
  if (u.pathname === "/desktop/demo-coach") { rsp.writeHead(200, { "content-type": "text/html" }); rsp.end(`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent;height:100%}#root{height:100%}</style></head><body><div id="root"></div><script src="/page.js"></script></body></html>`); return }
  if (u.pathname === "/page.js") { rsp.writeHead(200, { "content-type": "text/javascript" }); rsp.end(page); return }
  if (u.pathname === "/api/demo-engine/calls/cs-h/plan") { rsp.writeHead(200, { "content-type": "application/json" }); rsp.end(plan); return }
  if (u.pathname === "/api/demo-engine/prefs" && req.method === "GET") { rsp.writeHead(200, { "content-type": "application/json" }); rsp.end("{}"); return }
  rsp.writeHead(404, { "content-type": "application/json" }); rsp.end("{}")
}).listen(PORT, "127.0.0.1")
process.env.QMO_APP_URL = `http://127.0.0.1:${PORT}`
app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "qmo-demo-move-")))

// ---- The workflow shell's input driver (CMD/NNN.cmd -> NNN.done).
let seq = 0
async function act(line, ms = 30000) {
  const id = path.join(CMD, `${VARIANT}-${String(++seq).padStart(3, "0")}`)
  fs.writeFileSync(id + ".new", line); fs.renameSync(id + ".new", id + ".cmd")
  for (let t = 0; t < ms; t += 100) { if (fs.existsSync(id + ".done")) { const o = fs.readFileSync(id + ".done", "utf8"); log(`os: ${line} -> ${o}`); return o } await wait(100) }
  log(`os: ${line} (driver timeout)`); return null
}
const osPt = (x, y) => { const p = WIN ? screen.dipToScreenPoint({ x, y }) : { x, y }; return `${Math.round(p.x)} ${Math.round(p.y)}` }

function viaOs(file) {
  if (process.platform === "darwin") cp.execFileSync("screencapture", ["-x", "-m", file])
  else if (WIN) cp.execFileSync("powershell", ["-NoProfile", "-Command",
    `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $i.Save('${file}')`])
  return nativeImage.createFromPath(file)
}
function region(img, d, r) {
  const s = img.getSize(), kx = s.width / d.bounds.width, ky = s.height / d.bounds.height
  return { x: Math.max(0, Math.round((r.x - d.bounds.x) * kx)), y: Math.max(0, Math.round((r.y - d.bounds.y) * ky)), width: Math.round(r.width * kx), height: Math.round(r.height * ky) }
}
/** Share of pixels in r that differ (by more than 40 levels) between two screenshots. */
function changed(a, b, d, r) {
  const s = a.getSize(); if (!s.width || s.width !== b.getSize().width) return null
  const p = region(a, d, r), A = a.toBitmap(), B = b.toBitmap()
  let diff = 0, n = 0
  for (let y = p.y; y < Math.min(s.height, p.y + p.height); y += 2) for (let x = p.x; x < Math.min(s.width, p.x + p.width); x += 2) {
    const i = (y * s.width + x) * 4
    if (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]) > 40) diff++
    n++
  }
  return +(diff / Math.max(1, n)).toFixed(4)
}

const demoWin = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes("/desktop/demo-coach"))
const inPage = (w, js) => w.webContents.executeJavaScript(js, true)

// A point on the top bar that is not a button or the toggle (page CSS px), and the bar's rect.
const BAR_JS = `(() => {
  const bar = document.querySelector('[data-testid="de-drag-bar"]') || [...document.querySelectorAll('header,div')].find((e) => /app-region: *drag/.test(e.getAttribute('style') || ''))
  if (!bar) return null
  const r = bar.getBoundingClientRect()
  for (let x = r.left + 8; x < r.right - 8; x += 4) {
    const y = r.top + r.height / 2, el = document.elementFromPoint(x, y)
    if (el && !el.closest('button,input,a,[role="switch"],select,textarea')) return { x, y, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, testid: bar.dataset.testid || null, region: (bar.getAttribute('style') || '').match(/app-region: *([a-z-]+)/)?.[1] || null }
  }
  return null
})()`
const TOGGLE_JS = `(() => { const t = document.querySelector('[data-testid="de-share-toggle"]'); if (!t) return null; const r = t.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: t.textContent.trim(), checked: t.getAttribute('aria-checked'), label: t.getAttribute('aria-label') || t.title || null } })()`

async function run() {
  const mod = require(path.join(HARNESS, VARIANT, "main", "dew.cjs"))
  const d = screen.getPrimaryDisplay(), a = d.workArea
  res.info.display = { bounds: d.bounds, workArea: a, scaleFactor: d.scaleFactor }
  // A plain grey wall behind the card, so the card's text shows in a screenshot when it is shown.
  const back = new BrowserWindow({ ...a, frame: false, show: false, backgroundColor: "#6b6b6b", focusable: false })
  await back.loadURL("data:text/html,<body style='margin:0;background:%236b6b6b'></body>"); back.showInactive()
  const state = { hidden: true, calls: [] }
  const host = {
    videoRect: async () => null,
    reserved: () => [],
    shareHidden: () => state.hidden,
    // What index.ts's setCoachHidden does for this window: save, then apply to the demo window.
    setShareHidden: (h) => { state.calls.push(h); state.hidden = h; mod.setDemoEngineShareHidden?.(h) },
  }
  mod.startDemoEngineWindow(host)
  const opened = await mod.openDemoEngineWindow("cs-h")
  let w = null
  for (let t = 0; t < 15000 && !(w = demoWin()); t += 200) await wait(200)
  check("demo window opens", opened && w, { opened })
  if (!w) return
  for (let t = 0; t < 15000; t += 300) { if (w.isVisible() && (await inPage(w, BAR_JS).catch(() => null))) break; await wait(300) }
  await wait(1500)
  // Away from the corner it docked in, so both drags have room.
  w.setBounds({ x: a.x + Math.round(a.width * 0.45), y: a.y + 60, width: 380, height: Math.min(360, a.height - 260) })
  await wait(800)
  const bar = await inPage(w, BAR_JS).catch((e) => ({ error: String(e) }))
  res.info.bar = bar
  check("top bar found", bar && !bar.error, bar)
  if (!bar || bar.error) { res.info.html = await inPage(w, "document.body.innerHTML.slice(0, 3000)").catch(String); return }

  // 1. Drag by the top bar, twice (the second one shows it is not a one-off).
  const drags = []
  for (const [dx, dy] of [[-220, 140], [160, -90]]) {
    const b0 = w.getBounds()
    const sx = b0.x + bar.x, sy = b0.y + bar.y
    await act(`drag ${osPt(sx, sy)} ${osPt(sx + dx, sy + dy)}`)
    await wait(900)
    const b1 = w.getBounds()
    const mx = b1.x - b0.x, my = b1.y - b0.y
    drags.push({ asked: [dx, dy], moved: [mx, my], from: b0, to: b1 })
  }
  res.info.drags = drags
  const followed = (g) => Math.abs(g.moved[0] - g.asked[0]) <= 24 && Math.abs(g.moved[1] - g.asked[1]) <= 24
  // before: recorded as found (the card is expected to be stuck); after: both drags must follow the mouse.
  if (VARIANT === "after") {
    check("drag 1 moves the card with the mouse", followed(drags[0]), drags[0])
    check("drag 2 moves the card with the mouse", followed(drags[1]), drags[1])
    check("size kept while dragging", drags.every((g) => g.to.width === g.from.width && g.to.height === g.from.height), drags.map((g) => [g.from.width, g.from.height, g.to.width, g.to.height]))
  } else {
    check("drag result recorded (old build)", true, { moved: drags.map((g) => g.moved), followed: drags.map(followed) })
  }

  // 2. The share toggle on the card.
  const t0 = await inPage(w, TOGGLE_JS).catch(() => null)
  res.info.toggleAtOpen = t0
  if (VARIANT === "before") {
    check("old build has no share toggle on the card (recorded)", true, { toggle: t0 })
  } else {
    check("share toggle on the card, says Hidden at open", t0 && /hidden/i.test(t0.text), t0)
    const b = w.getBounds()
    const zone = { x: b.x + 10, y: b.y + 10, width: b.width - 20, height: b.height - 20 }
    w.hide(); await wait(900)
    const base = viaOs(path.join(SHOTS, `${VARIANT}-base.png`))
    w.showInactive(); await wait(1500)
    const shots = []
    const shoot = async (tag) => { await wait(1200); const img = viaOs(path.join(SHOTS, `${VARIANT}-${tag}.png`)); const c = changed(img, base, d, zone); fs.writeFileSync(path.join(SHOTS, `${VARIANT}-${tag}-crop.png`), img.crop(region(img, d, { x: b.x - 30, y: b.y - 30, width: b.width + 60, height: b.height + 60 })).toPNG()); shots.push({ tag, changed: c }); return c }
    const c0 = await shoot("hidden-at-open")
    for (const [tag, want] of [["shown", false], ["hidden-again", true]]) {
      const tg = await inPage(w, TOGGLE_JS)
      const bb = w.getBounds()
      await act(`click ${osPt(bb.x + tg.x, bb.y + tg.y)}`)
      await wait(700)
      const after = await inPage(w, TOGGLE_JS)
      const c = await shoot(tag)
      check(`click the toggle -> ${want ? "Hidden" : "Shown"}: setting saved and label follows`, state.hidden === want && new RegExp(want ? "hidden" : "shown", "i").test(after.text), { hostHidden: state.hidden, text: after.text, checked: after.checked })
      res.info[`toggle-${tag}`] = after
      void c
    }
    res.info.shots = shots
    const [h0, s1, h2] = shots.map((s) => s.changed)
    // Hidden: the capture shows the wall where the card is (nearly nothing changed); shown: the card's text and frame.
    check("OS capture: hidden at open = card missing from the capture", h0 != null && h0 < 0.01, { changed: h0 })
    check("OS capture: shown = card in the capture", s1 != null && s1 > Math.max(0.03, (h0 ?? 0) * 5), { changed: s1 })
    check("OS capture: hidden again = card missing again", h2 != null && h2 < 0.01, { changed: h2 })
    check("toggle calls reached main", JSON.stringify(state.calls) === JSON.stringify([false, true]), state.calls)
  }

  // 3. The template banner's prep action.
  const prep = await inPage(w, `(() => { const b = document.querySelector('[data-testid="de-prep-open"]'); const t = document.body.innerText; return { button: b ? b.textContent.trim() : null, noPrepText: /No prep for this meeting/i.test(t) } })()`).catch((e) => ({ error: String(e) }))
  res.info.prep = prep
  if (VARIANT === "after") check("template banner shows Prep this meeting", prep && /prep this meeting/i.test(prep.button || ""), prep)
  else check("old build: banner without a prep action (recorded)", true, prep)

  // 4. Windows: the persistent window-rect helper the coached-screen follow uses reads this window's real rect.
  if (WIN && VARIANT === "after") {
    const { windowRectLoopScript } = require(path.join(HARNESS, "winrect.cjs"))
    const hwnd = w.getNativeWindowHandle()
    const h = hwnd.length >= 8 ? hwnd.readBigUInt64LE(0) : BigInt(hwnd.readUInt32LE(0))
    const enc = Buffer.from(windowRectLoopScript(), "utf16le").toString("base64")
    const exe = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    const variants = { shipped: ["-NoProfile", "-NonInteractive", "-EncodedCommand", enc], inputNone: ["-NoProfile", "-NonInteractive", "-InputFormat", "None", "-EncodedCommand", enc], command: ["-NoProfile", "-NonInteractive", "-Command", windowRectLoopScript()] }
    const conv = (r, win) => { try { return { ok: screen.screenToDipRect(win, r) } } catch (e) { return { err: String(e).slice(0, 160) } } }
    res.info.winRect = {}
    for (const [name, args] of Object.entries(variants)) {
      const t0 = Date.now()
      const ps = cp.spawn(exe, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true })
      let out = "", err = ""; ps.stdout.on("data", (x) => { out += x }); ps.stderr.on("data", (x) => { err += x })
      const reads = []
      for (let i = 0; i < 2; i++) {
        if (i === 1) { const bb = w.getBounds(); w.setBounds({ ...bb, x: bb.x + 50 }); await wait(500) }
        const before = out.length
        ps.stdin.write(`${h}\n`)
        for (let t = 0; t < 25000 && !out.slice(before).includes("\n"); t += 100) await wait(100)
        const line = out.slice(before).trim().split(/\r?\n/)[0]
        const m = /^(-?\d+),(-?\d+),(-?\d+),(-?\d+)$/.exec((line || "").trim())
        const r = m ? (([L, T, R, B]) => ({ x: L, y: T, width: R - L, height: B - T }))(m.slice(1).map(Number)) : null
        reads.push({ ms: Date.now() - t0, line, nullWin: r && conv(r, null), withWin: r && conv(r, w), bounds: w.getBounds() })
      }
      ps.stdin.end(); ps.kill()
      res.info.winRect[name] = { reads, stderr: err.slice(0, 300) }
      log(`winrect ${name}: ${JSON.stringify(res.info.winRect[name])}`)
    }
    const ok = (v) => v && v.reads.every((r) => r.nullWin && r.nullWin.ok && Math.abs(r.nullWin.ok.x - r.bounds.x) <= 2 && Math.abs(r.nullWin.ok.y - r.bounds.y) <= 2)
    check("Windows rect helper (shipped spawn + screenToDipRect(null)) answers twice and matches the window", ok(res.info.winRect.shipped), res.info.winRect.shipped)
  }
}

app.whenReady().then(async () => {
  const kill = setTimeout(() => { log("harness timeout"); save(); app.exit(0) }, 240000)
  try { await run() } catch (e) { check("harness ran", false, String(e && e.stack || e)) }
  res.info.hits = [...new Set(hits)]
  clearTimeout(kill); save(); app.exit(0)
})
