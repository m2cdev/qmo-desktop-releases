// Demo launch ROUTE check (test harness, not shipped; Youssef 2026-12-22 4:51 PM ET: "why is the old design back and not
// see through??", 4:53 PM ET: no empty card at startup). Runs the REAL built Qmo Desktop main process (out/main/index.js,
// the ref under test) on a real Mac and a real Windows machine and starts a demo meeting the way the extension to Desktop
// route does (the main window calls window.qmo.coach.show("meeting", "demo", recorded), the same IPC session.ts sends
// when the Chrome extension reports a meeting), then relays the live call's first message the way the main window's
// live session does (window.qmo.coach.send). The app's pages come from a stand-in on 127.0.0.1: the REAL demo coach page
// (the App's DemoCoachWindow, bundled from App main) and the REAL no-prep plan (skeletonPlan + chooseNoPrepOpening over
// the Map2Close workspace's approved Qmo Deal cards). No token, no real call, nothing reaches a server.
//
// The race being checked: the call server can broadcast demo_engine.plan.loaded before Desktop subscribes, so Desktop
// only gets call_started (demoEngine "on"). Scenarios:
//   A  demo meeting, recorded, call_started demoEngine on, NO plan.loaded: old panel never visible, the demo window opens
//      on the coaching screen with the opening card before anyone speaks, see-through in the OS screenshot, drag by the
//      top bar, share toggle on the card both ways (OS capture follows), share hidden = same see-through window.
//   B  same, not recorded (coach live only).
//   C  same, the plan request fails (404): the window still opens, see-through, no old panel.
//   D  v1 demo call (call_started without demoEngine): the old panel comes back after call_started (unchanged).
//   E  cold dialer call: the old panel shows at once, no demo window (cold UI unchanged).
//   F  demo meeting whose call never says: the old panel comes back on its own (bounded hold), never stuck hidden.
// env: OUT, HARNESS (page.js, plan.json), RESULT, SHOTS, USERDATA, CMD
const electron = require("electron")
const { app, BrowserWindow, screen, nativeImage, webContents } = electron
const fs = require("fs"), path = require("path"), os = require("os"), http = require("http"), cp = require("child_process")
const { OUT, HARNESS, RESULT, SHOTS, USERDATA, CMD } = process.env
const WIN = process.platform === "win32", OSN = process.platform
fs.mkdirSync(SHOTS, { recursive: true }); fs.mkdirSync(USERDATA, { recursive: true })
app.setPath("userData", USERDATA)
fs.writeFileSync(path.join(USERDATA, "prefs.json"), JSON.stringify({ detectMode: "off", openAtLogin: false }))
const res = { platform: OSN, arch: process.arch, electron: process.versions.electron, os: os.release(), checks: [], info: {}, log: [] }
const check = (name, ok, d) => { res.checks.push({ name, ok: !!ok, d }); console.log(`${ok ? "PASS" : "FAIL"} ${name}`, d !== undefined ? JSON.stringify(d).slice(0, 400) : "") }
const log = (...a) => { res.log.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")); console.log(...a) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const save = () => fs.writeFileSync(RESULT, JSON.stringify(res, null, 1))

// ---- The app's stand-in (sign-in as in stub.cjs, the old coach page, the demo coach page and its plan).
const PORT = 4799
const page = fs.readFileSync(path.join(HARNESS, "page.js"))
const PERF = process.env.PERF_ONLY === "1"
let pageName = "page.js" // perf runs swap in page-old.js / page-fix.js
const plan = fs.readFileSync(path.join(HARNESS, "plan.json"))
const OPENER = (() => { try { const j = JSON.parse(plan); const p = j.data?.plan ?? j.plan ?? j; return String(p.segments[0].lines[0].text).split(/(?<=[.?!])\s/)[0] } catch { return "\u0000" } })()
const OPENER_MSG = (() => {
  try {
    const j = JSON.parse(plan); const p = j.data?.plan ?? j.plan ?? j; const seg = [...p.segments].sort((a, b) => a.order - b.order)[0]
    const lines = seg.lines.filter((l) => l.kind !== "do" && l.kind !== "handoff").sort((a, b) => a.order - b.order).slice(0, 3).map((l) => ({ text: l.text, sources: l.sources ?? [] }))
    return { type: "demo_engine.branch.show", branchId: `open:${p.id}:1`, label: seg.title, eventType: "none", cards: [{ title: seg.title || "Opening", lines }], resumeLineId: null, tier: 1, sources: [], confidence: 1 }
  } catch { return { type: "demo_engine.branch.show", branchId: "open:x:1", label: "Opening", eventType: "none", cards: [{ title: "Opening", lines: [{ text: "\u0000", sources: [] }] }], resumeLineId: null, tier: 1, sources: [], confidence: 1 } }
})()
const user = { id: "demo-user", email: "demo@qmo.test", name: "Demo Rep", companyId: "demo-co", companyName: "Demo workspace" }
const oldCoach = `<!doctype html><html><head><meta charset=utf-8><style>body{margin:0;font-family:Arial,sans-serif;background:#0f1115;color:#eee}h1{font-size:13px;margin:14px 16px;text-transform:uppercase;color:#9aa}</style></head><body><h1>Live coach (old panel)</h1><p style="margin:16px">Listening. Cards appear as the conversation moves.</p></body></html>`
const hits = []
http.createServer((req, rsp) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`)
  hits.push(`${req.method} ${u.pathname}`)
  const json = (o, s = 200) => { rsp.writeHead(s, { "content-type": "application/json" }); rsp.end(JSON.stringify(o)) }
  if (u.pathname === "/oauth/desktop") {
    const to = new URL(u.searchParams.get("redirect_uri"))
    to.searchParams.set("code", "demo-code"); to.searchParams.set("state", u.searchParams.get("state"))
    rsp.writeHead(302, { location: to.toString() }); return rsp.end()
  }
  if (u.pathname === "/api/desktop/token") return json({ access_token: "demo-access", expires_in: 3600, refresh_token: "demo-refresh", user })
  if (u.pathname === "/api/me" || u.pathname === "/api/desktop/me") return json({ user })
  if (u.pathname === "/desktop/coach") { rsp.writeHead(200, { "content-type": "text/html" }); return rsp.end(oldCoach) }
  if (u.pathname === "/desktop/demo-coach") { rsp.writeHead(200, { "content-type": "text/html" }); return rsp.end(`<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;700&family=Sora:wght@400;500;600&display=swap"><style>:root{--font-demo-outfit:"Outfit";--font-demo-sora:"Sora"}html,body{margin:0;background:transparent;height:100%}#root{height:100%}</style></head><body><div id="root"></div><script src="/page.js"></script></body></html>`) }
  if (u.pathname === "/brand/qmo-mark-colour-dark.svg" && fs.existsSync(path.join(HARNESS, "qmo-mark-colour-dark.svg"))) { rsp.writeHead(200, { "content-type": "image/svg+xml" }); return rsp.end(fs.readFileSync(path.join(HARNESS, "qmo-mark-colour-dark.svg"))) }
  if (u.pathname === "/page.js") { rsp.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" }); return rsp.end(pageName === "page.js" ? page : fs.readFileSync(path.join(HARNESS, pageName))) }
  if (PERF && u.pathname === "/api/auth/token") return json({ token: "perf" })
  const m = /^\/api\/demo-engine\/calls\/([^/]+)\/plan$/.exec(u.pathname)
  if (m) { if (m[1] === "cs-route-np") return json({ error: "not_found" }, 404); rsp.writeHead(200, { "content-type": "application/json" }); return rsp.end(plan) }
  if (u.pathname === "/api/demo-engine/prefs") return json({})
  if (u.pathname.startsWith("/api/")) return json([])
  rsp.writeHead(404); rsp.end("not found")
}).listen(PORT, "127.0.0.1")
electron.shell.openExternal = async (u) => { await fetch(u).catch(() => {}) }

// ---- The workflow shell's input driver (CMD/NNN.cmd -> NNN.done), for the drag and the toggle click.
let seq = 0
async function act(line, ms = 30000) {
  const id = path.join(CMD, String(++seq).padStart(3, "0"))
  fs.writeFileSync(id + ".new", line); fs.renameSync(id + ".new", id + ".cmd")
  for (let t = 0; t < ms; t += 100) { if (fs.existsSync(id + ".done")) { const o = fs.readFileSync(id + ".done", "utf8"); log(`os: ${line} -> ${o}`); return o } await wait(100) }
  log(`os: ${line} (driver timeout)`); return null
}
const osPt = (x, y) => { const p = WIN ? screen.dipToScreenPoint({ x, y }) : { x, y }; return `${Math.round(p.x)} ${Math.round(p.y)}` }

// ---- OS screenshots (macOS screencapture / Windows GDI: the same path screen sharing uses).
function viaOs(file) {
  if (OSN === "darwin") cp.execFileSync("screencapture", ["-x", "-m", file])
  else if (WIN) cp.execFileSync("powershell", ["-NoProfile", "-Command",
    `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $i.Save('${file}')`])
  return nativeImage.createFromPath(file)
}
function region(img, d, r) {
  const s = img.getSize(), kx = s.width / d.bounds.width, ky = s.height / d.bounds.height
  return { x: Math.max(0, Math.round((r.x - d.bounds.x) * kx)), y: Math.max(0, Math.round((r.y - d.bounds.y) * ky)), width: Math.round(r.width * kx), height: Math.round(r.height * ky) }
}
/** Inside r: share of pixels unchanged (within 40 levels) against the same screen without the window, and brightness kept. */
function seeThrough(a, base, d, r) {
  const s = a.getSize(); if (!s.width || s.width !== base.getSize().width) return null
  const p = region(a, d, r), A = a.toBitmap(), B = base.toBitmap()
  let same = 0, n = 0, la = 0, lb = 0
  for (let y = p.y; y < Math.min(s.height, p.y + p.height); y += 2) for (let x = p.x; x < Math.min(s.width, p.x + p.width); x += 2) {
    const i = (y * s.width + x) * 4
    if (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]) <= 40) same++
    la += A[i] + A[i + 1] + A[i + 2]; lb += B[i] + B[i + 1] + B[i + 2]; n++
  }
  return { unchanged: +(same / Math.max(1, n)).toFixed(3), brightness: +(la / Math.max(1, lb)).toFixed(3) }
}
/** The window's own rendering: share of its pixels that are see-through (alpha < 250). */
async function ownAlpha(w, tag) {
  const cap = await w.webContents.capturePage(); const { width, height } = cap.getSize(), bm = cap.toBitmap()
  fs.writeFileSync(path.join(SHOTS, `${OSN}-${tag}-own.png`), cap.toPNG())
  let clear = 0, n = 0
  for (let y = 0; y < height; y += 3) for (let x = 0; x < width; x += 3) { n++; if (bm[(y * width + x) * 4 + 3] < 250) clear++ }
  lastOwn = { width, height, bm }
  return +(clear / Math.max(1, n)).toFixed(3)
}
let lastOwn = null
/** Where the card's own rendering is (nearly) clear (alpha < 64): share of the card, and share of those points where the
 *  OS screenshot shows the meeting unchanged (within 40 levels). The text panel is meant to be partly opaque to stay
 *  readable; the rest of the card must let the meeting through. */
