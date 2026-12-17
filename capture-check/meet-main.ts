// The fake meeting as its own app (its own process), like a real Meet tab in Chrome or the Zoom app: Windows never
// lists a capturing app's own windows, so a window inside the check itself would not be a fair test there.
// Commands over local HTTP (GET http://127.0.0.1:4811/<cmd>; stdin never reaches an Electron app on Windows):
// move, minimize, restore, focus, state, close.
import { app, BrowserWindow } from "electron"
import os from "node:os"
import path from "node:path"
import http from "node:http"

app.setPath("userData", path.join(os.tmpdir(), "qmo-fake-meet-" + process.pid))
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required")
const say = (o: object) => process.stdout.write(JSON.stringify(o) + "\n")
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 1280, height: 720, x: 40, y: 40, show: true, title: "Meet - abc-defg-hij", webPreferences: { backgroundThrottling: false } })
  w.on("page-title-updated", (e) => e.preventDefault())
  await w.loadFile(path.join(__dirname, "meeting.html"))
  w.focus()
  say({ ready: true })
  http.createServer((q, r) => {
    const c = String(q.url).slice(1)
    if (c === "focus") w.focus()
    else if (c === "move") { const [x, y] = w.getPosition(); w.setPosition(x + 220, y + 90) }
    else if (c === "minimize") w.minimize()
    else if (c === "restore") { w.restore(); w.focus() }
    else if (c === "audio") { void w.webContents.executeJavaScript("(async()=>({state:ctx.state,sinkId:ctx.sinkId,sampleRate:ctx.sampleRate,baseLatency:ctx.baseLatency,outputLatency:ctx.outputLatency,time:ctx.currentTime,outs:(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audiooutput').map(d=>d.deviceId.slice(0,12)+' '+d.label)}))()").then((a) => r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(a)), (e) => r.end(JSON.stringify({ error: String(e) }))); return }
    else if (c === "close") { r.end("{}"); w.destroy(); setTimeout(() => app.exit(0), 100); return }
    r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ cmd: c, position: w.getPosition(), minimized: w.isMinimized() }))
  }).listen(4811, "127.0.0.1")
})
