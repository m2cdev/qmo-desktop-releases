// Edge drag check (test harness, not shipped; Youssef 2026-12-17). Runs the REAL Qmo Desktop main process (a source
// build, or the app.asar SHIPPED in a release) on a real Mac and a real Windows machine and sends the bubble's drag
// message through the bubble window's own preload (window.qmo.bubble.moveBy), exactly as a drag does:
//   - the crash payload: the Q at the left screen edge, a fractional step of -0.3 px (Retina / scaled screens). 0.1.128
//     rounded that to -0 and BrowserWindow.setPosition threw "Error processing argument at index 0, conversion failure
//     from", an uncaught main-process exception (the native error box);
//   - the same at the top edge, malformed steps (NaN, missing, a string, Infinity) and valid steps.
// Every uncaught main-process exception is recorded (a listener here also keeps the native box from blocking the run).
// No sign-in and no server: QMO_APP_URL points at a closed local port.
// env: OUT, RESULT, USERDATA
const electron = require("electron")
const { app, BrowserWindow, screen } = electron
const fs = require("fs"), path = require("path")
const { OUT, RESULT, USERDATA } = process.env
fs.mkdirSync(USERDATA, { recursive: true })
app.setPath("userData", USERDATA)
fs.writeFileSync(path.join(USERDATA, "prefs.json"), JSON.stringify({ detectMode: "off", openAtLogin: false, showBubble: true }))
const res = { platform: process.platform, arch: process.arch, electron: process.versions.electron, os: require("os").release(), checks: [], uncaught: [] }
const check = (name, ok, d) => { res.checks.push({ name, ok: !!ok, d }); console.log(`${ok ? "PASS" : "FAIL"} ${name}`, d !== undefined ? JSON.stringify(d).slice(0, 400) : "") }
process.on("uncaughtException", (e) => { res.uncaught.push(String(e && e.stack || e).split("\n").slice(0, 3).join(" | ")); console.log("UNCAUGHT", String(e && e.message || e)) })
electron.shell.openExternal = async () => {}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const bubbleWin = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes("bubble.html"))
const pos = (w) => { const [x, y] = w.getPosition(); return { x, y } }

async function step(b, from, js) {
  b.setPosition(from.x, from.y); await wait(300)
  const start = pos(b), before = res.uncaught.length
  await b.webContents.executeJavaScript(js)
  await wait(600)
  return { start, end: pos(b), newUncaught: res.uncaught.slice(before) }
}

async function run() {
  let b = null
  for (let t = 0; t < 30000 && !(b = bubbleWin()); t += 250) await wait(250)
  if (!b) return check("the Q bubble window opened", false)
  for (let t = 0; t < 15000 && b.webContents.isLoading(); t += 250) await wait(250)
  check("the Q bubble window opened with its preload", (await b.webContents.executeJavaScript("typeof window.qmo?.bubble?.moveBy")) === "function")
  const a = screen.getPrimaryDisplay().workArea
  const left = { x: a.x, y: a.y + 200 }
  res.area = a

  const r1 = await step(b, left, "window.qmo.bubble.moveBy(-0.3, 0.4)")
  check("crash payload: a -0.3 px step at the left screen edge raises no main-process exception", r1.newUncaught.length === 0, r1)
  check("crash payload: the Q stays at the left edge (x = work area x)", r1.end.x === r1.start.x && r1.end.y === r1.start.y, r1)
  const r1b = await step(b, left, "window.qmo.bubble.moveBy(-0.5, 0)")
  check("exactly half a pixel at the left edge raises no exception", r1b.newUncaught.length === 0, r1b)
  const r2 = await step(b, { x: a.x + 300, y: a.y }, "window.qmo.bubble.moveBy(0.2, -0.3)")
  check("a fractional step at the top of the work area raises no exception", r2.newUncaught.length === 0, r2)
  for (const js of ["window.qmo.bubble.moveBy(NaN, 1)", "window.qmo.bubble.moveBy()", "window.qmo.bubble.moveBy('5', 1)", "window.qmo.bubble.moveBy(Infinity, 0)", "window.qmo.bubble.moveBy({}, [])"]) {
    const r = await step(b, { x: a.x + 100, y: a.y + 200 }, js)
    check(`malformed step ${js.replace("window.qmo.bubble.moveBy", "")}: no exception, the Q does not move`, r.newUncaught.length === 0 && r.end.x === r.start.x && r.end.y === r.start.y, r)
  }
  const r3 = await step(b, { x: a.x + 100, y: a.y + 200 }, "window.qmo.bubble.moveBy(5, 7)")
  check("valid step (5, 7) moves the Q by exactly that", r3.newUncaught.length === 0 && r3.end.x === r3.start.x + 5 && r3.end.y === r3.start.y + 7, r3)
  const r4 = await step(b, { x: a.x + 100, y: a.y + 200 }, "window.qmo.bubble.moveBy(2.6, 3.4)")
  check("valid fractional step (2.6, 3.4) moves the Q by the rounded step", r4.newUncaught.length === 0 && r4.end.x === r4.start.x + 3 && r4.end.y === r4.start.y + 3, r4)
  // The drop after a drag still keeps the Q on screen and saves its place.
  b.webContents.executeJavaScript("window.qmo.bubble.moved()"); await wait(600)
  const prefs = JSON.parse(fs.readFileSync(path.join(USERDATA, "prefs.json"), "utf8")), at = pos(b)
  check("drop after the drag saves the Q's place", prefs.bubblePos && prefs.bubblePos.x === at.x && prefs.bubblePos.y === at.y, { at, saved: prefs.bubblePos })
  check("no uncaught main-process exception during the whole run", res.uncaught.length === 0, res.uncaught)
}

app.whenReady().then(async () => {
  await wait(3000)
  try { await run() } catch (e) { check("edge drag check ran without an error", false, String(e && e.stack || e)) }
  fs.writeFileSync(RESULT, JSON.stringify(res, null, 2))
  console.log(`${res.checks.filter((c) => c.ok).length}/${res.checks.length} passed`)
  app.exit(0)
})
require(path.join(OUT, "main/index.js"))
