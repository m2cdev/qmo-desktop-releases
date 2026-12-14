// Bubble check (test harness, not shipped). Runs the REAL built Qmo Desktop main process (out/main/index.js) on a
// real macOS or Windows runner and checks the minimized-coach Q bubble against a full-screen meeting in ANOTHER
// process (meeting-fullscreen.cjs), with OS-level keys and clicks sent by the workflow shell (driver-mac.sh /
// driver-win.ps1) and OS screenshots. Sign-in and the coach page come from stub.cjs on 127.0.0.1 (a demo user and
// synthetic cards; no token, no real call, nothing reaches a server). Also records a short screen video of it.
// env: OUT, RESULT, SHOTS, USERDATA, CMD, STUB, CHECKDIR, MEET_USERDATA
const electron = require("electron")
const { app, BrowserWindow, ipcMain, screen, Tray, nativeImage, webContents } = electron
const fs = require("fs"), path = require("path"), cp = require("child_process")
const { OUT, RESULT, SHOTS, USERDATA, CMD, STUB, CHECKDIR } = process.env
const MAC = process.platform === "darwin", WIN = process.platform === "win32"
const OS = process.platform
fs.mkdirSync(SHOTS, { recursive: true }); fs.mkdirSync(USERDATA, { recursive: true })
app.setPath("userData", USERDATA)
fs.writeFileSync(path.join(USERDATA, "prefs.json"), JSON.stringify({ detectMode: "off", openAtLogin: false }))
const res = { platform: OS, arch: process.arch, electron: process.versions.electron, os: require("os").release(), steps: [], checks: [] }
const log = (s, d) => { res.steps.push({ at: new Date().toISOString(), s, ...(d !== undefined ? { d } : {}) }); console.log(`[step] ${s}`, d !== undefined ? JSON.stringify(d).slice(0, 500) : "") }
const check = (name, ok, d) => { res.checks.push({ name, ok: !!ok, d }); console.log(`${ok ? "PASS" : "FAIL"} ${name}`, d !== undefined ? JSON.stringify(d).slice(0, 500) : "") }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const save = () => fs.writeFileSync(RESULT, JSON.stringify(res, null, 2))

// The "browser" for sign-in: follow the stand-in server's redirect to the app's own loopback, as a browser would.
electron.shell.openExternal = async (u) => { await fetch(u).catch(() => {}) }
// What the app does to its windows and tray, for the record.
const pinLog = []
let trayRef = null, trayMenu = null
const setMenu = Tray.prototype.setContextMenu
Tray.prototype.setContextMenu = function (m) { trayRef = this; trayMenu = m; return setMenu.call(this, m) }
const who = (w) => { try { return w.webContents.getURL().split("/").pop() } catch { return "?" } }
const top = BrowserWindow.prototype.setAlwaysOnTop, ws = BrowserWindow.prototype.setVisibleOnAllWorkspaces
BrowserWindow.prototype.setAlwaysOnTop = function (...a) { pinLog.push({ win: who(this), alwaysOnTop: a }); return top.apply(this, a) }
BrowserWindow.prototype.setVisibleOnAllWorkspaces = function (...a) { pinLog.push({ win: who(this), allWorkspaces: a }); return ws.apply(this, a) }

// ---- The workflow shell's input driver.
let seq = 0
async function act(line, ms = 70000) {
  const id = path.join(CMD, String(++seq).padStart(3, "0"))
  fs.writeFileSync(id + ".new", line); fs.renameSync(id + ".new", id + ".cmd")
  for (let t = 0; t < ms; t += 100) { if (fs.existsSync(id + ".done")) { const o = fs.readFileSync(id + ".done", "utf8"); log(`os: ${line}`, o); return o } await wait(100) }
  log(`os: ${line} (driver timeout)`); return null
}
const os = (x, y) => { const p = WIN ? screen.dipToScreenPoint({ x, y }) : { x, y }; return `${Math.round(p.x)} ${Math.round(p.y)}` }
const center = (b) => [b.x + Math.round(b.width / 2), b.y + Math.round(b.height / 2)]