function clearArea(a, base, r) {
  if (!lastOwn || !a || !base) return null
  const { width: cw, height: ch, bm } = lastOwn, s = a.getSize(), A = a.toBitmap(), B = base.toBitmap(), kx = s.width / d.bounds.width
  let pts = 0, clear = 0, same = 0
  for (let y = 2; y < ch - 2; y += 3) for (let x = 2; x < cw - 2; x += 3) {
    pts++; if (bm[(y * cw + x) * 4 + 3] >= 64) continue
    clear++
    const X = Math.round((r.x - d.bounds.x + (x / cw) * r.width) * kx), Y = Math.round((r.y - d.bounds.y + (y / ch) * r.height) * kx)
    if (X < 0 || Y < 0 || X >= s.width || Y >= s.height) continue
    const i = (Y * s.width + X) * 4
    if (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]) <= 40) same++
  }
  return { clearShare: +(clear / Math.max(1, pts)).toFixed(3), clearUnchanged: +(same / Math.max(1, clear)).toFixed(3) }
}
/** A fresh picture of the screen without Qmo's windows: the meeting stand-in brought back to the front first (a runner
 *  console or anything else may have come up over it), then every Qmo window hidden for the shot. */
async function freshBase(tag, w) {
  w.hide(); back.showInactive(); back.moveTop(); await wait(1200)
  const b = shotOf(`${tag}-base`)
  w.showInactive(); await wait(1200)
  return b
}

const win = (part) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(part))
const oldPanel = () => win("coach.html")
const demoWin = () => win("/desktop/demo-coach")
const inPage = (w, js) => w.webContents.executeJavaScript(js, true)
const BAR_JS = `(() => {
  const bar = document.querySelector('[data-testid="de-drag-bar"]'); if (!bar) return null
  const r = bar.getBoundingClientRect()
  for (let x = r.left + 8; x < r.right - 8; x += 4) { const y = r.top + r.height / 2, el = document.elementFromPoint(x, y); if (el && !el.closest('button,input,a,[role="switch"],select,textarea')) return { x, y } }
  return null })()`
