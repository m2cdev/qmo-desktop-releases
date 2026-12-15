// Player check (test harness, not shipped). Runs the REAL built Qmo Desktop main process (out/main/index.js) on a real
// macOS or Windows runner and checks the Recordings page: the Meetings / Cold calls tabs, and the recording player's
// Full screen (button, Esc, double-click) with the video playing, and a camera-off meeting's audio player, using
// trusted input events (sendInputEvent), never a script click. OUT is either a build from source or the out/ folder of a
// SHIPPED release's app.asar (player-check.yml input "shipped"). Sign-in and the recordings come from stub.cjs on 127.0.0.1 (a demo user, one synthetic meeting and one
// synthetic call); the test video is served from this folder. No token, no real data, no call.
// env: OUT, RESULT, SHOTS, USERDATA, CHECKDIR
const electron = require("electron")
const { app, BrowserWindow, protocol, net, session, screen } = electron
const fs = require("fs"), path = require("path")
const { OUT, RESULT, SHOTS, USERDATA, CHECKDIR } = process.env
const OS = process.platform
fs.mkdirSync(SHOTS, { recursive: true }); fs.mkdirSync(USERDATA, { recursive: true })
app.setPath("userData", USERDATA)
fs.writeFileSync(path.join(USERDATA, "prefs.json"), JSON.stringify({ detectMode: "off", openAtLogin: false }))
const appVersion = JSON.parse(fs.readFileSync(path.join(OUT, "..", "package.json"), "utf8")).version
const res = { platform: OS, arch: process.arch, electron: process.versions.electron, os: require("os").release(), app: appVersion, steps: [], checks: [] }
const log = (s, d) => { res.steps.push({ at: new Date().toISOString(), s, ...(d !== undefined ? { d } : {}) }); console.log(`[step] ${s}`, d !== undefined ? JSON.stringify(d).slice(0, 500) : "") }
const check = (name, ok, d) => { res.checks.push({ name, ok: !!ok, d }); console.log(`${ok ? "PASS" : "FAIL"} ${name}`, d !== undefined ? JSON.stringify(d).slice(0, 500) : "") }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const save = () => fs.writeFileSync(RESULT, JSON.stringify(res, null, 2))
electron.shell.openExternal = async (u) => { await fetch(u).catch(() => {}) }

// The test video and audio at https://player-check.test/clip.mp4|clip.mp3 (the app only plays https media), with byte ranges.
const MEDIA = { "/clip.mp4": { body: fs.readFileSync(path.join(CHECKDIR, "clip.mp4")), type: "video/mp4" }, "/clip.mp3": { body: fs.readFileSync(path.join(CHECKDIR, "clip.mp3")), type: "audio/mpeg" } }
const served = []
app.whenReady().then(() => {
  protocol.handle("https", (req) => {
    const u = new URL(req.url)
    if (u.hostname !== "player-check.test") return net.fetch(req, { bypassCustomProtocolHandlers: true })
    const f = MEDIA[u.pathname]
    served.push(u.pathname)
    if (!f) return new Response("not found", { status: 404 })
    const BODY = f.body
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.get("range") || "")
    const head = { "content-type": f.type, "accept-ranges": "bytes" }
    if (!m) return new Response(BODY, { status: 200, headers: { ...head, "content-length": String(BODY.length) } })
    const a = Number(m[1]), b = m[2] ? Math.min(Number(m[2]), BODY.length - 1) : BODY.length - 1
    return new Response(BODY.subarray(a, b + 1), { status: 206, headers: { ...head, "content-range": `bytes ${a}-${b}/${BODY.length}`, "content-length": String(b - a + 1) } })
  })
})

