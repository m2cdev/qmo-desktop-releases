// Native check (test harness, not shipped). Runs the REAL built Qmo Desktop main process (out/main/index.js) on a
// real macOS or Windows runner, with the real bubble, coach panel, settings IPC and global shortcut. Sign-in is
// replayed: qmo:user answers a test user and qmo:api answers from ext-check/fixture.json, so no token or secret is
// used, and QMO_APP_URL / QMO_REALTIME_URL point at a closed local port so nothing reaches a server.
// PHASE=1: bubble transparency on the OS compositor, audio/capture resources, content protection, the manual-mode
//          Start call button, then sets a custom Start / End call shortcut through the app's own IPC and quits.
// PHASE=2: relaunch on the same userData: the shortcut persisted and is registered; the workflow shell focuses
//          TextEdit / Notepad and sends the keys at OS level (KEYS_READY / KEYS_DONE files); did the call toggle fire?
// env: OUT, FIXTURE, RESULT, SHOTS, USERDATA, PHASE, KEYS_READY, KEYS_DONE, KEYS_LOG
const electron = require("electron")
const { app, BrowserWindow, ipcMain, globalShortcut, desktopCapturer, nativeImage, screen, systemPreferences } = electron
const fs = require("fs"), path = require("path"), cp = require("child_process")
const OUT = process.env.OUT, PHASE = process.env.PHASE || "1", SHOTS = process.env.SHOTS || ".", RESULT = process.env.RESULT
const MAC = process.platform === "darwin", WIN = process.platform === "win32"
const ACCEL = "CommandOrControl+Alt+K"
fs.mkdirSync(SHOTS, { recursive: true })
app.setPath("userData", process.env.USERDATA)
const prior = PHASE === "2" && fs.existsSync(RESULT) ? JSON.parse(fs.readFileSync(RESULT, "utf8")) : null
const res = prior || { platform: process.platform, arch: process.arch, electron: process.versions.electron, os: require("os").release(), steps: [], checks: [], api: [] }
const log = (s, d) => { res.steps.push({ phase: PHASE, at: new Date().toISOString(), s, ...(d !== undefined ? { d } : {}) }); console.log(`[${PHASE}] ${s}`, d !== undefined ? JSON.stringify(d).slice(0, 400) : "") }
const check = (name, ok, d) => { res.checks.push({ phase: PHASE, name, ok: !!ok, d }); console.log(`${ok ? "PASS" : "FAIL"} ${name}`, d !== undefined ? JSON.stringify(d).slice(0, 400) : "") }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const save = () => fs.writeFileSync(RESULT, JSON.stringify(res, null, 2))
const sh = (cmd, args, opts = {}) => { const r = cp.spawnSync(cmd, args, { encoding: "utf8", timeout: 60000, ...opts }); return { code: r.status, out: (r.stdout || "").slice(0, 6000), err: (r.stderr || "").slice(0, 2000) + (r.error ? String(r.error) : "") } }
const PS = WIN ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : null

// ---- Replay: the app thinks a test rep is signed in; no token, no network.
const fixture = JSON.parse(fs.readFileSync(process.env.FIXTURE, "utf8"))
const USER = { id: "native-check-user", email: "native-check@example.invalid", name: "Native Check", companyId: "native-check-co", companyName: "Native Check" }
const used = new Map()
function api(method, p, body) {
  const k = `${method} ${p} ${body === undefined ? "" : JSON.stringify(body)}`
  const all = fixture.answers.filter((a) => a.key === k)
  const i = used.get(k) || 0; used.set(k, i + 1)
  const a = all[Math.min(i, all.length - 1)]
  if (res.api.length < 200) res.api.push(`${k.slice(0, 160)} -> ${a ? a.status : "not recorded (599)"}`)
  return a ? { ok: a.status < 400, status: a.status, body: a.body } : { ok: false, status: 599, body: { error: { message: "not in fixture" } } }
}
const OVERRIDE = {
  "qmo:user": () => USER,
  "qmo:signIn": () => USER,
  "qmo:token": () => "replay-no-token",
  "qmo:api": (_e, m, p, b) => api(m, p, b),
  "qmo:media": () => ({ ok: false, status: 599, body: null }),
  "coach:web": () => null,
}
const handlers = {}
const realHandle = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (ch, fn) => { handlers[ch] = OVERRIDE[ch] || fn; return realHandle(ch, handlers[ch]) }
const invoke = (ch, ...a) => handlers[ch]({ sender: null }, ...a)