const TOGGLE_JS = `(() => { const t = document.querySelector('[data-testid="de-share-toggle"]'); if (!t) return null; const r = t.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: t.textContent.trim() } })()`

// Every 50 ms from the Start call on: was the old opaque panel on screen, and when did the demo window show?
function watch() {
  const t0 = Date.now(), o = { oldVisibleMs: [], demoShownAt: null, stop: null }
  const iv = setInterval(() => {
    const p = oldPanel(), dw = demoWin()
    if (p && p.isVisible()) o.oldVisibleMs.push(Date.now() - t0)
    if (o.demoShownAt == null && dw && dw.isVisible()) o.demoShownAt = Date.now() - t0
  }, 50)
  o.stop = () => { clearInterval(iv); return { oldFirstVisibleMs: o.oldVisibleMs[0] ?? null, oldVisibleSamples: o.oldVisibleMs.length, demoShownAtMs: o.demoShownAt } }
  return o
}

let main, resyncs = 0, base = null, d = null, back = null
async function startDemo(id, recorded, started) {
  const w = watch()
  await main.webContents.executeJavaScript(`window.qmo.coach.show("meeting", "demo", ${recorded})`)
  await wait(300) // the live session connects and the server answers with call_started
  if (started) await main.webContents.executeJavaScript(`window.qmo.coach.send(${JSON.stringify(started)})`)
  return w
}
async function endCall(id) {
  await main.webContents.executeJavaScript(`window.qmo.coach.send(${JSON.stringify({ type: "call_ended", callSessionId: id })})`).catch(() => {})
  await main.webContents.executeJavaScript("window.qmo.coach.hide()").catch(() => {})
  for (let t = 0; t < 5000 && (demoWin() || (oldPanel() && oldPanel().isVisible())); t += 200) await wait(200)
  await wait(800)
}
const shotOf = (tag) => viaOs(path.join(SHOTS, `${OSN}-${tag}.png`))
const crop = (img, r, tag) => fs.writeFileSync(path.join(SHOTS, `${OSN}-${tag}-crop.png`), img.crop(region(img, d, { x: r.x - 30, y: r.y - 30, width: r.width + 60, height: r.height + 60 })).toPNG())