const win = (part) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(part))
async function waitWin(part, ms = 20000) { for (let t = 0; t < ms; t += 250) { const w = win(part); if (w && !w.webContents.isLoading() && w.isVisible()) return w; await wait(250) } return win(part) }
const coachWeb = () => webContents.getAllWebContents().find((c) => !c.isDestroyed() && c.getURL().includes("/desktop/coach"))
const inCoach = async (js) => { const g = coachWeb(); return g ? g.executeJavaScript(js) : null }
const inBubble = async (js) => { const b = win("bubble.html"); return b ? b.webContents.executeJavaScript(js) : null }
const trayItems = () => trayMenu ? trayMenu.items.filter((i) => i.type !== "separator").slice(0, 5).map((i) => ({ label: i.label, enabled: i.enabled, accel: i.accelerator ?? null })) : null
let n = 0
async function card(main, headline, body) {
  const id = `demo-${++n}`
  await fetch(`${STUB}/demo/card`, { method: "POST", body: JSON.stringify({ cardId: id, headline, body }) })
  await main.webContents.executeJavaScript(`window.qmo.coach.send(${JSON.stringify({ type: "suggestion", cardId: id, headline })})`)
}

// ---- OS screenshots, decoded as BGRA, compared with a window's own rendering.
const px = (bmp, w, x, y) => { const i = (y * w + x) * 4; return { b: bmp[i], g: bmp[i + 1], r: bmp[i + 2], a: bmp[i + 3] } }
const near = (p, q, tol = 90) => p && q && Math.abs(p.r - q.r) + Math.abs(p.g - q.g) + Math.abs(p.b - q.b) < tol
async function shot(name) {
  const file = path.join(SHOTS, `${OS}-${name}.png`)
  await act(`shot ${file}`)
  const img = fs.existsSync(file) ? nativeImage.createFromPath(file) : null
  if (!img || img.isEmpty()) return null
  const d = screen.getPrimaryDisplay(), { width: iw, height: ih } = img.getSize()
  return { file: path.basename(file), iw, ih, bmp: img.toBitmap(), sx: iw / d.bounds.width, d }
}
// Share of a window's opaque pixels that the OS screenshot shows at the same place (is it on top, on screen?).
async function onScreen(s, w, label, skip = () => false) {
  if (!s) return { error: "no OS screenshot" }
  const cap = await w.webContents.capturePage(); const { width: cw, height: ch } = cap.getSize(), cb = cap.toBitmap()
  fs.writeFileSync(path.join(SHOTS, `${OS}-${label}-own.png`), cap.toPNG())
  const b = w.getBounds(), pts = []
  for (let y = 2; y < ch - 2; y += Math.max(1, Math.floor(ch / 24))) for (let x = 2; x < cw - 2; x += Math.max(1, Math.floor(cw / 24))) { const p = px(cb, cw, x, y); if (p.a >= 250 && !skip(x / cw, y / ch)) pts.push([x / cw, y / ch, p]) }
  let hit = 0, seen = 0
  for (const [u, v, p] of pts) { const X = Math.round((b.x - s.d.bounds.x + u * b.width) * s.sx), Y = Math.round((b.y - s.d.bounds.y + v * b.height) * s.sx); if (X < 0 || Y < 0 || X >= s.iw || Y >= s.ih) continue; seen++; if (near(px(s.bmp, s.iw, X, Y), p)) hit++ }
  return { bounds: b, opaquePoints: seen, matching: hit, ratio: seen ? hit / seen : 0 }
}
// How many screen pixels inside rect r (DIP) differ between two OS screenshots of the same screen.
function regionChanged(a, b, r) {
  if (!a || !b) return { error: "no OS screenshot" }
  const d = a.d.bounds; let seen = 0, changed = 0
  for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) {
    const X = Math.round((x - d.x) * a.sx), Y = Math.round((y - d.y) * a.sx)
    if (X < 0 || Y < 0 || X >= a.iw || Y >= a.ih || X >= b.iw || Y >= b.ih) continue
    seen++; if (!near(px(a.bmp, a.iw, X, Y), px(b.bmp, b.iw, X, Y), 40)) changed++
  }
  return { seen, changed }
}
// Is the full-screen meeting what the screen shows (outside the given rects)? Compares its static grey parts.
function meetingOnScreen(s, meetShot, except) {
  if (!s || !meetShot) return { error: !s ? "no OS screenshot" : "no meeting capture" }
  const { width: mw, height: mh } = meetShot.getSize(), mb = meetShot.toBitmap(), d = s.d.bounds
  let hit = 0, seen = 0
  for (let v = 0.01; v < 1; v += 0.04) for (let u = 0.01; u < 1; u += 0.04) {
    const X = d.x + u * d.width, Y = d.y + v * d.height
    if (except.some((r) => X >= r.x - 8 && Y >= r.y - 8 && X < r.x + r.width + 8 && Y < r.y + r.height + 8)) continue
    const m = px(mb, mw, Math.min(mw - 1, Math.round(u * mw)), Math.min(mh - 1, Math.round(v * mh)))
    if (Math.max(m.r, m.g, m.b) - Math.min(m.r, m.g, m.b) > 12) continue // the fake camera tiles move; only the static grey frame
    seen++; if (near(px(s.bmp, s.iw, Math.min(s.iw - 1, Math.round(u * s.iw)), Math.min(s.ih - 1, Math.round(v * s.ih))), m, 45)) hit++
  }
  return { greyPoints: seen, matching: hit, ratio: seen ? hit / seen : 0 }
}