// The call toggle: the shortcut's callback (wrapped here) and the "dialer:toggle" the main process sends the main window.
const fired = { shortcut: [], toggleToMain: [] }
try {
  const realReg = globalShortcut.register.bind(globalShortcut)
  globalShortcut.register = (acc, cb) => realReg(acc, () => { fired.shortcut.push({ acc, at: new Date().toISOString() }); cb() })
  log("globalShortcut.register wrapped")
} catch (e) { log("could not wrap globalShortcut.register", String(e)) }
app.on("browser-window-created", (_e, w) => {
  const send = w.webContents.send.bind(w.webContents)
  w.webContents.send = (ch, ...a) => { if (ch === "dialer:toggle") fired.toggleToMain.push({ url: w.webContents.getURL().split("/").pop(), at: new Date().toISOString() }); return send(ch, ...a) }
  w.webContents.on("console-message", (_ev, level, message) => { if (level >= 3 && res.steps.length < 400) res.steps.push({ console: message.slice(0, 200) }) })
})

// Prefs for a fresh install, with the bubble at a known spot (phase 1 only; phase 2 keeps what phase 1 saved).
if (PHASE === "1") {
  fs.mkdirSync(process.env.USERDATA, { recursive: true })
  fs.writeFileSync(path.join(process.env.USERDATA, "prefs.json"), JSON.stringify({ detectMode: "off", coachHidden: false, showBubble: true, openAtLogin: false, bubblePos: { x: 300, y: 300 } }))
}

const win = (part) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(part))
async function waitWin(part, ms = 20000) { for (let t = 0; t < ms; t += 250) { const w = win(part); if (w && !w.webContents.isLoading() && w.isVisible()) return w; await wait(250) } return win(part) }