// ---- Dec 23 (Youssef 6:10 AM "i was always talking about desktop app"): readability of the card in the three states a rep
// sees on a demo (no-prep startup, live guidance, a show-me answer, the small screen), measured in the OS screenshot of the real window.
const SEG = (() => { try { const j = JSON.parse(plan); return (j.data?.plan ?? j.plan ?? j).segments || [] } catch { return [] } })()
const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) }
const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
function pixels(img, r) {
  const s = img.getSize(), p = region(img, d, r), B = img.toBitmap(), out = []
  for (let y = p.y; y < Math.min(s.height, p.y + p.height); y++) for (let x = p.x; x < Math.min(s.width, p.x + p.width); x++) { const i = (y * s.width + x) * 4; out.push([B[i + 2], B[i + 1], B[i]]) }
  return out
}
function textContrast(P) {
  const L = P.map(([r, g, b]) => lum(r, g, b)).sort((a, b) => a - b)
  const bins = new Array(50).fill(0); for (const l of L) bins[Math.min(49, Math.floor(l * 50))]++
  const bg = (bins.indexOf(Math.max(...bins)) + 0.5) / 50, darkBg = bg < 0.5
  const text = darkBg ? L[Math.floor(L.length * 0.99)] : L[Math.floor(L.length * 0.01)]
  return { bgLum: +bg.toFixed(3), textLum: +text.toFixed(3), ratio: +ratio(bg, text).toFixed(2), darkBg }
}
const isYellow = ([r, g, b]) => r > 220 && g > 170 && g < 230 && b < 90
/** The card's panel in screen coordinates: the drag bar's nearest ancestor that paints a background. */
const PANEL_JS = `(() => { const bar = document.querySelector('[data-testid="de-drag-bar"]'), pan = document.querySelector('[data-testid="de-panel"]'); if (bar && pan) { const a = bar.getBoundingClientRect(), b = pan.getBoundingClientRect(), x = Math.min(a.left, b.left), y = Math.min(a.top, b.top); return { x, y, width: Math.max(a.right, b.right) - x, height: Math.max(a.bottom, b.bottom) - y, bg: getComputedStyle(pan).backgroundColor, redo: true } } let el = document.querySelector('[data-testid="de-drag-bar"]'); while (el && el !== document.body) { const bg = getComputedStyle(el).backgroundColor; if (bg && !/rgba\\(0, 0, 0, 0\\)|transparent/.test(bg)) { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height, bg } } el = el.parentElement } return null })()`
const FOCUS_JS = `(() => { const f = document.querySelector('[data-testid="de-focus"]'); if (!f) return null; const r = f.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } })()`
const btnJs = (label) => `(() => { const b = [...document.querySelectorAll('button')].find((e) => e.getAttribute('aria-label') === ${JSON.stringify(label)} || e.textContent.trim() === ${JSON.stringify(label)}); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: b.textContent.trim() } })()`
async function measure(w, tag, shot) {
  const wb = w.getBounds(), panel = await inPage(w, PANEL_JS).catch(() => null), focus = await inPage(w, FOCUS_JS).catch(() => null)
  const at = (r, k = 4) => r && { x: wb.x + r.x + k, y: wb.y + r.y + k, width: Math.max(1, r.width - 2 * k), height: Math.max(1, r.height - 2 * k) }
  const P = panel ? pixels(shot, at(panel)) : [], F = focus ? pixels(shot, at(focus)) : []
  const out = { panel, panelContrast: P.length ? textContrast(P) : null, focusContrast: F.length ? textContrast(F) : null, yellowQ: P.filter(isYellow).length }
  if (panel) crop(shot, at(panel, 0), `${tag}-panel`)
  res.info.states = res.info.states || {}; res.info.states[tag] = out; log(`state ${tag}`, out)
  return out
}
async function onBackdrop(html, fn) {
  await back.loadURL("data:text/html," + encodeURIComponent(html)); back.showInactive(); back.moveTop(); await wait(1000)
  try { return await fn() } finally { await back.loadURL("data:text/html," + encodeURIComponent(MEETING)); await wait(600) }
}
const BACKDROPS = {
  stripes: `<body style="margin:0;height:100vh;background:repeating-linear-gradient(45deg,#000 0 6px,#fff 6px 12px)"></body>`,
  light: `<body style="margin:0;height:100vh;background:#f5f5f2"><div style="margin:12%;height:60%;background:#ffffff;border:1px solid #ddd;font:22px Arial;color:#222;padding:20px">Slide: Quarterly review, light theme</div></body>`,
  dark: `<body style="margin:0;height:100vh;background:#0b0d10"></body>`,
}
const MEETING = `<body style="margin:0;height:100vh;background:linear-gradient(135deg,#8aa0b4,#4d5d6c 60%,#2f3b46)"><div style="position:absolute;left:30%;top:18%;width:40%;height:70%;border-radius:45% 45% 40% 40%;background:radial-gradient(circle at 50% 40%,#e7c3a3,#b98b6a 70%)"></div><div style="position:absolute;left:4%;bottom:6%;font:28px Arial;color:#fff">Prospect (meeting stand-in)</div></body>`
const readable = (m) => m && m.panelContrast && m.panelContrast.ratio >= 4.5 && (!m.focusContrast || m.focusContrast.ratio >= 4.5)
const libCard = (code, stage, name, text) => ({ type: "demo_engine.branch.show", branchId: `lib:${code}:1`, label: stage, eventType: "none", cards: [{ title: name, lines: [{ text, sources: [`card:${code}`] }] }], resumeLineId: null, tier: 1, sources: [`card:${code}`], confidence: 0.9 })
const MARK_JS = `(() => { const m = document.querySelector('[data-testid="de-qmo-mark"]'); if (!m) return null; const r = m.getBoundingClientRect(); return { src: m.getAttribute("src"), loaded: m.complete && m.naturalWidth > 0, w: Math.round(r.width), h: Math.round(r.height) } })()`
const SAY_JS = `(() => { const e = document.querySelector('[data-testid="de-say"]'); return e ? e.innerText : null })()`
async function cardStates(tag, id, w) {
  const send = (o) => main.webContents.executeJavaScript(`window.qmo.coach.send(${JSON.stringify({ callSessionId: id, ...o })})`)
  // 1. No-prep startup (nothing said yet): the opener card.
  const fonts = await inPage(w, `document.fonts.ready.then(() => [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family + " " + f.weight))`).catch((e) => String(e))
  res.info.fontsLoaded = fonts
  check(`${tag}: the card's Qmo fonts (Outfit text, Sora labels) are the ones drawn`, Array.isArray(fonts) && fonts.some((f) => /Outfit/.test(f)) && fonts.some((f) => /Sora/.test(f)), fonts)
  let s = shotOf(`${tag}-state-startup`); const m0 = await measure(w, "startup", s)
  const mark = await inPage(w, MARK_JS).catch(() => null)
  check(`${tag}: no-prep startup: text readable (>= 4.5:1) and the official Qmo mark drawn (de-qmo-mark loaded)`, readable(m0) && mark && mark.loaded && /qmo-mark/.test(mark.src) && mark.w >= 16, { ...m0, mark })
  // 2. Dec 23 (Youssef: "remove the timer/tracker progression", "doesn't wait for me to read the card"): a tracker
  // position update does not put a walk line on the top card; the top card shows only the library card the picker chose.
  if (SEG.length >= 3) {
    const sg = SEG[2], covered = [...SEG[0].lines, ...SEG[1].lines].map((l) => l.id)
    await send({ type: "demo_engine.position.update", segmentId: sg.id, lineId: sg.lines[0].id, segmentIndex: 2, segmentCount: SEG.length, progress: 0.3, covered, skipped: [], source: "tracker" })
    await wait(1500)
    let t = await inPage(w, "document.body.innerText").catch(() => "")
    const lead = String(sg.lines[0].text).slice(0, 40)
    const say0 = await inPage(w, SAY_JS).catch(() => null)
    check(`${tag}: a tracker step change alone puts no walk line on the top card`, !(say0 || "").includes(lead), { lead, say: say0, text: t.slice(0, 300) })
    await send(libCard("DL-LBL-40", "Label", "Who signs off", "Sounds like it is you and your VP of sales. What does he need to see before he says yes?"))
    await wait(1500)
    const say1 = await inPage(w, SAY_JS).catch(() => null)
    t = await inPage(w, "document.body.innerText").catch(() => "")
    check(`${tag}: live guidance: the picked library card's line is the one big line on the top card`, /VP of sales/.test(say1 || "") && !/Proof|Ask back/.test(say1 || ""), { say: say1, text: t.slice(0, 400) })
    s = shotOf(`${tag}-state-guidance`); const m1 = await measure(w, "guidance", s)
    check(`${tag}: live guidance: text readable (>= 4.5:1) over the meeting`, readable(m1), m1)
    await send({ type: "demo_engine.branch.show", branchId: "b-h1", label: "Pricing question", eventType: "question", cards: [{ title: "Answer", lines: [{ text: "Pricing is per seat; let me show the workflow first, then walk the numbers with you.", sources: [] }] }, { title: "Ask back", lines: [{ text: "Who else would weigh in on cost?", sources: [], kind: "ask" }] }], resumeLineId: sg.lines[1] ? sg.lines[1].id : null, tier: 1, sources: [], confidence: 0.9 })
    await wait(1500)
    t = await inPage(w, "document.body.innerText").catch(() => "")
    check(`${tag}: live guidance: a prospect question shows its answer card`, /Pricing is per seat/.test(t), t.slice(0, 400))
    const heard = await inPage(w, `(() => { const h = document.querySelector('[data-testid="de-heard"]'); if (!h) return null; const r = h.getBoundingClientRect(), p = document.querySelector('[data-testid="de-panel"]').getBoundingClientRect(); return { text: h.innerText, right: Math.round(p.right - r.right), left: Math.round(r.left - p.left) } })()`).catch(() => null)
    check(`${tag}: the top card keeps only what to say (no heard bubble on it; Youssef Dec 23 "Just keep what to say")`, !heard, heard)
    s = shotOf(`${tag}-state-branch`); const m2 = await measure(w, "branch", s)
    check(`${tag}: live guidance (answer card): text readable (>= 4.5:1) over the meeting`, readable(m2), m2)
    for (const [k, html] of Object.entries(BACKDROPS)) {
      const m = await onBackdrop(html, async () => { await wait(600); return measure(w, `branch-${k}`, shotOf(`${tag}-state-branch-${k}`)) })
      check(`${tag}: live guidance over a ${k} backdrop: text readable (>= 4.5:1)`, readable(m), m)
    }
    await send({ type: "demo_engine.branch.clear", branchId: "b-h1", reason: "addressed" }); await wait(800)
  }
  // 3. Dec 23 redo (Youssef: "there shouldnt be buttons for navigiating the call it should be auto based on what the prospect
  // says"): nothing on the card moves the call, and the card moves on its own. No OS click happens in this whole step.
  const acts0 = seq
  const ctl = await inPage(w, `(() => [...document.querySelectorAll('button,[role="button"],a')].filter((e) => e.getClientRects().length).map((e) => ({ tag: e.tagName, role: e.getAttribute("role"), label: e.getAttribute("aria-label") || e.textContent.trim(), testid: e.getAttribute("data-testid") })))()`).catch(() => null)
  const VIEW = new Set(["de-share-toggle", "de-settings-button", "de-view-track", "de-view-prep", "de-transcript-toggle", "de-speaker-toggle"])
  const nav = (ctl || []).filter((c) => !VIEW.has(c.testid))
  const t3 = await inPage(w, "document.body.innerText").catch(() => "")
  check(`${tag}: no call navigation on the card (only share, settings, the sidebar's Track/Prep views and the transcript collapse; no Walkthrough, Up next, Next or Back)`, Array.isArray(ctl) && nav.length === 0 && !/walkthrough|up next|then back to|back to say/i.test(t3), { controls: ctl, text: t3.slice(0, 300) })
  // Sidebar and top card are independent (Youssef Dec 23 "left sidebar and top card should not be connected"), and the
  // transcript collapses. DOM clicks only (no OS click), after the no-click bar above was measured. A library card is on
  // screen first so there is a line to say to measure.
  await send(libCard("DL-LBL-40", "Label", "Who signs off", "Sounds like it is you and your VP of sales. What does he need to see before he says yes?")); await wait(1000)
  const lay = await inPage(w, `(() => { const r = (id) => { const e = document.querySelector('[data-testid="' + id + '"]'); if (!e) return null; const b = e.getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), bottom: Math.round(b.bottom) } }; const say = document.querySelector('[data-testid="de-say"]'), side = document.querySelector('[data-testid="de-checklist"]'); return { say: r("de-say"), checklist: r("de-checklist"), transcript: r("de-transcript"), sayInSide: !!(say && side && side.contains(say)) } })()`).catch(() => null)
  check(`${tag}: left sidebar and top card are separate elements (the line to say is not inside the sidebar)`, lay && lay.say && !lay.sayInSide, lay)
  const tOpen = await inPage(w, `document.querySelector('[data-testid="de-transcript"]')?.getAttribute('data-open')`).catch(() => null)
  await inPage(w, `document.querySelector('[data-testid="de-transcript-toggle"]')?.click()`).catch(() => null); await wait(600)
  const tShut = await inPage(w, `document.querySelector('[data-testid="de-transcript"]')?.getAttribute('data-open')`).catch(() => null)
  await inPage(w, `document.querySelector('[data-testid="de-transcript-toggle"]')?.click()`).catch(() => null); await wait(600)
  const tBack = await inPage(w, `document.querySelector('[data-testid="de-transcript"]')?.getAttribute('data-open')`).catch(() => null)
  check(`${tag}: the live transcript collapses and opens again`, tOpen === "true" && tShut === "false" && tBack === "true", { tOpen, tShut, tBack })
  shotOf(`${tag}-state-followed`)
  // A "can you show me" answer (several steps) shows at once, all of it, no click.
  await send({ type: "demo_engine.branch.show", branchId: "b-see", label: "Show me the dashboard", eventType: "question", cards: [{ title: "Answer", lines: [{ text: "Sure, here is the manager dashboard you asked about.", sources: [] }] }, { title: "Proof", lines: [{ text: "Each rep's talk ratio and next steps update after every call.", sources: [] }] }, { title: "Ask back", lines: [{ text: "Is this the view your managers would use each morning?", sources: [], kind: "ask" }] }], resumeLineId: null, tier: 1, sources: [], confidence: 0.9 })
  await wait(1200)
  const t4 = await inPage(w, "document.body.innerText").catch(() => "")
  check(`${tag}: a show-me request shows its whole answer at once (3 steps, no click)`, /manager dashboard you asked about/.test(t4) && /talk ratio/.test(t4) && /managers would use each morning/.test(t4), t4.slice(0, 400))
  let s4 = shotOf(`${tag}-state-showme`); const m4 = await measure(w, "showme", s4)
  check(`${tag}: show-me answer: text readable (>= 4.5:1) over the meeting`, readable(m4), m4)
  await send({ type: "demo_engine.branch.clear", branchId: "b-see", reason: "addressed" }); await wait(800)
  check(`${tag}: no OS click was needed for any of it`, seq === acts0, { clicks: seq - acts0 })
  // Small screen (Windows 1024 x 768 opens the card at 260 x 360): the line to say fits, nothing is cut off.
  await send(libCard("DL-CLR-27", "Clarify", "Who else", "Besides you and your VP, who else would want a say before you roll this out to the team?")); await wait(1000)
  const big = w.getBounds()
  w.setBounds({ ...big, width: 260, height: 360 }); await wait(1500)
  const fit = await inPage(w, `(() => { const q = (id) => { const e = document.querySelector('[data-testid="' + id + '"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) } }; return { vw: innerWidth, vh: innerHeight, panel: q("de-panel"), say: q("de-say"), bar: q("de-drag-bar") } })()`).catch(() => null)
  const sb = w.getBounds(); s4 = shotOf(`${tag}-state-small`); crop(s4, sb, `${tag}-small`); const m5 = await measure(w, "small", s4)
  check(`${tag}: small screen (260 x 360 card): the line to say is whole inside the card and the card inside its window`, fit && fit.say && fit.panel && fit.say.bottom <= fit.panel.bottom && fit.panel.bottom <= fit.vh + 1 && fit.panel.right <= fit.vw + 1 && fit.say.right <= fit.panel.right, { bounds: sb, ...fit })
  check(`${tag}: small screen: text readable (>= 4.5:1)`, readable(m5), m5)
  w.setBounds(big); await wait(1000)
}

