// Capture check main process: the app's own tab bridge and faststart, a slide page to share, and Chrome with the
// app's Qmo extension (loaded over the DevTools pipe, its action clicked on the slide tab).
import { app, BrowserWindow, ipcMain, session, desktopCapturer } from "electron"
import { spawn, type ChildProcess } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { startTabBridge } from "../../app/src/main/tab-bridge"
import { faststartFile } from "../../app/src/main/mp4-faststart"

// The app's own rule (src/main/index.ts setDisplayMediaRequestHandler): the picked source, a closed pick refused.
let chosenSourceId: string | null = null

if (process.platform === "darwin") app.commandLine.appendSwitch("enable-features", "MacLoopbackAudioForScreenShare,MacSckSystemAudioLoopbackOverride")
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required")
app.commandLine.appendSwitch("disable-features", "WebRtcHideLocalIpsWithMdns")

const OUT = process.env.CAPOUT || path.join(process.cwd(), "capout")
const EXT = process.env.EXTDIR || path.join(process.cwd(), "extension")
fs.mkdirSync(OUT, { recursive: true })
const log = (s: string) => { console.log(s); fs.appendFileSync(path.join(OUT, "harness.log"), s + "\n") }
let chrome: ChildProcess | null = null

function chromePath(): string {
  const c = process.platform === "darwin" ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
    : process.platform === "win32" ? ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"]
    : ["/usr/bin/google-chrome"]
  return process.env.CHROME || c.find((p) => fs.existsSync(p)) || c[0]
}