async function run() {
  const main = await waitWin("index.html"); main?.hide()
  const u = await main.webContents.executeJavaScript("window.qmo.signIn()").catch((e) => String(e))
  check("signed in through the stand-in server (demo user, no token)", u && u.email === "demo@qmo.test", u && u.email)
  // Qmo's "Hide the coach from screen share" (on by default) keeps the coach and the Q out of EVERY capture on macOS,
  // screenshots and recordings included. Turned off for this run only, so the OS screenshots and the video can see them.
  const hid = await main.webContents.executeJavaScript("window.qmo.coach.setHidden(false)").catch((e) => String(e))
  log("hide from screen share turned off for the capture", hid)
  await main.webContents.executeJavaScript(`window.qmo.coach.show("meeting", "demo", true)`)
  let coach = await waitWin("coach.html")
  const area = screen.getPrimaryDisplay().workArea
  const placed = { x: area.x + 120, y: area.y + 90, width: 400, height: 560 }
  coach.setBounds(placed); await wait(1500)
  const before = coach.getBounds()
  for (let t = 0; t < 15000 && !(await inCoach("document.body && document.body.innerText.toLowerCase().includes('live coach')").catch(() => false)); t += 500) await wait(500)
  check("coach panel open for a meeting with its live page loaded", coach.isVisible() && !!coachWeb(), { bounds: before })
  await card(main, "Ask how they handle dialing today", "\"Walk me through a typical calling block for your reps.\"")

  // ---- A full-screen meeting in another process (macOS: its own full-screen Space). With ZOOM_URL set: the real Zoom
  // app joins that meeting (Zoom's own test meeting, nobody else on it) and goes full screen; otherwise the stand-in.
  const ZOOM = !!process.env.ZOOM_URL
  const ready = path.join(SHOTS, "meet-ready.json"), stop = path.join(SHOTS, "meet-stop"), meetShotFile = path.join(SHOTS, `${OS}-meeting-own.png`)
  let meet = null, meetShot = null
  if (ZOOM) {
    await act("zoom-join", 150000); await wait(8000)
    await act("zoom-full", 60000); await wait(6000)
    const st = await act("zoom-state")
    let zs = null; try { zs = JSON.parse(st) } catch {}
    check("REAL Zoom app is in a meeting, in front and full screen (Zoom's own test meeting)", zs && zs.inMeeting && zs.fullScreen, zs || st)
    const z = await shot("zoom-before-coach-own"); meetShot = z ? nativeImage.createFromPath(path.join(SHOTS, z.file)) : null
  } else {
    meet = cp.spawn(process.execPath, [path.join(CHECKDIR, "meeting-fullscreen.cjs"), ...(process.platform === "linux" ? ["--no-sandbox"] : [])], { env: { ...process.env, MEETING_URL: `${STUB}/demo/meeting`, MEET_READY: ready, MEET_STOP: stop, MEET_SHOT: meetShotFile }, stdio: "ignore" })
    for (let t = 0; t < 40000 && !fs.existsSync(ready); t += 250) await wait(250)
    const mr = fs.existsSync(ready) ? JSON.parse(fs.readFileSync(ready, "utf8")) : null
    check("stand-in meeting is full screen in another process", mr && mr.fullScreen, mr)
    meetShot = fs.existsSync(meetShotFile) ? nativeImage.createFromPath(meetShotFile) : null
  }
  await wait(1500)

  // ---- The recorded scene: real keys and clicks, as a rep would.
  const vid = path.join(SHOTS, MAC ? "darwin-bubble-demo.mov" : "win32-bubble-demo.mp4")
  await act(`rec-start 34 ${vid}`); await wait(2500)
  await card(main, "Pain: reps lose time between dials", "Ask how many hours a week that costs the team."); await wait(2500)
  await act("key coach"); await wait(2200)
  coach = win("coach.html"); let bubble = win("bubble.html")
  check("OS shortcut (Ctrl+Shift+Q, ⌃⇧Q on Mac) over the full-screen meeting minimizes the coach into the Q", !coach.isVisible() && bubble && bubble.isVisible(), { coach: coach.isVisible(), bubble: bubble && bubble.getBounds() })
  const pins = pinLog.filter((p) => p.win === "bubble.html").slice(-2)
  check("Q pinned over every app while minimized (screen-saver level, all Spaces, over full screen)", bubble && bubble.isAlwaysOnTop() && JSON.stringify(pins).includes("screen-saver") && JSON.stringify(pins).includes('"visibleOnFullScreen":true'), { pins, isVisibleOnAllWorkspaces: MAC ? bubble.isVisibleOnAllWorkspaces() : "n/a" })
  const ticks0 = await inCoach("window.__ticks.length")
  await card(main, "Next step: book the demo", "\"Does Thursday at 2 work for a 20 minute look?\""); await wait(1800)
  await card(main, "Objection: we already use a dialer", "Ask what they would change about it."); await wait(2200)
  const badge = await inBubble("(document.querySelector('.bubble-unseen') || {}).textContent || null")
  const btnTitle = await inBubble("(document.querySelector('.bubble-btn') || {}).title || null")
  check("Q shows a count of the new cards that came in while minimized", badge === "2", { badge, title: btnTitle })
  const rec = await inBubble("(document.querySelector('.bubble-rec') || {}).className || null")
  check("Q shows the recording state", rec === "bubble-rec", rec)
  const bg = await inCoach(`(() => { const t = window.__ticks.slice(${ticks0}); let gap = 0; for (let i = 1; i < t.length; i++) gap = Math.max(gap, t[i] - t[i-1]); return { ticks: t.length, maxGapMs: gap, cards: window.__got.map((g) => g.headline) } })()`)
  check("coach keeps listening and receiving cards while minimized (timers not throttled by the OS)", bg && bg.maxGapMs < 1200 && bg.cards.length === 4, bg)
  // Drag the Q somewhere else with the real mouse.
  bubble = win("bubble.html"); const b0 = bubble.getBounds(), [bx, by] = center(b0)
  const to = [area.x + area.width - 260, area.y + 260]
  await act(`drag ${os(bx, by)} ${os(to[0], to[1])}`); await wait(1500)
  const b1 = win("bubble.html").getBounds(), prefs = JSON.parse(fs.readFileSync(path.join(USERDATA, "prefs.json"), "utf8"))
  check("Q drags with the real mouse and its place is saved", Math.abs(center(b1)[0] - to[0]) < 16 && Math.abs(center(b1)[1] - to[1]) < 16 && prefs.bubblePos && prefs.bubblePos.x === b1.x && prefs.bubblePos.y === b1.y, { from: b0, to: b1, saved: prefs.bubblePos })
  check("dragging the Q does not restore the coach", !win("coach.html").isVisible())
  // One real click on the Q.
  await act(`click ${os(...center(b1))}`); await wait(2200)
  coach = win("coach.html")
  check("one real click on the Q (meeting app in front) restores the coach exactly where it was", coach.isVisible() && JSON.stringify(coach.getBounds()) === JSON.stringify(before), { before, after: coach.getBounds() })
  check("new-card count clears on restore", (await inBubble("document.querySelectorAll('.bubble-unseen').length")) === 0)
  const topCard = await inCoach("(document.querySelector('.card b') || {}).textContent || null")
  check("latest card on top after restore", topCard === "Objection: we already use a dialer", topCard)
  // A card that comes in after the restore, on camera: the coach keeps updating.
  await card(main, "Close: confirm the invite email", "\"What's the best email for the calendar invite?\""); await wait(1800)
  await act("key coach"); await wait(2000)
  check("OS shortcut minimizes again", !win("coach.html").isVisible())
  await act("key coach"); await wait(2200)
  coach = win("coach.html")
  check("OS shortcut restores to the same place", coach.isVisible() && JSON.stringify(coach.getBounds()) === JSON.stringify(before), coach.getBounds())
  const recOut = await act(`rec-wait ${vid}`)
  log("recording", { file: path.basename(vid), exists: fs.existsSync(vid), size: fs.existsSync(vid) ? fs.statSync(vid).size : 0, driver: recOut })

  // ---- Still screenshots over the full-screen meeting.
  await act("key coach"); await wait(2200)
  bubble = win("bubble.html")
  let s = await shot("minimized-over-fullscreen-meeting")
  const qOn = await onScreen(s, bubble, "bubble")
  const mOn = meetingOnScreen(s, meetShot, [bubble.getBounds(), ...(ZOOM ? [before] : [])])
  check(`screenshot: the full-screen ${ZOOM ? "Zoom " : ""}meeting is on screen and the Q is drawn over it`, mOn.ratio >= 0.8 && qOn.ratio >= 0.7, { meeting: mOn, q: qOn, shot: s && s.file })
  await act(`click ${os(...center(bubble.getBounds()))}`); await wait(2500)
  coach = win("coach.html")
  s = await shot("restored-over-fullscreen-meeting")
  const cOn = await onScreen(s, coach, "coach")
  const m2 = meetingOnScreen(s, meetShot, [coach.getBounds(), ...(ZOOM ? [before] : []), win("bubble.html") ? win("bubble.html").getBounds() : { x: 0, y: 0, width: 0, height: 0 }])
  check(`screenshot: after the click the coach is on screen over the ${ZOOM ? "Zoom " : ""}meeting, which stays full screen (no Space switch)`, coach.isVisible() && cOn.ratio >= 0.6 && m2.ratio >= 0.8, { coach: cOn, meeting: m2, shot: s && s.file })

  // Is the restored coach drawn live, or a frozen frame from before minimizing (Windows 0.1.116 showed the old cards while
  // the page under it updated)? A new card pushed now must show up on screen: it goes on top and moves the cards under
  // it, thousands of pixels inside the coach. A frozen frame changes none; the ticking clock alone is a few dozen.
  await card(main, "Pricing: per seat, monthly", "Ask how many reps would use it."); await wait(1800)
  const s2 = await shot("restored-live-check")
  const cb2 = coach.getBounds(), live = regionChanged(s, s2, { x: cb2.x + 6, y: cb2.y + 6, width: cb2.width - 12, height: cb2.height - 12 })
  const top2 = await inCoach("(document.querySelector('.card b') || {}).textContent || null")
  check("restored coach is drawn live on screen: a card pushed after restore shows up in the OS screenshot (not a frozen frame)", !live.error && live.changed >= 1500 && top2 === "Pricing: per seat, monthly", { ...live, topCard: top2, shots: [s && s.file, s2 && s2.file] })

  // ---- Menu bar / tray.
  const tShown = trayItems()
  check("tray / menu bar while the coach shows: Hide coach (with its keys), call item", tShown && tShown.some((i) => i.label === "Hide coach"), tShown)
  if (trayRef) {
    const tb = trayRef.getBounds(); log("tray bounds", tb)
    if (tb.width > 0) { await act(`${MAC ? "click" : "rclick"} ${os(...center(tb))}`); await wait(1500); await shot("tray-menu-open"); await act("key esc"); await wait(800) }
  }
  const item = (l) => trayMenu && trayMenu.items.find((i) => i.label === l)
  if (item("Hide coach")) { item("Hide coach").click(); await wait(2000) }
  check("tray Hide coach minimizes into the Q", !win("coach.html").isVisible() && !!item("Show coach"), trayItems())
  if (item("Show coach")) { item("Show coach").click(); await wait(2200) }
  check("tray Show coach restores", win("coach.html").isVisible())

  // ---- Configurable shortcut, pressed at OS level.
  const set = await main.webContents.executeJavaScript(`window.qmo.coach.setShortcut("CommandOrControl+Alt+K")`)
  check("coach shortcut can be changed (Settings)", set && set.ok, set)
  await act("key alt"); await wait(2000)
  check(`new shortcut (${MAC ? "⌘⌥K" : "Ctrl+Alt+K"}) pressed at OS level minimizes`, !win("coach.html").isVisible())
  await act("key coach"); await wait(1500)
  check("old shortcut is released", !win("coach.html").isVisible())
  await act("key alt"); await wait(2200)
  check("new shortcut restores", win("coach.html").isVisible())
  await main.webContents.executeJavaScript(`window.qmo.coach.setShortcut(null)`).catch(() => {})

  // ---- Monitor unplugged (simulated: one screen on a runner): the Q's screen is gone.
  await act("key coach"); await wait(2000)
  bubble = win("bubble.html")
  const p1 = JSON.parse(fs.readFileSync(path.join(USERDATA, "prefs.json"), "utf8"))
  const far = { x: area.x + area.width + 2000, y: area.y + 300 }
  fs.writeFileSync(path.join(USERDATA, "prefs.json"), JSON.stringify({ ...p1, bubblePos: far }))
  bubble.setBounds({ ...far, width: 64, height: 64 }); screen.emit("display-removed", {}, {}); await wait(1000)
  const nb = bubble.getBounds(), p2 = JSON.parse(fs.readFileSync(path.join(USERDATA, "prefs.json"), "utf8"))
  check("(simulated) monitor gone: the Q moves to the main screen's corner, its old place is kept", nb.x === area.x + area.width - 64 - 24 && nb.y === area.y + area.height - 64 - 120 && p2.bubblePos.x === far.x, { bubble: nb, area, saved: p2.bubblePos })
  await shot("end")
  fs.writeFileSync(stop, "1"); await wait(1500); try { meet && meet.kill() } catch {}
  if (ZOOM) await act("zoom-leave")
}

app.whenReady().then(async () => {
  await wait(4000)
  try { await run() } catch (e) { check("bubble check ran without an error", false, String(e && e.stack || e)) }
  res.pinLog = pinLog.slice(-20)
  save()
  console.log(`${res.checks.filter((c) => c.ok).length}/${res.checks.length} passed`)
  fs.writeFileSync(path.join(CMD, "stop"), "1")
  app.exit(0)
})
require(path.join(OUT, "main/index.js"))