// ---- OS screenshot (the real compositor), decoded with nativeImage (BGRA).
function osShot(name) {
  const file = path.join(SHOTS, `${process.platform}-${name}.png`)
  let r
  if (MAC) r = sh("screencapture", ["-x", "-m", file])
  else if (WIN) {
    const ps = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Windows.Forms,System.Drawing; Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public class D { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'; [D]::SetProcessDPIAware() | Out-Null; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $bmp.Save('${file.replace(/'/g, "''")}',[System.Drawing.Imaging.ImageFormat]::Png); "$($b.Width)x$($b.Height)"`
    r = sh(PS, ["-NoProfile", "-Command", ps])
  } else r = sh("import", ["-window", "root", file])
  const img = fs.existsSync(file) ? nativeImage.createFromPath(file) : null
  return { file: path.basename(file), cmd: r, img: img && !img.isEmpty() ? img : null }
}
const px = (bmp, w, x, y) => { const i = (y * w + x) * 4; return { b: bmp[i], g: bmp[i + 1], r: bmp[i + 2], a: bmp[i + 3] } }
const isMagenta = (p) => p.r > 170 && p.g < 110 && p.b > 170

// Compare the bubble's own alpha map (capturePage) with what the compositor shows over a magenta window behind it.
async function transparencyProbe(bubble, name) {
  const cap = await bubble.webContents.capturePage()
  const { width: cw, height: ch } = cap.getSize(), cb = cap.toBitmap()
  const clear = [], solid = []
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const p = px(cb, cw, x, y); if (p.a === 0) clear.push([x / cw, y / ch]); else if (p.a >= 250 && p.r > 200 && p.g > 200) solid.push([x / cw, y / ch]) }
  const b = bubble.getBounds(), d = screen.getDisplayMatching(b)
  const shot = osShot(name)
  const out = { bounds: b, scaleFactor: d.scaleFactor, displayBounds: d.bounds, capture: { w: cw, h: ch, clearPx: clear.length, solidPx: solid.length }, osShot: { file: shot.file, code: shot.cmd.code, err: shot.cmd.err.slice(0, 500), out: shot.cmd.out.slice(0, 200) } }
  if (!shot.img) return { ...out, error: "no OS screenshot" }
  const { width: iw, height: ih } = shot.img.getSize(), ib = shot.img.toBitmap()
  const sx = iw / d.bounds.width
  out.osShot.size = `${iw}x${ih}`; out.osShot.scale = sx
  const at = ([u, v]) => { const x = Math.round((b.x - d.bounds.x + u * b.width) * sx), y = Math.round((b.y - d.bounds.y + v * b.height) * sx); return x >= 0 && y >= 0 && x < iw && y < ih ? px(ib, iw, x, y) : null }
  const pick = (arr, n) => arr.filter((_, i) => i % Math.max(1, Math.floor(arr.length / n)) === 0).slice(0, n)
  const cs = pick(clear, 200).map(at).filter(Boolean), ss = pick(solid, 200).map(at).filter(Boolean)
  out.clearShowsBackground = `${cs.filter(isMagenta).length}/${cs.length}`
  out.markHidesBackground = `${ss.filter((p) => !isMagenta(p)).length}/${ss.length}`
  out.cornerPixel = at([1 / 64, 1 / 64]); out.controlOutsideBubble = (() => { const x = Math.round((b.x - d.bounds.x - 20) * sx), y = Math.round((b.y - d.bounds.y + 32) * sx); return px(ib, iw, x, y) })()
  out.clearRatio = cs.length ? cs.filter(isMagenta).length / cs.length : 0
  out.solidRatio = ss.length ? ss.filter((p) => !isMagenta(p)).length / ss.length : 0
  // The same through Chromium's desktopCapturer (the path the app's own recorder uses).
  try {
    const src = (await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: Math.round(d.bounds.width * d.scaleFactor), height: Math.round(d.bounds.height * d.scaleFactor) } })).find((s) => s.display_id === String(d.id)) || null
    if (src && !src.thumbnail.isEmpty()) {
      const t = src.thumbnail, { width: tw, height: th } = t.getSize(), tb = t.toBitmap(), tx = tw / d.bounds.width
      fs.writeFileSync(path.join(SHOTS, `${process.platform}-${name}-desktopCapturer.png`), t.toPNG())
      const at2 = ([u, v]) => { const x = Math.round((b.x - d.bounds.x + u * b.width) * tx), y = Math.round((b.y - d.bounds.y + v * b.height) * tx); return x >= 0 && y >= 0 && x < tw && y < th ? px(tb, tw, x, y) : null }
      const c2 = pick(clear, 200).map(at2).filter(Boolean), s2 = pick(solid, 200).map(at2).filter(Boolean)
      out.desktopCapturer = { size: `${tw}x${th}`, clearShowsBackground: `${c2.filter(isMagenta).length}/${c2.length}`, markHidesBackground: `${s2.filter((p) => !isMagenta(p)).length}/${s2.length}` }
    } else out.desktopCapturer = { error: "no screen source or empty thumbnail" }
  } catch (e) { out.desktopCapturer = { error: String(e) } }
  return out
}

async function phase1() {
  const main = await waitWin("index.html"); const bubble = await waitWin("bubble.html")
  log("windows", BrowserWindow.getAllWindows().map((w) => ({ url: w.webContents.getURL().split("/").pop(), visible: w.isVisible(), bounds: w.getBounds() })))
  if (!bubble) { check("bubble window opened", false); return }
  main?.hide()
  // The built main bundle's own bubble options (transparent / backgroundColor), plus what the live window reports.
  const src = fs.readFileSync(path.join(OUT, "main/index.js"), "utf8")
  const opt = (src.match(/bubble = new [\w.]*BrowserWindow\(\{[\s\S]{0,700}?\}\);/) || [""])[0]
  const props = { builtOptions: { transparent: /transparent:\s*true/.test(opt), backgroundColor: (opt.match(/backgroundColor:\s*"([^"]+)"/) || [])[1] || null, hasShadow: (opt.match(/hasShadow:\s*(\w+)/) || [])[1] || null, focusable: (opt.match(/focusable:\s*(\w+)/) || [])[1] || null },
    live: { getBackgroundColor: bubble.getBackgroundColor(), hasShadow: bubble.hasShadow(), isAlwaysOnTop: bubble.isAlwaysOnTop(), isFocusable: bubble.isFocusable(), bounds: bubble.getBounds(), isContentProtected: typeof bubble.isContentProtected === "function" ? bubble.isContentProtected() : "n/a (Electron " + process.versions.electron + ")" } }
  log("bubble props", props)
  check("bubble: BrowserWindow is transparent with a clear background", props.builtOptions.transparent && props.builtOptions.backgroundColor === "#00000000", props)
  // A solid magenta window behind the bubble.
  const b = bubble.getBounds()
  const bg = new BrowserWindow({ x: b.x - 40, y: b.y - 40, width: b.width + 80, height: b.height + 80, frame: false, show: false, focusable: false, skipTaskbar: true, backgroundColor: "#FF00FF", hasShadow: false })
  await bg.loadURL("data:text/html,<body style='margin:0;background:%23FF00FF'></body>")
  bg.showInactive(); bubble.moveTop(); await wait(2500)
  const t = await transparencyProbe(bubble, "bubble-over-magenta")
  fs.writeFileSync(path.join(SHOTS, `${process.platform}-bubble-capturePage.png`), (await bubble.webContents.capturePage()).toPNG())
  log("transparency", t)
  const bgVisible = t.controlOutsideBubble && isMagenta(t.controlOutsideBubble)
  check("bubble: on the real compositor the corners show the window behind and the Q mark covers it", bgVisible && t.clearRatio >= 0.9 && t.solidRatio >= 0.9, { clearShowsBackground: t.clearShowsBackground, markHidesBackground: t.markHidesBackground, corner: t.cornerPixel, control: t.controlOutsideBubble, osShot: t.osShot, desktopCapturer: t.desktopCapturer, error: t.error })

  // Controls: is it the bubble, or any transparent Electron window on this machine? Two plain transparent windows (not
  // resizable: Electron documents that a resizable transparent window may stop being transparent) with a
  // small white dot (one with the bubble's own options), each over its own magenta window; pixels away from the dot
  // should be magenta.
  try {
    const gpu = { status: app.getGPUFeatureStatus(), info: await app.getGPUInfo("basic").then((g) => ({ gpuDevice: g.gpuDevice, auxAttributes: g.auxAttributes && { glRenderer: g.auxAttributes.glRenderer, glVendor: g.auxAttributes.glVendor } })).catch((e) => String(e)) }
    log("gpu", gpu); res.gpu = gpu
    const html = "data:text/html,<html style='background:transparent'><body style='margin:0;background:transparent'><div style='position:absolute;left:24px;top:24px;width:16px;height:16px;border-radius:8px;background:white'></div></body></html>"
    const ctl = {}
    for (const [name, x, extra] of [["plain", 520, { resizable: false }], ["bubbleOptions", 700, { resizable: false, alwaysOnTop: true, skipTaskbar: true, fullscreenable: false, hasShadow: false, focusable: false, ...(WIN ? { type: "toolbar" } : {}) }]]) {
      const back = new BrowserWindow({ x: x - 40, y: 260, width: 144, height: 144, frame: false, show: false, focusable: false, skipTaskbar: true, backgroundColor: "#FF00FF", hasShadow: false })
      await back.loadURL("data:text/html,<body style='margin:0;background:%23FF00FF'></body>"); back.showInactive()
      const w = new BrowserWindow({ x, y: 300, width: 64, height: 64, frame: false, transparent: true, backgroundColor: "#00000000", show: false, ...extra })
      await w.loadURL(html); w.showInactive(); w.moveTop(); if (extra.alwaysOnTop) w.setAlwaysOnTop(true, "floating")
      ctl[name] = { win: w, back }
    }
    await wait(2000)
    const shot = osShot("control-transparent-windows")
    if (shot.img) {
      const { width: iw } = shot.img.getSize(), ib = shot.img.toBitmap(), d = screen.getPrimaryDisplay(), sx = iw / d.bounds.width
      const pts = [[10, 10], [32, 8], [8, 32], [54, 54], [32, 54], [20, 44]]
      const out = {}
      for (const [name, { win: w }] of Object.entries(ctl)) { const b = w.getBounds(); const ps = pts.map(([u, v]) => px(ib, iw, Math.round((b.x + u) * sx), Math.round((b.y + v) * sx))); out[name] = { magenta: `${ps.filter(isMagenta).length}/${ps.length}`, samples: ps.map((p) => `${p.r},${p.g},${p.b}`) } }
      log("control transparent windows", out); res.controlTransparency = out
      check("control: a plain transparent Electron window (no Qmo code) is see-through on this machine", out.plain.magenta === `${pts.length}/${pts.length}` && out.bubbleOptions.magenta === `${pts.length}/${pts.length}`, out)
    } else check("control: a plain transparent Electron window (no Qmo code) is see-through on this machine", false, { error: "no OS screenshot", cmd: shot.cmd })
    for (const { win: w, back } of Object.values(ctl)) { w.close(); back.close() }
  } catch (e) { check("control: a plain transparent Electron window (no Qmo code) is see-through on this machine", false, String(e && e.stack || e)) }

  // ---- Resources: audio devices (app + OS), capture sources, content protection.
  const r = {}
  try { const s = await desktopCapturer.getSources({ types: ["window", "screen"], thumbnailSize: { width: 0, height: 0 } }); r.desktopCapturer = { count: s.length, screens: s.filter((x) => x.id.startsWith("screen")).length, windows: s.filter((x) => x.id.startsWith("window")).length, names: s.slice(0, 15).map((x) => `${x.id.split(":")[0]}: ${x.name}`) } } catch (e) { r.desktopCapturer = { error: String(e) } }
  if (MAC) { r.screenAccess = systemPreferences.getMediaAccessStatus("screen"); r.micAccess = systemPreferences.getMediaAccessStatus("microphone"); r.accessibilityTrusted = systemPreferences.isTrustedAccessibilityClient(false) }
  const probe = `(async () => { const o = {}; const list = async () => (await navigator.mediaDevices.enumerateDevices()).map((d) => ({ kind: d.kind, label: d.label, id: d.deviceId ? d.deviceId.slice(0, 8) : '' }));
    try { o.before = await list() } catch (e) { o.beforeError = String(e) }
    try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); o.getUserMedia = s.getAudioTracks().map((t) => ({ label: t.label, state: t.readyState, settings: t.getSettings() })); s.getTracks().forEach((t) => t.stop()) } catch (e) { o.getUserMedia = { error: e.name + ': ' + e.message } }
    try { o.after = await list() } catch (e) { o.afterError = String(e) } return o })()`
  try { r.appAudio = main ? await main.webContents.executeJavaScript(probe) : { error: "no main window" } } catch (e) { r.appAudio = { error: String(e) } }
  r.osAudio = MAC ? sh("system_profiler", ["SPAudioDataType"]) : WIN ? sh(PS, ["-NoProfile", "-Command", "Get-CimInstance Win32_SoundDevice | Format-Table -AutoSize Name,Status | Out-String -Width 200; Get-PnpDevice -Class AudioEndpoint -ErrorAction SilentlyContinue | Format-Table -AutoSize Status,FriendlyName | Out-String -Width 200; Get-Service Audiosrv,AudioEndpointBuilder | Format-Table -AutoSize Name,Status | Out-String -Width 200"]) : null
  if (MAC) r.osAudioSwitch = sh("bash", ["-lc", "ioreg -r -c IOAudioEngine -l | grep -c IOAudioEngine || true"])
  log("resources", r)
  const inputs = (r.appAudio.after || r.appAudio.before || []).filter((d) => d.kind === "audioinput"), outputs = (r.appAudio.after || r.appAudio.before || []).filter((d) => d.kind === "audiooutput")
  check("resources: the app sees at least one audio input and one audio output device", inputs.length > 0 && outputs.length > 0, { inputs, outputs, getUserMedia: r.appAudio.getUserMedia, os: (r.osAudio && (r.osAudio.out || r.osAudio.err) || "").slice(0, 1500) })
  check("resources: desktopCapturer lists the screen", r.desktopCapturer && r.desktopCapturer.screens > 0, r.desktopCapturer)
  // Content protection: "Hide the coach from screen share" (coach:setHidden) on the bubble; the compositor capture should now skip it.
  try {
    await invoke("coach:setHidden", true); await wait(1500)
    const hiddenProbe = await transparencyProbe(bubble, "bubble-content-protected")
    const prot = { isContentProtected: typeof bubble.isContentProtected === "function" ? bubble.isContentProtected() : "n/a", markShowsBackgroundNow: `${hiddenProbe.solidRatio !== undefined ? Math.round((1 - hiddenProbe.solidRatio) * 100) : "?"}% of mark pixels show magenta`, osShot: hiddenProbe.osShot, desktopCapturer: hiddenProbe.desktopCapturer }
    log("content protection on", prot)
    check("resources: setContentProtection(true) hides the bubble from an OS screen capture", t.solidRatio >= 0.9 && hiddenProbe.solidRatio !== undefined && hiddenProbe.solidRatio < 0.2, { ...prot, note: t.solidRatio >= 0.9 ? undefined : "not judged: the mark was not visible over the magenta window before protection was turned on" })
    await invoke("coach:setHidden", false); await wait(500)
  } catch (e) { check("resources: setContentProtection(true) hides the bubble from an OS screen capture", false, String(e)) }
  bg.close()
  res.resources = r

  // ---- Manual mode: a cold-call session that only starts calls by hand shows the full-width Start call button.
  try {
    await invoke("coach:show", "dialer", "cold_call", true)
    ipcMain.emit("dialer:state", { sender: main && main.webContents }, { active: true, phase: "waiting", calls: 0, manualOnly: true })
    const coach = await waitWin("coach.html"); await wait(2500)
    ipcMain.emit("dialer:state", { sender: main && main.webContents }, { active: true, phase: "waiting", calls: 0, manualOnly: true })
    await wait(800)
    const read = () => coach.webContents.executeJavaScript(`(() => { const b = document.querySelector('.coach-act-btn'); if (!b) return { found: false, buttons: [...document.querySelectorAll('button')].map((x) => x.innerText.trim()).filter(Boolean) };
      const r = b.getBoundingClientRect(), cs = getComputedStyle(b); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { found: true, text: b.innerText.trim(), disabled: b.disabled, rect: { x: r.x, y: r.y, w: r.width, h: r.height }, innerWidth: window.innerWidth, innerHeight: window.innerHeight, display: cs.display, visibility: cs.visibility, opacity: cs.opacity, hitTest: !!top && (top === b || b.contains(top)) } })()`)
    const before = await read()
    const cb = coach.getBounds(), onScreen = screen.getAllDisplays().some((d) => { const a = d.workArea; return cb.x >= a.x && cb.y >= a.y && cb.x + cb.width <= a.x + a.width && cb.y + cb.height <= a.y + a.height })
    fs.writeFileSync(path.join(SHOTS, `${process.platform}-coach-manual.png`), (await coach.webContents.capturePage()).toPNG())
    const os1 = osShot("coach-manual-screen")
    log("manual button", { before, coachBounds: cb, coachVisible: coach.isVisible(), onScreen, osShot: os1.file })
    check("manual mode: the coach panel shows the full-width Start call button, visible and on screen", before.found && /start/i.test(before.text) && before.rect.w >= before.innerWidth * 0.8 && before.rect.h > 0 && before.display !== "none" && before.visibility === "visible" && Number(before.opacity) > 0 && before.hitTest && coach.isVisible() && onScreen, { ...before, coachBounds: cb, onScreen })
    // A real click on the button (OS-level input into the panel), then the app's own chain: dialer:toggle -> main window.
    const n0 = fired.toggleToMain.length
    const x = Math.round(before.rect.x + before.rect.w / 2), y = Math.round(before.rect.y + before.rect.h / 2)
    coach.webContents.sendInputEvent({ type: "mouseMove", x, y }); coach.webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 }); coach.webContents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 })
    await wait(1500)
    const toggled = fired.toggleToMain.length > n0
    const realState = invoke("dialer:getState")
    // The main window's dialer has no server in replay, so the harness plays its next state ("starting") the way the dialer publishes it.
    ipcMain.emit("dialer:state", { sender: main && main.webContents }, { active: true, phase: "starting", calls: 0, manualOnly: true })
    await wait(800)
    const after = await read()
    fs.writeFileSync(path.join(SHOTS, `${process.platform}-coach-connecting.png`), (await coach.webContents.capturePage()).toPNG())
    log("manual click", { toggled, toggles: fired.toggleToMain.slice(n0), stateAfterClickBeforeReplay: realState, after })
    check("manual mode: clicking Start call sends the call toggle and the button moves to Connecting…", toggled && after.found && /connect/i.test(after.text) && after.disabled, { toggled, stateAfterClick: realState, after, note: "replay: no dialer server, so 'starting' is published by the harness after the toggle reached the main window" })
    ipcMain.emit("dialer:state", { sender: main && main.webContents }, { active: false, phase: "waiting", calls: 0, manualOnly: true })
    await invoke("coach:hide")
  } catch (e) { check("manual mode: Start call button", false, String(e && e.stack || e)) }

  // ---- Custom shortcut through the app's own settings IPC, then quit.
  const info0 = invoke("dialer:shortcutInfo")
  const set = invoke("dialer:setShortcut", ACCEL)
  const info1 = invoke("dialer:shortcutInfo")
  const prefs = JSON.parse(fs.readFileSync(path.join(process.env.USERDATA, "prefs.json"), "utf8"))
  log("shortcut set", { before: info0, set, after: info1, prefsCallShortcut: prefs.callShortcut })
  check("shortcut: dialer:setShortcut accepts a custom shortcut and saves it", set && set.ok && info1.accel === ACCEL && prefs.callShortcut === ACCEL, { set, info1, prefsCallShortcut: prefs.callShortcut })
}

async function phase2() {
  const main = await waitWin("index.html"); await waitWin("bubble.html"); main?.hide()
  const prefs = JSON.parse(fs.readFileSync(path.join(process.env.USERDATA, "prefs.json"), "utf8"))
  const info = invoke("dialer:shortcutInfo")
  check("shortcut: after quit and relaunch the custom shortcut is still the one in use", info.accel === ACCEL && prefs.callShortcut === ACCEL, { info, prefsCallShortcut: prefs.callShortcut })
  // A cold-call session is on (the shortcut is only armed then), the same calls the dialer makes.
  ipcMain.emit("dialer:state", { sender: main && main.webContents }, { active: true, phase: "waiting", calls: 0, manualOnly: true })
  const armed = await invoke("dialer:arm", true)
  const reg = globalShortcut.isRegistered(ACCEL)
  check("shortcut: armed and registered with the OS (globalShortcut.isRegistered)", reg && !!armed, { armedLabel: armed, isRegistered: reg })
  if (MAC) log("accessibility trusted (Electron)", systemPreferences.isTrustedAccessibilityClient(false))
  // The workflow shell focuses TextEdit / Notepad and sends the keys at OS level, then writes KEYS_DONE.
  const n0 = fired.shortcut.length, t0 = fired.toggleToMain.length
  fs.writeFileSync(process.env.KEYS_READY, new Date().toISOString())
  for (let t = 0; t < 150000 && !fs.existsSync(process.env.KEYS_DONE); t += 500) await wait(500)
  await wait(1500)
  // Re-publish: the main window's own dialer may have published "inactive" since, which ignores the toggle (not the key).
  const keys = fs.existsSync(process.env.KEYS_LOG) ? fs.readFileSync(process.env.KEYS_LOG, "utf8").slice(0, 3000) : "no keys log"
  osShot("after-os-keys")
  const got = { shortcutCallbacks: fired.shortcut.slice(n0), toggleToMain: fired.toggleToMain.slice(t0), stillRegistered: globalShortcut.isRegistered(ACCEL), keysDone: fs.existsSync(process.env.KEYS_DONE), keysLog: keys }
  log("os keys", got)
  check("shortcut: OS-level keys pressed in another app fire the Start call handler", got.shortcutCallbacks.length > 0 && got.toggleToMain.length > 0, got)
}

app.whenReady().then(async () => {
  await wait(4000)
  try { await (PHASE === "1" ? phase1() : phase2()) } catch (e) { check(`phase ${PHASE} ran without an error`, false, String(e && e.stack || e)) }
  save()
  console.log(`phase ${PHASE} done`)
  app.quit(); setTimeout(() => app.exit(0), 5000)
})
require(path.join(OUT, "main/index.js"))