const win = (part) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(part))
async function waitWin(part, ms = 20000) { for (let t = 0; t < ms; t += 250) { const w = win(part); if (w && !w.webContents.isLoading()) return w; await wait(250) } return win(part) }
let main
const js = (code) => main.webContents.executeJavaScript(code)
async function until(code, ms = 15000) { for (let t = 0; t < ms; t += 250) { const v = await js(code).catch(() => null); if (v) return v; await wait(250) } return js(code).catch(() => null) }
const rectOf = (sel) => js(`(() => { const el = ${sel}; if (!el) return null; el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })()`)
const tab = (text) => `[...document.querySelectorAll('[role="tablist"] [role="tab"]')].find((e) => e.textContent.trim() === ${JSON.stringify(text)})`
const byText = (tag, text) => `[...document.querySelectorAll(${JSON.stringify(tag)})].find((e) => e.textContent.trim() === ${JSON.stringify(text)})`
async function click(sel, clickCount = 1) {
  const p = await rectOf(sel); if (!p) return false
  main.focus(); main.webContents.focus()
  main.webContents.sendInputEvent({ type: "mouseMove", x: p.x, y: p.y })
  for (let c = 1; c <= clickCount; c++) {
    main.webContents.sendInputEvent({ type: "mouseDown", x: p.x, y: p.y, button: "left", clickCount: c })
    main.webContents.sendInputEvent({ type: "mouseUp", x: p.x, y: p.y, button: "left", clickCount: c })
    await wait(60)
  }
  return true
}
const key = (k) => { main.webContents.sendInputEvent({ type: "keyDown", keyCode: k }); main.webContents.sendInputEvent({ type: "keyUp", keyCode: k }) }
const titles = () => js(`[...document.querySelectorAll(".row .title")].map((e) => e.textContent.trim())`)
async function shot(name) { try { fs.writeFileSync(path.join(SHOTS, `${OS}-${name}.png`), (await main.webContents.capturePage()).toPNG()) } catch {} }
const state = () => js(`(() => { const v = document.querySelector("video"); const b = ${byText("button", "Full screen")} || ${byText("button", "Exit full screen")}; return { fullscreenElement: document.fullscreenElement ? document.fullscreenElement.tagName : null, playing: v ? !v.paused && !v.ended : null, t: v ? v.currentTime : null, button: b ? b.textContent : null, pressed: b ? b.getAttribute("aria-pressed") : null, error: [...document.querySelectorAll(".error")].map((e) => e.textContent).join(" | ") || null } })()`)
async function stillPlaying() { const a = await state(); await wait(1500); const b = await state(); return { ok: b.playing && b.t > a.t + 0.8, from: a.t, to: b.t } }
const winState = () => { const d = screen.getDisplayMatching(main.getBounds()); return { isFullScreen: main.isFullScreen(), bounds: main.getBounds(), display: d.bounds } }
const coversScreen = (w) => Math.abs(w.bounds.width - w.display.width) <= 2 && Math.abs(w.bounds.height - w.display.height) <= 2

