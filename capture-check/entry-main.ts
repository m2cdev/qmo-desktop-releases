// Capture check main process: the app's own tab bridge and faststart, a slide page to share, and Chrome with the
// app's Qmo extension (loaded over the DevTools pipe, its action clicked on the slide tab).
import { app, BrowserWindow, ipcMain, session, desktopCapturer } from "electron"
import { spawn, type ChildProcess } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { startTabBridge } from "../../app/src/main/tab-bridge"
import { faststartFile } from "../../app/src/main/mp4-faststart"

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
  const send = (method: string, params: object = {}) => new Promise<any>((r) => { const i = ++id; pending.set(i, r); out.write(JSON.stringify({ id: i, method, params }) + "\0") })
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  await sleep(3000)
  const ld = await send("Extensions.loadUnpacked", { path: EXT }); log("chrome loadUnpacked " + JSON.stringify(ld.result || ld.error))
  const t = await send("Target.createTarget", { url }); log("chrome tab " + JSON.stringify(t.result || t.error))
  await sleep(3000)
  const all = await send("Target.getTargets", { filter: [{ type: "tab" }] })
  const tab = (all.result?.targetInfos || []).find((x: any) => x.type === "tab" && String(x.url).includes("slide.html"))
  const tr = await send("Extensions.triggerAction", { id: ld.result?.id, targetId: tab?.targetId }); log("chrome triggerAction " + JSON.stringify(tr.result || tr.error))
  return ld.result?.id || ""
}

app.whenReady().then(async () => {
  const slide = fs.readFileSync(path.join(__dirname, "slide.html"))
  const server = http.createServer((_q, r) => { r.writeHead(200, { "content-type": "text/html" }).end(slide) }).listen(4810, "127.0.0.1")
  session.defaultSession.setDisplayMediaRequestHandler(async (_req, cb) => {
    const sources = await desktopCapturer.getSources({ types: ["screen"] }).catch((e) => { log("sources error " + e); return [] })
    log("screens " + sources.map((s) => s.id).join(","))
    cb(sources[0] ? { video: sources[0], audio: process.platform === "linux" ? undefined : "loopback" } : {})
  })
  const win = new BrowserWindow({ width: 900, height: 700, show: true, webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: false } })
  const bridge = await startTabBridge((m) => { log("ext->app " + m.type); win.webContents.send("tab:signal", m) })
  log("bridge port " + bridge.port)
  ipcMain.on("tab:send", (_e, m) => { log("app->ext " + m.type); bridge.send(m) })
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
  setTimeout(() => { log("TIMEOUT"); try { chrome?.kill() } catch { /* gone */ } app.exit(2) }, 8 * 60_000)
  await win.loadFile(path.join(__dirname, "render.html"))
})