async function demoScenario(tag, id, recorded, { interact = false, planOk = true, states = false } = {}) {
  const r0 = resyncs
  const wt = await startDemo(id, recorded, { type: "call_started", callSessionId: id, demoEngine: "on", coachMode: "demo" })
  let w = null
  for (let t = 0; t < 10000 && !(w && w.isVisible()); t += 100) { w = demoWin(); await wait(100) }
  await wait(3000)
  const seen = wt.stop()
  res.info[tag] = { seen, resyncs: resyncs - r0 }
  check(`${tag}: old opaque panel never on screen`, seen.oldVisibleSamples === 0, seen)
  check(`${tag}: demo window opens without plan.loaded`, w && w.isVisible(), { demoShownAtMs: seen.demoShownAtMs })
  if (!w) {
    const p = oldPanel()
    if (p && p.isVisible()) { const fb = await freshBase(`${tag}-old`, p); const s = shotOf(`${tag}-old-panel`); crop(s, p.getBounds(), `${tag}-old-panel`); const own = await ownAlpha(p, `${tag}-old-panel`); res.info[tag].oldPanel = { bounds: p.getBounds(), seeThrough: seeThrough(s, fb, d, p.getBounds()), ownSeeThrough: own, clearArea: clearArea(s, fb, p.getBounds()) }; log(`${tag} old panel`, res.info[tag].oldPanel) }
    await endCall(id); return
  }
  check(`${tag}: asks the live session for the call's state again (resync)`, resyncs - r0 >= 1, { resyncs: resyncs - r0 })
  const b = w.getBounds(), wa = d.workArea
  check(`${tag}: on the coaching screen`, b.x >= wa.x - 2 && b.y >= wa.y - 2 && b.x + b.width <= wa.x + wa.width + 2 && b.y + b.height <= wa.y + wa.height + 2, { bounds: b, workArea: wa })
  const text = await inPage(w, "document.body.innerText").catch((e) => String(e))
  res.info[tag].text = text.slice(0, 1200)
  if (planOk) {
    // Dec 23: the opener is whatever the harness plan's first line is (a team greeting card comes first when approved, App #2207).
    // Dec 23 library picker (Youssef: "no hardcoded agenda", "see what the prospect said and come up with the best card"):
    // before anyone speaks there is no scripted opener on the top card, only the listening state.
    // Dec 24 (brief 2026-12-23 "show the approved prepared opener at launch, no timer, no forced recitation"): before anyone
    // speaks the engine sends the approved prep's opening lines as the first card (realtime showOpener, branch "open:<plan>").
    // The top card shows them with no countdown or read gate, and they go when the engine takes them down.
    check(`${tag}: before the opener arrives the card is in its listening state`, /Listening/.test(text), { text: text.slice(0, 300) })
    const sendO = (o) => main.webContents.executeJavaScript(`window.qmo.coach.send(${JSON.stringify({ callSessionId: id, ...o })})`)
    await sendO(OPENER_MSG); await wait(1200)
    const t0 = await inPage(w, "document.body.innerText").catch((e) => String(e))
    res.info[tag].opener = t0.slice(0, 600)
    check(`${tag}: before anyone speaks the top card shows the approved prep's opener, no timer or read gate`, t0.includes(OPENER) && !/\b\d{1,2}:\d{2}\b|seconds? left|read (it|this) (first|now)/i.test(t0), { opener: OPENER, text: t0.slice(0, 300) })
    shotOf(`${tag}-opener`)
    await sendO({ type: "demo_engine.branch.clear", branchId: OPENER_MSG.branchId, reason: "stale" }); await wait(1000)
    const t1 = await inPage(w, "document.body.innerText").catch((e) => String(e))
    check(`${tag}: the opener goes when the engine takes it down (back to listening)`, !t1.includes(OPENER) && /Listening/.test(t1), { text: t1.slice(0, 300) })
  } else {
    check(`${tag}: plan unavailable state renders (no crash)`, text.trim().length > 0, text.slice(0, 300))
  }
  // Share shown: the OS screenshot (what a screen share sends) has the card, and the meeting shows through it.
  await main.webContents.executeJavaScript("window.qmo.coach.setHidden(false)"); await wait(1200)
  const fb = await freshBase(tag, w)
  const shown = shotOf(`${tag}-shared`); crop(shown, w.getBounds(), `${tag}-shared`)
  // Dec 23 redo: the card is a pill bar and a panel sized to what it says; the rest of the window draws nothing. The
  // "darkened" bar is measured over the card itself, the "untouched where it draws nothing" bar over the whole window.
  const cardR = await inPage(w, PANEL_JS).catch(() => null), wb0 = w.getBounds()
  const st = seeThrough(shown, fb, d, cardR && cardR.redo ? { x: wb0.x + cardR.x + 4, y: wb0.y + cardR.y + 4, width: cardR.width - 8, height: cardR.height - 8 } : wb0)
  const alphaShown = await ownAlpha(w, `${tag}-shared`)
  const ca = clearArea(shown, fb, w.getBounds())
  res.info[tag].shared = { seeThrough: st, ownSeeThrough: alphaShown, clearArea: ca }
  // Revised Dec 22 after run 51190148382: the first bar (40% of the card fully clear) counted the readable text plate as
  // blocking; it is tinted, not opaque. Measured now: share of the card that lets the meeting through at all (alpha < 250),
  // the meeting unchanged where the card draws nothing, and brightness kept. The old panel measures 6% / n.a. / 44-62%.
  // Dec 23: App #2212 (Youssef Dec 22 6:36 PM "invisible, hard to read") made the default a solid Qmo panel at 0.9, so the
  // Dec 22 see-through bar no longer applies. Checked now: with share shown the card IS in the OS capture (the meeting under
  // it changes), and it is a readable panel (brightness behind the text well under the meeting's), the meeting around it untouched.
  check(`${tag}: share shown: the card is in the OS screenshot as a readable panel (meeting under it changed, darkened to <= 60%, untouched where the card draws nothing)`, st && ca && st.unchanged <= 0.5 && st.brightness <= 0.6 && ca.clearUnchanged >= 0.85, { ...st, ...ca, ownSeeThrough: alphaShown })
  check(`${tag}: share shown: card is in the capture (not empty)`, st && st.unchanged < 0.995, st)
  // Share hidden: the same window, still see-through in its own rendering; the OS capture leaves it out.
  await main.webContents.executeJavaScript("window.qmo.coach.setHidden(true)"); await wait(1200)
  const fh = await freshBase(`${tag}-h`, w)
  const hid = shotOf(`${tag}-hidden`); crop(hid, w.getBounds(), `${tag}-hidden`)
  const sh = seeThrough(hid, fh, d, w.getBounds())
  const alphaHidden = await ownAlpha(w, `${tag}-hidden`)
  res.info[tag].hidden = { capture: sh, ownSeeThrough: alphaHidden, sameWindow: demoWin() === w, visibleToRep: w.isVisible() }
  // Dec 23: the ">= 40% clear" bar came from the Dec 22 see-through look. Since App #2212 (Youssef: "invisible, hard to
  // read") the card is a solid readable panel, and a small card is mostly text, so that share is no longer a goal. What is
  // checked: hiding from the share keeps the very same window on the rep's screen and draws it the same way.
  check(`${tag}: share hidden: still on the rep's screen, the same window drawn the same way (own rendering within 2 points)`, demoWin() === w && w.isVisible() && Math.abs(alphaHidden - alphaShown) <= 0.02, { alphaShown, alphaHidden })
  check(`${tag}: share hidden: left out of the OS capture`, sh && sh.unchanged >= 0.97, sh)
  await main.webContents.executeJavaScript("window.qmo.coach.setHidden(false)"); await wait(800)
  if (states) { await freshBase(`${tag}-s`, w); await cardStates(tag, id, w) }
  if (interact) {
    const bar = await inPage(w, BAR_JS).catch(() => null)
    w.setBounds({ ...w.getBounds(), x: wa.x + Math.round(wa.width * 0.4), y: wa.y + 80 }); await wait(800)
    const b0 = w.getBounds()
    if (bar) { await act(`drag ${osPt(b0.x + bar.x, b0.y + bar.y)} ${osPt(b0.x + bar.x - 180, b0.y + bar.y + 120)}`); await wait(900) }
    const b1 = w.getBounds()
    // Dec 23: the wide card is 640 x 600, and Windows' 1024 x 720 work area stops a drag at its bottom edge (run 51385960297:
    // y 80 -> 120 = bottom 720). Expect the move the screen allows.
    const dyOk = Math.max(0, Math.min(120, wa.y + wa.height - (b0.y + b0.height)))
    check(`${tag}: OS mouse drag by the top bar moves the card`, bar && Math.abs(b1.x - b0.x + 180) <= 24 && Math.abs(b1.y - b0.y - dyOk) <= 24 && b1.y > b0.y, { from: b0, to: b1, bar, dyOk })
    const t1 = await inPage(w, TOGGLE_JS).catch(() => null)
    if (t1) { const bb = w.getBounds(); await act(`click ${osPt(bb.x + t1.x, bb.y + t1.y)}`); await wait(1500) }
    const t2 = await inPage(w, TOGGLE_JS).catch(() => null)
    const fa = await freshBase(`${tag}-t`, w)
    const after = shotOf(`${tag}-toggled`); const sa = seeThrough(after, fa, d, w.getBounds())
    check(`${tag}: share toggle on the card: one OS click hides it from the capture`, t1 && /shown/i.test(t1.text) && t2 && /hidden/i.test(t2.text) && sa && sa.unchanged >= 0.97, { before: t1, after: t2, capture: sa })
  }
  await endCall(id)
}