async function run() {
  main = await waitWin("index.html")
  const u = await js("window.qmo.signIn()").catch((e) => String(e))
  check("signed in through the stand-in server (demo user, no token)", u && u.email === "demo@qmo.test", u && u.email)
  // Inside the work area (CI screens are 1024x768): a window larger than the screen is moved back on screen by
  // macOS after full screen, which is not what this checks.
  const wa = screen.getPrimaryDisplay().workArea
  main.show(); main.setBounds({ x: wa.x + 20, y: wa.y + 20, width: Math.min(960, wa.width - 40), height: Math.min(700, wa.height - 40) }); main.webContents.reload(); await wait(2500)
  await until(`!!(${byText("button", "Recordings")} || [...document.querySelectorAll("button.nav")].find((b) => b.textContent.includes("Recordings")))`)
  await click(`[...document.querySelectorAll("button.nav")].find((b) => b.textContent.includes("Recordings"))`)
  await until(`document.querySelectorAll(".row .title").length > 0`)
  await wait(800)
  const meetingsTab = await titles()
  const hasTabs = await js(`!!${tab("Meetings")} && !!${tab("Cold calls")}`)
  await shot("1-meetings-tab")
  check("Recordings has Meetings and Cold calls tabs", hasTabs)
  check("Meetings tab lists only the meetings (video and camera-off)", meetingsTab.length === 2 && meetingsTab.some((t) => t.includes("Demo meeting")) && meetingsTab.some((t) => t.includes("Demo audio meeting")), meetingsTab)
  if (hasTabs) {
    await click(tab("Cold calls"))
    await until(`[...document.querySelectorAll(".row .title")].some((e) => e.textContent.includes("Demo cold call"))`)
    await wait(800)
    const callsTab = await titles(); await shot("2-calls-tab")
    check("Cold calls tab lists only the call", callsTab.length === 1 && callsTab[0].includes("Demo cold call"), callsTab)
    await click(tab("Meetings")); await until(`[...document.querySelectorAll(".row .title")].some((e) => e.textContent.includes("Demo meeting"))`); await wait(500)
  }
  const asked = await (await fetch(`${process.env.STUB}/demo/asked`)).json()
  check("each tab asked the server for its own kind", asked.some((q) => q.includes("kind=meeting")) && asked.some((q) => q.includes("kind=call")), asked)

  // ---- The player.
  await click(`[...document.querySelectorAll(".row .title")].find((e) => e.textContent.includes("Demo meeting"))`)
  const loaded = await until(`(() => { const v = document.querySelector("video"); return v && v.readyState >= 2 })()`, 20000)
  await js(`(() => { const v = document.querySelector("video"); v.muted = true; return v.play().then(() => true, (e) => String(e)) })()`)
  const p0 = await stillPlaying()
  check("the meeting's video loads and plays", loaded && p0.ok, p0)
  await shot("3-player")

  // Button: in, then Esc: out (back to the window's own size).
  const before = main.getBounds()
  await click(byText("button", "Full screen")); await wait(2500)
  let s = await state(), w = winState()
  await shot("4-button-full")
  check("Full screen button: the video goes full screen", s.fullscreenElement === "VIDEO", { s, error: s.error })
  check("Full screen button: the window covers the screen", w.isFullScreen || coversScreen(w), w)
  check("Full screen button: shows Exit full screen while full", s.button === "Exit full screen" && s.pressed === "true", s)
  let p = await stillPlaying()
  check("the video keeps playing in full screen", p.ok, p)
  key("Escape"); await wait(2500)
  s = await state(); w = winState()
  await shot("5-after-esc")
    check("Esc leaves full screen", s.fullscreenElement === null && !w.isFullScreen, { s, w, before })
  log("window before / after the first full screen", { before, after: w.bounds })
  check("after Esc the button reads Full screen again", s.button === "Full screen", s)
  p = await stillPlaying()
  check("the video keeps playing after leaving full screen", p.ok, p)

  // A window the rep sized (after the app's first-run size, which on a 1024x768 CI screen is larger than the screen and
  // macOS keeps zoomed to the screen): full screen and back keeps that size.
  const sized = { x: wa.x + 60, y: wa.y + 60, width: 820, height: 580 }
  main.setBounds(sized); await wait(1200)
  const sizedNow = main.getBounds()
  await click(byText("button", "Full screen")); await wait(2500)
  const inFull = main.isFullScreen()
  key("Escape"); await wait(2500)
  const back = main.getBounds()
  check("a sized window: full screen and Esc bring it back to the same size", inFull && !main.isFullScreen() && JSON.stringify(back) === JSON.stringify(sizedNow), { sizedNow, inFull, back })

  // Double-click on the picture: in, then double-click again: out.
  await click(`document.querySelector("video")`, 2); await wait(2500)
  s = await state(); w = winState()
  await shot("6-dblclick-full")
  check("double-click: no false error while it went full screen", !s.error, s.error)
  check("double-click on the video goes full screen", s.fullscreenElement === "VIDEO" && (w.isFullScreen || coversScreen(w)), { s, w })
  const vb = await rectOf(`document.querySelector("video")`)
  await click(`document.querySelector("video")`, 2); await wait(2500)
  s = await state(); w = winState()
  check("double-click again leaves full screen", s.fullscreenElement === null && !w.isFullScreen, { s, w, vb })
  p = await stillPlaying()
  check("the video still plays at the end", p.ok, p)
  check("no full screen error shown", !s.error, s.error)
  await shot("7-end")

  // ---- A meeting recorded with the camera off: its audio plays in the app's <audio> player, no "no recording".
  await click(`[...document.querySelectorAll("button.ghost")].find((b) => b.textContent.includes("Recordings"))`)
  await until(`[...document.querySelectorAll(".row .title")].some((e) => e.textContent.includes("Demo audio meeting"))`)
  await wait(500)
  await click(`[...document.querySelectorAll(".row .title")].find((e) => e.textContent.includes("Demo audio meeting"))`)
  const aLoaded = await until(`(() => { const a = document.querySelector("audio"); return a && a.readyState >= 2 })()`, 20000)
  const aInfo = await js(`(() => { const a = document.querySelector("audio"); const empty = [...document.querySelectorAll(".card.empty")].map((e) => e.textContent.trim()); return { audio: !!a, src: a ? a.currentSrc || a.src : null, controls: a ? a.controls : null, duration: a ? a.duration : null, readyState: a ? a.readyState : null, networkState: a ? a.networkState : null, mediaError: a && a.error ? a.error.code : null, video: !!document.querySelector("video"), empty, title: document.title } })()`)
  await shot("8-audio-player")
  check("camera-off meeting: an audio player, no video, no 'no recording' message", aInfo.audio && aInfo.controls && !aInfo.video && aInfo.empty.length === 0, aInfo)
  check("camera-off meeting: the audio loads from the server's audioUrl", aLoaded && aInfo.src === "https://player-check.test/clip.mp3" && !aInfo.mediaError && Math.abs(aInfo.duration - 30) < 1.5, { aLoaded, served: served.filter((x) => x === "/clip.mp3").length, ...aInfo })
  // Trusted click on the player's own play control is not reachable (native controls); start it like the video above.
  const aStart = await js(`(() => { const a = document.querySelector("audio"); a.muted = true; return a.play().then(() => true, (e) => String(e)) })()`)
  // Sampled for 6 s. Audio-only playback runs on the machine's sound device clock: the CI Mac's "Apple Virtual Sound
  // Device" plays at about half speed for any <audio>, so the app is compared with a bare <audio> on the same machine.
  const sample = async (wc) => { const t = []; for (let i = 0; i <= 12; i++) { t.push(await wc.executeJavaScript(`(() => { const a = document.querySelector("audio"); return { t: +a.currentTime.toFixed(3), paused: a.paused, error: a.error ? a.error.code : null } })()`)); await wait(500) } return t }
  const samples = await sample(main.webContents)
  await js(`document.querySelector("audio").pause()`)
  const last = samples[12]
  const aPlay = { aStart, total: +(last.t - samples[0].t).toFixed(2), paused: last.paused, error: last.error, t: samples.map((x) => x.t) }
  let ctl = null
  try {
    const cw = new BrowserWindow({ show: false, webPreferences: { autoplayPolicy: "no-user-gesture-required" } })
    await cw.loadURL("data:text/html,<audio src='https://player-check.test/clip.mp3' muted></audio>")
    await cw.webContents.executeJavaScript(`document.querySelector("audio").play().then(() => true, (e) => String(e))`)
    const ct = await sample(cw.webContents)
    ctl = { total: +(ct[12].t - ct[0].t).toFixed(2), t: ct.map((x) => x.t) }
    cw.destroy()
  } catch (e) { ctl = { error: String(e) } }
  log("control: bare <audio> outside the app, same file, same machine", ctl)
  check("camera-off meeting: the audio plays (time advances, not stalled)", aStart === true && !last.paused && !last.error && aPlay.total >= 1.5, aPlay)
  check("camera-off meeting: plays as fast as a bare <audio> on this machine (>= 85%)", ctl && ctl.total > 0 && aPlay.total >= 0.85 * ctl.total, { app: aPlay.total, bare: ctl && ctl.total, wallClock: 6 })
  // The transcript seeks the audio like the video.
  const seekable = await js(`(() => { const a = document.querySelector("audio"); a.currentTime = 12; return new Promise((r) => setTimeout(() => r(a.currentTime), 600)) })()`)
  check("camera-off meeting: the audio seeks", seekable >= 11.5, seekable)
  await shot("9-audio-playing")
}
setTimeout(() => { log("timeout"); save(); app.exit(0) }, 180000)
app.whenReady().then(() => wait(1500)).then(run).catch((e) => { check("harness ran", false, String(e && e.stack || e)) }).finally(() => { save(); setTimeout(() => app.exit(0), 500) })
require(path.join(OUT, "main/index.js"))