async function startTab(url: string): Promise<string> {
  const prof = path.join(OUT, "chrome-profile")
  chrome = spawn(chromePath(), ["--remote-debugging-pipe", "--enable-unsafe-extension-debugging", `--user-data-dir=${prof}`, "--no-first-run", "--no-default-browser-check",
    "--window-size=1440,900", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] })
  chrome.stdio[2]?.on("data", (d) => fs.appendFileSync(path.join(OUT, "chrome.log"), d))
  const out = chrome.stdio[3] as NodeJS.WritableStream, inp = chrome.stdio[4] as NodeJS.ReadableStream
  let id = 0, buf = ""
  const pending = new Map<number, (m: any) => void>()
  inp.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\0")) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (m.id && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id) } } })
  const send = (method: string, params: object = {}, sessionId?: string) => new Promise<any>((r) => { const i = ++id; pending.set(i, r); out.write(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0") })
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  await sleep(3000)
  const ld = await send("Extensions.loadUnpacked", { path: EXT }); log("chrome loadUnpacked " + JSON.stringify(ld.result || ld.error))
  // On install the extension opens its welcome tab, which takes focus; the popup then looks at that page (can't be
  // recorded). A rep clicks the button on the meeting tab, so the check closes the welcome tab first.
  // On a slow runner (Apple silicon, 3 cores) the welcome tab opens seconds after install and takes the front: wait for
  // it, and close it again right before the click, or the popup reads the welcome page (which it rightly can't record).
  const closeWelcome = async () => { let n = 0; for (const x of ((await send("Target.getTargets")).result?.targetInfos || [])) if (String(x.url).endsWith("/welcome.html")) { log("chrome welcome tab closed"); await send("Target.closeTarget", { targetId: x.targetId }); n++ } return n }
  for (let i = 0; i < 40 && !(await closeWelcome()); i++) await sleep(250)
  const t = await send("Target.createTarget", { url }); log("chrome tab " + JSON.stringify(t.result || t.error))
  await sleep(3000)
  const all = await send("Target.getTargets", { filter: [{ type: "tab" }] })
  const tab = (all.result?.targetInfos || []).find((x: any) => x.type === "tab" && String(x.url).includes("slide.html"))
  await closeWelcome()
  const tr = await send("Extensions.triggerAction", { id: ld.result?.id, targetId: tab?.targetId }); log("chrome triggerAction " + JSON.stringify(tr.result || tr.error))
  // Since 0.1.132 the toolbar button opens a popup and the rep presses Record this tab there (tabCapture needs that
  // click), so the check presses it the same way.
  let popup: any = null
  for (let i = 0; i < 20 && !popup; i++) {
    await sleep(500)
    const ts = await send("Target.getTargets")
    popup = (ts.result?.targetInfos || []).find((x: any) => String(x.url).endsWith("/popup.html"))
  }
  log("chrome popup " + (popup ? popup.url : "not found"))
  if (popup) {
    const at = await send("Target.attachToTarget", { targetId: popup.targetId, flatten: true })
    const sid = at.result?.sessionId
    let clicked: any = null
    for (let i = 0; i < 20; i++) {
      clicked = await send("Runtime.evaluate", { expression: "(() => { const b = document.getElementById('record'); if (!b || b.closest('section')?.hidden || b.disabled) return false; b.click(); return true })()", userGesture: true, returnByValue: true }, sid)
      if (clicked.result?.result?.value === true) break
      await sleep(500)
    }
    const shown = await send("Runtime.evaluate", { expression: "[...document.querySelectorAll('main section')].filter(s=>!s.hidden).map(s=>s.id).join(',')", returnByValue: true }, sid)
    log("chrome popup Record this tab " + JSON.stringify(clicked?.result?.result?.value ?? clicked?.error) + " (popup showed " + JSON.stringify(shown?.result?.result?.value ?? "") + ")")
  }
  return ld.result?.id || ""
}

app.whenReady().then(async () => {
  const slide = fs.readFileSync(path.join(__dirname, "slide.html"))
  const server = http.createServer((_q, r) => { r.writeHead(200, { "content-type": "text/html" }).end(slide) }).listen(4810, "127.0.0.1")
  session.defaultSession.setDisplayMediaRequestHandler(async (_req, cb) => {
    const sources = await desktopCapturer.getSources({ types: ["window", "screen"] }).catch((e) => { log("sources error " + e); return [] })
    const screens = sources.filter((s) => s.id.startsWith("screen"))
    log("screens " + screens.map((s) => s.id).join(",") + " chosen " + chosenSourceId)
    const chosen = chosenSourceId ? sources.find((s) => s.id === chosenSourceId) : undefined
    if (chosenSourceId && !chosen) { log("chosen source gone: refused"); cb({}); return }
    const pick = chosen ?? screens[0]
    cb(pick ? { video: pick, audio: process.platform === "linux" ? undefined : "loopback" } : {})
  })
  // Meeting window check (Youssef 2026-12-16): a fake Meet window, found and recorded the way the start dialog does.
  // The fake meeting runs as its own app (meet-main.ts), the way a real meeting window belongs to Chrome or Zoom.
  let meet: ChildProcess | null = null
  let waiters: Array<(m: any) => void> = []
  const meetCmd = (c: string) => new Promise<any>((r) => { http.get("http://127.0.0.1:4811/" + c, (res) => { let b = ""; res.on("data", (d) => { b += d }); res.on("end", () => { try { r(JSON.parse(b)) } catch { r({}) } }) }).on("error", (e) => { log("meeting cmd " + c + " " + e); r({}) }) })
  ipcMain.handle("openMeeting", async () => {
    meet = spawn(process.execPath, [path.join(__dirname, "meet-main.js")], { stdio: ["pipe", "pipe", "ignore"] })
    let buf = ""
    meet.stdout!.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(line); waiters.shift()?.(m) } catch { /* not ours */ } } })
    await new Promise<any>((r) => { waiters.push(r); setTimeout(() => r({ ready: false }), 20000) }).then((m) => log("meeting app " + JSON.stringify(m)))
    await new Promise((r) => setTimeout(r, 2500))
    log("meeting audio " + JSON.stringify(await meetCmd("audio")))
  })
  ipcMain.handle("closeMeeting", async () => { void meetCmd("close"); await new Promise((r) => { meet?.once("exit", r); setTimeout(r, 5000) }); meet = null; waiters = [] })
  // During the meeting recording (Youssef 2026-12-16 "if I move my screen it records the other screen"): an unrelated
  // app (solid magenta) is opened on top of the meeting and focused, the meeting window is moved, then minimized and
  // brought back. The recording must stay on the meeting the whole time. Timings are from the call.
  const dance: Record<string, unknown> = {}
  const listed = async () => (await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 0, height: 0 } })).some((s) => s.id === chosenSourceId)
  ipcMain.handle("meetingDance", () => {
    const at = (ms: number, f: () => unknown) => setTimeout(() => { Promise.resolve(f()).catch((e) => log("dance error " + e)) }, ms)
    let cover: BrowserWindow | null = null
    at(6000, () => {
      cover = new BrowserWindow({ width: 1400, height: 820, x: 0, y: 0, show: true, title: "Unrelated app", backgroundColor: "#ff00ff" })
      void cover.loadURL("data:text/html,<body style='margin:0;background:%23ff00ff'><h1>Unrelated app</h1></body>"); cover.focus(); log("dance: cover on top")
    })
    at(12000, async () => { cover?.close(); cover = null; await meetCmd("focus"); log("dance: cover closed") })
    at(13000, async () => { dance.moved = (await meetCmd("move")).position; log("dance: moved " + dance.moved) })
    at(17000, async () => { dance.listedBefore = await listed(); await meetCmd("minimize"); log("dance: minimized") })
    at(19000, async () => { dance.minimizedReally = (await meetCmd("state")).minimized; dance.listedWhileMinimized = await listed(); log("dance: listed while minimized " + dance.listedWhileMinimized) })
    at(21000, async () => { await meetCmd("restore"); await new Promise((r) => setTimeout(r, 800)); dance.listedAfterRestore = await listed(); log("dance: restored, listed " + dance.listedAfterRestore) })
  })
  // Move only (no cover window): is a moved window's picture kept on its own?
  ipcMain.handle("meetingMoveOnly", () => { setTimeout(() => { void meetCmd("move").then((m) => log("move-only: moved " + m.position)) }, 3000) })
  ipcMain.handle("danceResult", () => dance)
  ipcMain.handle("sources", async () => {
    const own = win.getMediaSourceId()
    const list = await desktopCapturer.getSources({ types: ["window", "screen"], thumbnailSize: { width: 32, height: 20 } })
    return list.filter((s) => s.id !== own).map((s) => ({ id: s.id, name: s.name, kind: s.id.startsWith("screen") ? "screen" : "window", thumbnail: "" }))
  })
  ipcMain.handle("choose", (_e, id: string | null) => { chosenSourceId = id })
  const win = new BrowserWindow({ width: 900, height: 700, show: true, webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: false } })
  const bridge = await startTabBridge((m) => { log("ext->app " + m.type); win.webContents.send("tab:signal", m) })
  log("bridge port " + bridge.port)
  ipcMain.on("tab:send", (_e, m) => { log("app->ext " + m.type); bridge.send(m) })
  // The app's tab receiver (since 0.1.133) asks for the link state and can send control messages.
  ipcMain.handle("tab:bridge", () => ({ port: bridge.port, ...((bridge as any).controlState?.() ?? { linked: false, grants: 0 }) }))
  ipcMain.on("tab:control", (_e, m) => { log("app->ext control " + m.type); (bridge as any).control?.(m) })
  ipcMain.on("log", (_e, s) => log("R: " + s))
  ipcMain.handle("startTab", () => startTab("http://127.0.0.1:4810/slide.html"))
  ipcMain.handle("save", async (_e, name: string, b: ArrayBuffer) => {
    const f = path.join(OUT, name); fs.writeFileSync(f, Buffer.from(b))
    const ok = /\.mp4$/.test(name) ? await faststartFile(f) : false
    log(`saved ${name} ${b.byteLength} bytes, faststart ${ok}`); return ok
  })
  ipcMain.on("done", (_e, result) => {
    fs.writeFileSync(path.join(OUT, "result.json"), JSON.stringify(result, null, 2))
    try { chrome?.kill() } catch { /* gone */ }
    bridge.close(); server.close(); setTimeout(() => app.exit(0), 500)
  })
  setTimeout(() => { log("TIMEOUT"); try { chrome?.kill(); meet?.kill() } catch { /* gone */ } app.exit(2) }, 8 * 60_000)
  await win.loadFile(path.join(__dirname, "render.html"))
})