// ---- G: CPU cost (Youssef 2026-12-23 11:21 AM ET "its blasting my ac fans"). The same demo window with the old page and the
// fixed page, idle and while the prospect talks (an interim word every 200 ms over the page's own call socket), measured
// with Electron's own per-process CPU (app.getAppMetrics: main, renderer, GPU). PERF_ONLY=1 runs only this.
const socks = new Set()
const wsFrame = (str) => { const b = Buffer.from(str); const h = b.length < 126 ? Buffer.from([0x81, b.length]) : Buffer.from([0x81, 126, b.length >> 8, b.length & 255]); return Buffer.concat([h, b]) }
if (PERF) http.createServer((q, r) => { r.writeHead(426); r.end() }).on("upgrade", (req, sock) => {
  const key = req.headers["sec-websocket-key"]; const acc = require("crypto").createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64")
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acc}\r\n\r\n`)
  socks.add(sock); sock.on("data", () => {}); sock.on("close", () => socks.delete(sock)); sock.on("error", () => socks.delete(sock))
}).listen(4802, "127.0.0.1")
const bcast = (o) => { const f = wsFrame(JSON.stringify(o)); for (const k of socks) { try { k.write(f) } catch {} } }
// cumulativeCPUUsage (seconds since start) when Electron has it, else percentCPUUsage (since the previous call) averaged.
const cpuNow = () => { const by = {}, pct = {}; let cum = true; for (const m of app.getAppMetrics()) { const k = m.type === "Utility" ? `Utility:${m.serviceName || m.name || ""}` : m.type; if (typeof m.cpu.cumulativeCPUUsage !== "number") cum = false; by[k] = (by[k] || 0) + (m.cpu.cumulativeCPUUsage || 0); pct[k] = (pct[k] || 0) + (m.cpu.percentCPUUsage || 0) } return { by, pct, cum } }
const cpuDelta = (a, b, secs) => { const o = {}; let tot = 0; for (const k of new Set([...Object.keys(a.by), ...Object.keys(b.by), ...Object.keys(b.pct)])) { const v = a.cum && b.cum ? ((b.by[k] || 0) - (a.by[k] || 0)) / secs * 100 : (b.pct[k] || 0); o[k] = Math.round(v * 10) / 10; tot += v } o.total = Math.round(tot * 10) / 10; o.how = a.cum && b.cum ? "cumulative" : "percent"; return o }
const WORDS = "we have about forty people in IT and every week someone leaves and we spend hours figuring out which accounts they still have access to across all the tools".split(" ")
async function perfScenario(name) {
  pageName = name; const id = `cs-perf-${name.replace(/\W/g, "")}`
  const wt = await startDemo(id, true, { type: "call_started", callSessionId: id, demoEngine: "on", coachMode: "demo" })
  let w = null
  for (let t = 0; t < 15000 && !(w && w.isVisible()); t += 100) { w = demoWin(); await wait(100) }
  wt.stop()
  if (!w) { check(`G ${name}: demo window opened`, false); return null }
  await wait(4000)
  const a = d.workArea; w.setBounds({ x: a.x + a.width - 680, y: a.y + 40, width: 640, height: 600 }); await wait(1500)
  const send = (o) => main.webContents.executeJavaScript(`window.qmo.coach.send(${JSON.stringify({ callSessionId: id, ...o })})`)
  if (SEG.length >= 3) { const sg = SEG[2]; await send({ type: "demo_engine.position.update", segmentId: sg.id, lineId: sg.lines[0].id, segmentIndex: 2, segmentCount: SEG.length, progress: 0.3, covered: [], skipped: [], source: "tracker" }) }
  await wait(1500)
  const info = await inPage(w, `({ socket: ${socks.size}, layout: document.querySelector('[data-testid="de-layout"]')?.getAttribute('data-layout') ?? null, blurs: [...document.querySelectorAll('*')].map((e) => getComputedStyle(e).backdropFilter).filter((v) => v && v !== 'none').length, size: [innerWidth, innerHeight] })`).catch((e) => String(e))
  const IDLE = 15, TALK = 20
  let c0 = cpuNow(); await wait(IDLE * 1000); const idle = cpuDelta(c0, cpuNow(), IDLE)
  c0 = cpuNow(); const end = Date.now() + TALK * 1000; let q = 1, n = 0, spk = "prospect", wi = 0
  while (Date.now() < end) { n++; bcast({ type: "utterance", callSessionId: id, seq: q++, speaker: spk, text: WORDS.slice(wi, wi + (n % 12 || 12)).join(" "), isFinal: n % 12 === 0 }); if (n % 12 === 0) { spk = spk === "prospect" ? "rep" : "prospect"; wi = (wi + 12) % 20 } await wait(200) }
  const talk = cpuDelta(c0, cpuNow(), TALK)
  const heard = await inPage(w, `document.querySelector('[data-testid="de-heard"]')?.textContent?.slice(0, 80) ?? null`).catch(() => null)
  const sh = shotOf(`G-${name}`); try { crop(sh, w.getBounds(), `G-${name}`) } catch {}
  const r = { page: name, info, idle, talk, heard }; res.info[`G ${name}`] = r; log("G", JSON.stringify(r))
  check(`G ${name}: the call socket delivered the prospect's words to the card`, info && info.socket > 0 && !!heard, { socket: info && info.socket, heard })
  await endCall(id)
  return r
}
async function perfRun() {
  const old = await perfScenario("page-old.js"); const fix = await perfScenario("page-fix.js")
  if (old && fix) {
    const pair = (x) => Math.round((x.Tab || 0) + (x.GPU || 0) + (x.Browser || 0))
    res.info.G = { oldTalk: old.talk.total, fixTalk: fix.talk.total, oldIdle: old.idle.total, fixIdle: fix.idle.total }
    check("G fixed page: no backdrop blur in the desktop window", fix.info && fix.info.blurs === 0, { old: old.info && old.info.blurs, fix: fix.info && fix.info.blurs })
    check("G while the prospect talks the fixed page uses less CPU than the old page (renderer + GPU + main)", pair(fix.talk) < pair(old.talk), { old: old.talk, fix: fix.talk })
    check("G idle: the fixed page is no heavier than the old page", pair(fix.idle) <= pair(old.idle) + 3, { old: old.idle, fix: fix.idle })
  }
}

