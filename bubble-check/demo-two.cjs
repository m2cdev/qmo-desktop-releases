// Demo TWO-WINDOWS check (test harness, not shipped; Youssef 2026-12-23 4:13 PM ET: Track and Prep and the card must be two
// separate pop-ups, Track and Prep on the left edge, the card top middle, each draggable and resizable). Runs the REAL built
// Qmo Desktop main process on a real Mac and a real Windows machine, starts a demo meeting the way the extension route does,
// and checks the two windows. The pages come from a stand-in on 127.0.0.1 (the App's real DemoCoachWindow bundled from App
// main with the ?view= split). Controlled harness run, not a real call. Also works on the 0.1.150 single-window package
// (baseline): it then reports one window and skips the pair checks. PERF_ONLY=1 measures CPU idle and while a prospect talks.
// env: OUT, HARNESS (page.js, plan.json, optional page-perf.js), RESULT, SHOTS, USERDATA, CMD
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
const user = { id: "demo-user", email: "demo@qmo.test", name: "Demo Rep", companyId: "demo-co", companyName: "Demo workspace" }
const OPENER_MSG = (() => {
  try {
    const j = JSON.parse(plan); const p = j.data?.plan ?? j.plan ?? j; const seg = [...p.segments].sort((a, b) => a.order - b.order)[0]
    const lines = seg.lines.filter((l) => l.kind !== "do" && l.kind !== "handoff").sort((a, b) => a.order - b.order).slice(0, 3).map((l) => ({ text: l.text, sources: l.sources ?? [] }))
    return { type: "demo_engine.branch.show", branchId: `open:${p.id}:1`, label: seg.title, eventType: "none", cards: [{ title: seg.title || "Opening", lines }], resumeLineId: null, tier: 1, sources: [], confidence: 1 }
  } catch { return { type: "demo_engine.branch.show", branchId: "open:x:1", label: "Opening", eventType: "none", cards: [{ title: "Opening", lines: [{ text: "\u0000", sources: [] }] }], resumeLineId: null, tier: 1, sources: [], confidence: 1 } }
})()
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
const socks = new Set()
let upgrades = 0
const wsFrame = (str) => { const b = Buffer.from(str); const h = b.length < 126 ? Buffer.from([0x81, b.length]) : Buffer.from([0x81, 126, b.length >> 8, b.length & 255]); return Buffer.concat([h, b]) }
if (PERF) http.createServer((q, r) => { r.writeHead(426); r.end() }).on("upgrade", (req, sock) => {
  const key = req.headers["sec-websocket-key"]; const acc = require("crypto").createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64")
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acc}\r\n\r\n`)
  upgrades++; socks.add(sock); sock.on("data", (b) => { if (b.length && (b[0] & 0x0f) === 8) { try { sock.end(Buffer.from([0x88, 0])) } catch {} } }); sock.on("close", () => socks.delete(sock)); sock.on("error", () => socks.delete(sock))
}).listen(4802, "127.0.0.1")
const bcast = (o) => { const f = wsFrame(JSON.stringify(o)); for (const k of socks) { try { k.write(f) } catch {} } }
// cumulativeCPUUsage (seconds since start) when Electron has it, else percentCPUUsage (since the previous call) averaged.
const cpuNow = () => { const by = {}, pct = {}; let cum = true; for (const m of app.getAppMetrics()) { const k = m.type === "Utility" ? `Utility:${m.serviceName || m.name || ""}` : m.type; if (typeof m.cpu.cumulativeCPUUsage !== "number") cum = false; by[k] = (by[k] || 0) + (m.cpu.cumulativeCPUUsage || 0); pct[k] = (pct[k] || 0) + (m.cpu.percentCPUUsage || 0) } return { by, pct, cum } }
const cpuDelta = (a, b, secs) => { const o = {}; let tot = 0; for (const k of new Set([...Object.keys(a.by), ...Object.keys(b.by), ...Object.keys(b.pct)])) { const v = a.cum && b.cum ? ((b.by[k] || 0) - (a.by[k] || 0)) / secs * 100 : (b.pct[k] || 0); o[k] = Math.round(v * 10) / 10; tot += v } o.total = Math.round(tot * 10) / 10; o.how = a.cum && b.cum ? "cumulative" : "percent"; return o }
const WORDS = "we have about forty people in IT and every week someone leaves and we spend hours figuring out which accounts they still have access to across all the tools".split(" ")
const MEETING = `<body style="margin:0;height:100vh;background:linear-gradient(135deg,#8aa0b4,#4d5d6c 60%,#2f3b46)"><div style="position:absolute;left:30%;top:18%;width:40%;height:70%;border-radius:45% 45% 40% 40%;background:radial-gradient(circle at 50% 40%,#e7c3a3,#b98b6a 70%)"></div><div style="position:absolute;left:4%;bottom:6%;font:28px Arial;color:#fff">Prospect (meeting stand-in)</div></body>`
const demoWins = () => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.webContents.getURL().includes("/desktop/demo-coach"))
const viewOf = (w) => new URL(w.webContents.getURL()).searchParams.get("view")
const pair = () => { const ws = demoWins(); return { card: ws.find((w) => viewOf(w) === "card") || null, track: ws.find((w) => viewOf(w) === "track") || null, all: ws } }
const FIT_JS = `(() => { const de = document.documentElement; const say = document.querySelector('[data-testid="de-say"]'); const sr = say ? say.getBoundingClientRect() : null; return { innerW: innerWidth, innerH: innerHeight, scrollW: de.scrollWidth, scrollH: de.scrollHeight, say: say ? { w: Math.round(sr.width), h: Math.round(sr.height), px: getComputedStyle(say).fontSize, bottom: Math.round(sr.bottom) } : null, handles: document.querySelectorAll('[data-de-resize]').length, tabs: [...document.querySelectorAll('button')].map((b) => b.textContent.trim()).filter((t) => /^(Track|Prep)$/.test(t)), has: { prep: !!document.querySelector('[data-testid="de-prep"]'), card: !!document.querySelector('[data-testid="de-panel"]'), transcript: !!document.querySelector('[data-testid="de-transcript"]') }, text: document.body.innerText.slice(0, 400) } })()`
const PLAN_SENT = () => SEG.length ? SEG : []
const SEG = (() => { try { const j = JSON.parse(plan); return (j.data?.plan ?? j.plan ?? j).segments || [] } catch { return [] } })()
const fromPage = (w, edge, dx, dy) => inPage(w, `(async () => { const b = window.qmoDemoEngine; if (!b) return false; b.resize(${JSON.stringify(edge)}, "start", 0, 0); for (let i = 1; i <= 6; i++) { b.resize(${JSON.stringify(edge)}, "move", ${dx} * i / 6, ${dy} * i / 6); await new Promise((r) => setTimeout(r, 40)) } b.resize(${JSON.stringify(edge)}, "end", ${dx}, ${dy}); return true })()`)

async function openCall(id) {
  const t = await startDemo(id, true, { type: "call_started", callSessionId: id, demoEngine: "on", coachMode: "demo" })
  for (let t0 = 0; t0 < 20000; t0 += 200) { const p = pair(); if (p.all.length >= 2 && p.all.every((w) => w.isVisible())) break; if (p.all.length === 1 && t0 > 8000) break; await wait(200) }
  t.stop(); await wait(2500)
  return pair()
}

async function twoWindows() {
  const wa = d.workArea, id = "cs-two-a"
  const P = await openCall(id)
  res.info.windows = P.all.map((w) => ({ view: viewOf(w), bounds: w.getBounds(), visible: w.isVisible(), focusable: w.isFocusable(), alwaysOnTop: w.isAlwaysOnTop() }))
  if (!P.card || !P.track) {
    check(`baseline (single window build): ${P.all.length} demo window(s), no view split`, P.all.length === 1 && !P.card && !P.track, res.info.windows)
    await endCall(id); return
  }
  const { card, track } = P
  check("two separate windows exist for the demo call (one card, one track and prep)", P.all.length === 2 && card !== track, res.info.windows)
  const cb = card.getBounds(), tb = track.getBounds()
  check("Track and Prep window is docked to the left screen edge", Math.abs(tb.x - wa.x) <= 8 && tb.height >= 240, { tb, wa })
  check("card is top middle of the screen", Math.abs((cb.x + cb.width / 2) - (wa.x + wa.width / 2)) <= 24 && cb.y - wa.y <= 60 && cb.y >= wa.y - 4, { cb, wa })
  check("the two windows do not overlap", cb.x >= tb.x + tb.width || cb.y >= tb.y + tb.height || tb.x >= cb.x + cb.width || tb.y >= cb.y + cb.height, { cb, tb })
  check("neither window steals focus from the meeting (not focused)", !card.isFocused() && !track.isFocused(), { card: card.isFocused(), track: track.isFocused() })
  // Dec 24 (brief 2026-12-23): before anyone speaks the top card shows the approved prep's opener (engine branch "open:<plan>"),
  // no countdown or read gate, and it goes when the engine takes it down. The Track and Prep window never shows it as a card.
  {
    const sendO = (o) => main.webContents.executeJavaScript(`window.qmo.coach.send(${JSON.stringify({ callSessionId: id, ...o })})`).catch(() => {})
    await sendO(OPENER_MSG); await wait(1500)
    const oc = await inPage(card, "document.body.innerText").catch((e) => String(e)), ot = await inPage(track, FIT_JS).catch(() => null)
    res.info.opener = { card: String(oc).slice(0, 400), trackHasCard: ot && ot.has && ot.has.card }
    check("before anyone speaks: the card window shows the approved prep's opener, no timer or read gate", String(oc).includes(OPENER) && !/\b\d{1,2}:\d{2}\b|seconds? left|read (it|this) (first|now)/i.test(String(oc)), { opener: OPENER, card: String(oc).slice(0, 300) })
    try { crop(shotOf("opener"), card.getBounds(), "opener-card") } catch {}
    await sendO({ type: "demo_engine.branch.clear", branchId: OPENER_MSG.branchId, reason: "stale" }); await wait(1000)
    const oc2 = await inPage(card, "document.body.innerText").catch((e) => String(e))
    check("the opener goes when the engine takes it down", !String(oc2).includes(OPENER), String(oc2).slice(0, 200))
  }
  // Content: the card shows only what to say, the track window has Track and Prep and the transcript.
  const MSGS = [
    { type: "demo_engine.branch.show", branchId: "b1", label: "Pricing", eventType: "objection", cards: [{ title: "Price", lines: [{ id: "l1", text: "Totally fair. Most teams we work with start by replacing two tools, so the net cost is usually lower than what you pay today. Want me to walk through that math with your numbers?", emphasis: null }, { id: "l2", text: "And if it does not pay for itself in the first quarter, you can leave.", emphasis: null }] }], resumeLineId: null, tier: 1, sources: [], confidence: 0.9 },
    { type: "demo_engine.ledger.update", strip: {}, entries: [{ key: "k1", group: "pain", field: "pain", value: "Reps spend hours logging calls by hand", quote: "we log everything manually", speaker: "prospect", tStart: 1, confidence: 0.9 }, { key: "k2", group: "pain", field: "impact", value: "Forecast is always wrong", quote: null, speaker: "prospect", tStart: 2, confidence: 0.9 }] },
  ]
  for (const m of MSGS) await main.webContents.executeJavaScript(`window.qmo.coach.send(${JSON.stringify({ callSessionId: id, ...m })})`).catch(() => {})
  await wait(2000)
  const fc = await inPage(card, FIT_JS), ft = await inPage(track, FIT_JS)
  res.info.content = { card: fc, track: ft }
  check("card window: read-aloud text only (no Track or Prep tabs, no prep, no transcript, no 1 of N counter, no say now or paste)", !fc.tabs.length && !fc.has.prep && !fc.has.transcript && !/\b\d+ of \d+\b/.test(fc.text) && !/say now|don't forget|paste/i.test(fc.text), { tabs: fc.tabs, has: fc.has, text: fc.text.slice(0, 200) })
  check("track window: Track and Prep as separate views, no card", ft.tabs.includes("Track") && ft.tabs.includes("Prep") && !ft.has.card, { tabs: ft.tabs, has: ft.has })
  check("each window shows the resize handles on all 8 edges and corners", fc.handles >= 8 && ft.handles >= 8, { card: fc.handles, track: ft.handles })
  // Screenshots, both shown.
  await main.webContents.executeJavaScript("window.qmo.coach.setHidden(false)"); await wait(1500)
  const fb = await freshBase("two-shown", card)
  const shown = shotOf("two-shown")
  const cr = (w, tag) => { try { crop(shown, w.getBounds(), tag) } catch {} }
  cr(card, "card-shared"); cr(track, "track-shared")
  const sc = seeThrough(shown, fb, d, card.getBounds()), st = seeThrough(shown, fb, d, track.getBounds())
  // Default after the rep lets the coach show: the card is in the capture; the track window stays hidden until switched on there.
  res.info.shareShown = { card: sc, track: st, trackProtectedByDefault: true }
  check("share shown: the card is in the OS capture", sc && sc.unchanged < 0.995, sc)
  check("share shown: Track and Prep (private prep, transcript) is STILL out of the OS capture until the rep turns it on in that window", st && st.unchanged >= 0.97, st)
  // Hidden (default): both out of the capture, both on the rep's screen.
  await main.webContents.executeJavaScript("window.qmo.coach.setHidden(true)"); await wait(1500)
  const fh = await freshBase("two-hidden", card)
  const hid = shotOf("two-hidden")
  const hc = seeThrough(hid, fh, d, card.getBounds()), ht = seeThrough(hid, fh, d, track.getBounds())
  check("share hidden (default): both windows are left out of the OS capture", hc && ht && hc.unchanged >= 0.97 && ht.unchanged >= 0.97, { card: hc, track: ht })
  check("share hidden: both windows stay on the rep's screen", card.isVisible() && track.isVisible(), { card: card.isVisible(), track: track.isVisible() })
  // The rep's own screen (own rendering) of both windows, as screenshots for the report.
  for (const [w, tag] of [[card, "card"], [track, "track"]]) { const cap = await w.webContents.capturePage(); fs.writeFileSync(path.join(SHOTS, `${OSN}-${tag}-own.png`), cap.toPNG()) }
  // Resize with setBounds: content still fits.
  const fits = async (w, tag, b) => { w.setBounds(b); await wait(900); const f = await inPage(w, FIT_JS); const ok = f.scrollW <= f.innerW + 1 && f.scrollH <= f.innerH + 1 && (!f.say || f.say.bottom <= f.innerH + 1); res.info[`fit ${tag}`] = { want: b, got: w.getBounds(), f }; return { ok, f } }
  const big = await fits(card, "card-big", { x: wa.x + Math.round(wa.width / 2 - 360), y: wa.y + 12, width: 720, height: 260 })
  check("card resized larger (setBounds): the text scales up and still fits", big.ok && big.f.say && parseFloat(big.f.say.px) >= 20, big.f.say)
  const small = await fits(card, "card-small", { x: wa.x + Math.round(wa.width / 2 - 190), y: wa.y + 12, width: 380, height: 180 })
  check("card resized to near its minimum (setBounds): the text shrinks and still fits", small.ok, small.f.say)
  const tall = await fits(track, "track-tall", { x: wa.x, y: wa.y + 40, width: 360, height: Math.min(wa.height - 80, 700) })
  check("track window resized (setBounds): content fits, no overflow", tall.ok, { w: tall.f.innerW, h: tall.f.innerH, scrollH: tall.f.scrollH })
  const tmin = await fits(track, "track-min", { x: wa.x, y: wa.y + 40, width: 260, height: 300 })
  check("track window at a small size: content fits (it scrolls inside, no page overflow)", tmin.ok, { w: tmin.f.innerW, h: tmin.f.innerH, scrollH: tmin.f.scrollH })
  // Resize through the page's own edge handles (the path a real drag takes: page -> bridge -> main).
  card.setBounds({ x: wa.x + 300, y: wa.y + 100, width: 520, height: 220 }); await wait(700)
  const c0 = card.getBounds(); await fromPage(card, "right", 90, 0); await wait(500); const c1 = card.getBounds()
  check("card: dragging the right edge handle makes it wider by the drag", Math.abs(c1.width - c0.width - 90) <= 6 && c1.x === c0.x, { c0, c1 })
  await fromPage(card, "top-left", -60, -40); await wait(500); const c2 = card.getBounds()
  check("card: dragging the top-left corner handle grows it up and left", c2.width - c1.width >= 50 && c2.height - c1.height >= 30 && c2.x < c1.x, { c1, c2 })
  await fromPage(card, "bottom-right", -5000, -5000); await wait(500); const c3 = card.getBounds()
  check("card: cannot be dragged smaller than its readable minimum", c3.width >= 300 && c3.height >= 110, c3)
  const t0 = track.getBounds(); await fromPage(track, "right", 70, 0); await wait(500); const t1 = track.getBounds()
  check("track window: its right edge handle resizes it independently of the card", Math.abs(t1.width - t0.width - 70) <= 6 && t1.x === t0.x && card.getBounds().width === c3.width, { t0, t1 })
  // Drag each window by its bar with the real OS mouse.
  for (const [w, tag] of [[track, "track"], [card, "card"]]) {
    w.setBounds({ ...w.getBounds(), x: wa.x + 220 + (tag === "card" ? 300 : 0), y: wa.y + 120 }); await wait(700)
    const bar = await inPage(w, BAR_JS).catch(() => null), b0 = w.getBounds()
    if (bar) { await act(`drag ${osPt(b0.x + bar.x, b0.y + bar.y)} ${osPt(b0.x + bar.x + 100, b0.y + bar.y + 60)}`); await wait(900) }
    const b1 = w.getBounds()
    check(`${tag}: OS mouse drag by its top bar moves only this window`, bar && Math.abs(b1.x - b0.x - 100) <= 24 && Math.abs(b1.y - b0.y - 60) <= 24, { b0, b1 })
  }
  // The meeting shows between: a final screenshot of the pair laid out as a rep would see them.
  card.setBounds({ x: Math.round(wa.x + wa.width / 2 - 280), y: wa.y + 12, width: 560, height: 190 }); track.setBounds({ x: wa.x, y: wa.y + Math.round(wa.height * 0.15), width: 300, height: Math.round(wa.height * 0.7) }); await wait(1200)
  await main.webContents.executeJavaScript("window.qmo.coach.setHidden(false)"); await wait(800)
  const pairShot = shotOf("pair-final"); try { fs.writeFileSync(path.join(SHOTS, `${OSN}-pair-final-crop.png`), pairShot.toPNG()) } catch {}
  await main.webContents.executeJavaScript("window.qmo.coach.setHidden(true)"); await wait(600)
  // Call end: both windows gone.
  await endCall(id)
  await wait(1200)
  check("call end closes both windows (no orphans)", demoWins().length === 0, demoWins().map((w) => w.webContents.getURL()))
  // A second call opens a fresh pair at the remembered places.
  const P2 = await openCall("cs-two-b")
  check("a second call opens two windows again", P2.all.length === 2, P2.all.length)
  await endCall("cs-two-b"); await wait(1000)
  check("second call end closes both", demoWins().length === 0)
}

// Per window CPU (2026-12-24 "apply measured redraw limits to the LEFT window"): each window's own renderer process.
const winCpu = (wins) => { const pids = {}; for (const w of wins) { try { pids[w.webContents.getOSProcessId()] = viewOf(w) || "single" } catch {} } const o = {}; for (const m of app.getAppMetrics()) { const v = pids[m.pid]; if (v) o[v] = { cum: m.cpu.cumulativeCPUUsage, pct: m.cpu.percentCPUUsage } } return o }
const winDelta = (a, b, secs) => { const o = {}; for (const k of Object.keys(b)) o[k] = typeof a[k]?.cum === "number" && typeof b[k]?.cum === "number" ? Math.round(((b[k].cum - a[k].cum) / secs) * 1000) / 10 : Math.round((b[k].pct || 0) * 10) / 10; return o }
async function perfScenario(label, page) {
  const id = "cs-perf-" + String(label).replace(/\W/g, "")
  pageName = page
  let outbound = 0, resync = 0
  const send0 = main.webContents.send.bind(main.webContents)
  main.webContents.send = (ch, ...a) => { if (ch === "coach:outbound") outbound++; if (ch === "coach:resync") resync++; return send0(ch, ...a) }
  const up0 = upgrades
  const P = await openCall(id)
  if (!P.all.length) { check(`G ${label}: demo window opened`, false); main.webContents.send = send0; return null }
  await wait(3000)
  const send = (o) => main.webContents.executeJavaScript(`window.qmo.coach.send(${JSON.stringify({ callSessionId: id, ...o })})`)
  if (SEG.length >= 3) { const sg = SEG[2]; await send({ type: "demo_engine.position.update", segmentId: sg.id, lineId: sg.lines[0].id, segmentIndex: 2, segmentCount: SEG.length, progress: 0.3, covered: [], skipped: [] }).catch(() => {}) }
  await wait(1500)
  // Sockets this scenario's windows opened (an earlier page's socket may still be closing).
  const pageSockets = upgrades - up0
  const IDLE = 15, TALK = 20
  let c0 = cpuNow(), w0 = winCpu(P.all); await wait(IDLE * 1000); const idle = cpuDelta(c0, cpuNow(), IDLE), idleWin = winDelta(w0, winCpu(P.all), IDLE)
  c0 = cpuNow(); w0 = winCpu(P.all); const end = Date.now() + TALK * 1000; let q = 1, n = 0, spk = "prospect", wi = 0
  // The words arrive the way a real call brings them: on each page's own socket (old pages) and through the app's call
  // socket (coach.send, what the live session forwards). Each page reads one of the two, never both.
  while (Date.now() < end) { n++; const u = { type: "utterance", callSessionId: id, seq: q++, speaker: spk, text: WORDS.slice(wi, wi + (n % 12 || 12)).join(" "), isFinal: n % 12 === 0 }; bcast(u); await send(u).catch(() => {}); if (n % 12 === 0) { spk = spk === "prospect" ? "rep" : "prospect"; wi = (wi + 7) % 20 } await wait(200) }
  const talk = cpuDelta(c0, cpuNow(), TALK), talkWin = winDelta(w0, winCpu(P.all), TALK)
  await wait(600)
  const lines = P.track ? await inPage(P.track, `[...document.querySelectorAll('[data-testid="de-transcript"] div')].map((d) => d.textContent).filter(Boolean).slice(-3)`).catch((e) => String(e)) : null
  const bars = P.track ? await inPage(P.track, `[...document.querySelectorAll('[data-testid="de-listening"] span')].map((s) => getComputedStyle(s).animationName).join(",")`).catch(() => null) : null
  let sent = null
  if (P.card) sent = await inPage(P.card, `(() => { const b = window.qmoDemoEngine; if (!b || !b.callFeed || !b.sendCall) return "no feed"; b.sendCall({ type: "demo_engine.window", callSessionId: ${JSON.stringify(id)}, event: { kind: "hotkey", action: "perf" } }); b.sendCall({ type: "subscribe_call", callSessionId: ${JSON.stringify(id)} }); b.sendCall({ type: "demo_engine.window", callSessionId: "cs-other", event: { kind: "hotkey", action: "x" } }); return "sent" })()`).catch((e) => String(e))
  await wait(500)
  const r = { label, page, windows: P.all.length, pageSockets, idle, talk, idleWin, talkWin, trackLines: lines, trackBars: bars, sent, outbound, resync }
  res.info[`perf ${label}`] = r; log("PERF", JSON.stringify(r))
  check(`perf ${label}: ${P.all.length} window(s), ${pageSockets} page socket(s), CPU idle ${idle.total}% talking ${talk.total}% (all Qmo processes, % of one core); left window talking ${talkWin.track}%, card ${talkWin.card}%`, true, r)
  const sh = shotOf(`perf-${label}`); try { for (const w of P.all) crop(sh, w.getBounds(), `perf-${label}-${viewOf(w) || "single"}`) } catch {}
  await endCall(id)
  main.webContents.send = send0
  return r
}
const HAS_PERF = fs.existsSync(path.join(HARNESS, "page-perf.js"))

async function run() {
  main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("index.html"))
  for (let t = 0; t < 20000 && !main; t += 250) { await wait(250); main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("index.html")) }
  for (let t = 0; t < 20000 && main.webContents.isLoading(); t += 250) await wait(250)
  main.hide()
  const u = await main.webContents.executeJavaScript("window.qmo.signIn()").catch((e) => String(e))
  check("signed in through the stand-in (demo user, no token)", u && u.email === "demo@qmo.test", u && u.email)
  await main.webContents.executeJavaScript("window.qmo.coach.setHidden(true)").catch(() => {})
  d = screen.getPrimaryDisplay(); const a = d.workArea
  res.info.display = { bounds: d.bounds, workArea: a, scaleFactor: d.scaleFactor }
  back = new BrowserWindow({ ...a, frame: false, show: false, backgroundColor: "#5a6b7a", focusable: false })
  await back.loadURL("data:text/html," + encodeURIComponent(MEETING))
  back.showInactive(); await wait(1500)
  base = shotOf("base")
  if (PERF) {
    const pages = ["page-old.js", "page-fix.js"].filter((f) => fs.existsSync(path.join(HARNESS, f)))
    if (!pages.length) { await perfScenario(process.env.PERF_LABEL || "run", HAS_PERF ? "page-perf.js" : "page.js"); return }
    const out = {}
    for (const pg of pages) out[pg] = await perfScenario(pg.replace(/\.js$/, ""), pg)
    const o = out["page-old.js"], f = out["page-fix.js"]
    if (o && f) {
      const both = (x) => Math.round(((x.track || 0) + (x.card || 0)) * 10) / 10
      res.info.G = { oldTalk: o.talk.total, fixTalk: f.talk.total, oldIdle: o.idle.total, fixIdle: f.idle.total, oldLeftTalk: o.talkWin.track, fixLeftTalk: f.talkWin.track, oldCardTalk: o.talkWin.card, fixCardTalk: f.talkWin.card, oldSockets: o.pageSockets, fixSockets: f.pageSockets }
      check("G new page: the two windows open no call socket of their own (the app's socket feeds them)", f.pageSockets === 0, { old: o.pageSockets, fix: f.pageSockets })
      check("G new page: the left window still shows the live transcript (words through the app's socket)", Array.isArray(f.trackLines) && f.trackLines.length > 0, f.trackLines)
      check("G new page: a window event goes out once on the app's socket, nothing else and no other call", f.sent === "sent" && f.outbound === 1, { sent: f.sent, outbound: f.outbound })
      check("G new page: the left window's listening bars do not animate", typeof f.trackBars === "string" && !/deWave/.test(f.trackBars), f.trackBars)
      check("G new page: a window that starts listening asks the call's state again (resync)", f.resync >= 1, f.resync)
      check("G while the prospect talks the left window uses less CPU than before", (f.talkWin.track || 0) < (o.talkWin.track || 0), { old: o.talkWin, fix: f.talkWin })
      check("G while the prospect talks both windows together use less CPU than before", both(f.talkWin) < both(o.talkWin), { old: both(o.talkWin), fix: both(f.talkWin) })
      check("G all Qmo processes while talking: no heavier than before (+2 points noise)", f.talk.total <= o.talk.total + 2, { old: o.talk, fix: f.talk })
    }
    return
  }
  await twoWindows()
}

app.whenReady().then(async () => {
  const kill = setTimeout(() => { log("harness timeout"); save(); app.exit(0) }, 420000)
  await wait(4000)
  try { await run() } catch (e) { check("harness ran", false, String(e && e.stack || e)) }
  res.info.hits = [...new Set(hits)]
  clearTimeout(kill); save(); fs.writeFileSync(path.join(CMD, "stop"), "1"); app.exit(0)
})
try { res.info.app = JSON.parse(fs.readFileSync(path.join(OUT, "..", "package.json"), "utf8")).version } catch {}
require(path.join(OUT, "main/index.js"))