async function run() {
  main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("index.html"))
  for (let t = 0; t < 20000 && !main; t += 250) { await wait(250); main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("index.html")) }
  for (let t = 0; t < 20000 && main.webContents.isLoading(); t += 250) await wait(250)
  main.hide()
  const send = main.webContents.send.bind(main.webContents)
  main.webContents.send = (ch, ...a) => { if (ch === "coach:resync") resyncs++; return send(ch, ...a) }
  const u = await main.webContents.executeJavaScript("window.qmo.signIn()").catch((e) => String(e))
  check("signed in through the stand-in (demo user, no token)", u && u.email === "demo@qmo.test", u && u.email)
  await main.webContents.executeJavaScript("window.qmo.coach.setHidden(false)").catch(() => {})
  d = screen.getPrimaryDisplay(); const a = d.workArea
  res.info.display = { bounds: d.bounds, workArea: a, scaleFactor: d.scaleFactor }
  // A still meeting picture behind everything (a face-like shape on a lit wall), so see-through shows as unchanged pixels.
  back = new BrowserWindow({ ...a, frame: false, show: false, backgroundColor: "#5a6b7a", focusable: false })
  await back.loadURL("data:text/html," + encodeURIComponent(`<body style="margin:0;height:100vh;background:linear-gradient(135deg,#8aa0b4,#4d5d6c 60%,#2f3b46)"><div style="position:absolute;left:30%;top:18%;width:40%;height:70%;border-radius:45% 45% 40% 40%;background:radial-gradient(circle at 50% 40%,#e7c3a3,#b98b6a 70%)"></div><div style="position:absolute;left:4%;bottom:6%;font:28px Arial;color:#fff">Prospect (meeting stand-in)</div></body>`))
  back.showInactive(); await wait(1500)
  base = shotOf("base")
  if (PERF) { await perfRun(); return }

  await demoScenario("A recorded", "cs-route-a", true, { interact: true, states: true })
  await demoScenario("B coach only", "cs-route-b", false)
  await demoScenario("C plan request fails", "cs-route-np", true, { planOk: false })

  // D: a v1 demo call (the server did not run the Demo Engine): the old panel, as before.
  {
    const w = await startDemo("cs-route-v1", true, { type: "call_started", callSessionId: "cs-route-v1", coachMode: "demo" })
    await wait(2500); const s = w.stop()
    check("D v1 demo: old panel comes back after call_started (unchanged)", s.oldVisibleSamples > 0 && s.demoShownAtMs == null, s)
    await endCall("cs-route-v1")
  }
  // E: a cold dialer call: old panel at once, no demo window.
  {
    const w = watch()
    await main.webContents.executeJavaScript(`window.qmo.coach.show("dialer", "cold_call", true)`)
    await wait(300); await main.webContents.executeJavaScript(`window.qmo.coach.send(${JSON.stringify({ type: "call_started", callSessionId: "cs-route-cold", coachMode: "cold_call" })})`)
    await wait(2500); const s = w.stop()
    check("E cold call: old cold panel shows at once, no demo window (cold UI unchanged)", s.oldFirstVisibleMs != null && s.oldFirstVisibleMs < 2000 && s.demoShownAtMs == null, s)
    const p = oldPanel(); if (p) { const sh = shotOf("E-cold"); crop(sh, p.getBounds(), "E-cold") }
    await endCall("cs-route-cold")
  }
  // F: a demo meeting whose call never says which coach runs it: the old panel comes back on its own.
  {
    const w = await startDemo("cs-route-silent", true, null)
    await wait(7500); const s = w.stop()
    check("F demo meeting, call silent: old panel comes back on its own (bounded hold, never stuck hidden)", s.oldFirstVisibleMs != null && s.oldFirstVisibleMs >= 3000 && s.oldFirstVisibleMs <= 7000, s)
    await endCall("cs-route-silent")
  }
}

app.whenReady().then(async () => {
  const kill = setTimeout(() => { log("harness timeout"); save(); app.exit(0) }, 480000)
  await wait(4000)
  try { await run() } catch (e) { check("harness ran", false, String(e && e.stack || e)) }
  res.info.hits = [...new Set(hits)]
  clearTimeout(kill); save(); fs.writeFileSync(path.join(CMD, "stop"), "1"); app.exit(0)
})
try { res.info.app = JSON.parse(fs.readFileSync(path.join(OUT, "..", "package.json"), "utf8")).version } catch {}
require(path.join(OUT, "main/index.js"))
