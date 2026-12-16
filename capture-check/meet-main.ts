// The fake meeting as its own app (its own process), like a real Meet tab in Chrome or the Zoom app: Windows never
// lists a capturing app's own windows, so a window inside the check itself would not be a fair test there.
// Commands on stdin, one per line: move, minimize, restore, focus, state, close.
import { app, BrowserWindow } from "electron"
import os from "node:os"
import path from "node:path"
import readline from "node:readline"

app.setPath("userData", path.join(os.tmpdir(), "qmo-fake-meet-" + process.pid))
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required")
const say = (o: object) => process.stdout.write(JSON.stringify(o) + "\n")
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 1280, height: 720, x: 40, y: 40, show: true, title: "Meet - abc-defg-hij", webPreferences: { backgroundThrottling: false } })
  w.on("page-title-updated", (e) => e.preventDefault())
  await w.loadFile(path.join(__dirname, "meeting.html"))
  w.focus()
  say({ ready: true })
  readline.createInterface({ input: process.stdin }).on("line", (l) => {
    const c = l.trim()
    if (c === "focus") w.focus()
    else if (c === "move") { const [x, y] = w.getPosition(); w.setPosition(x + 220, y + 90) }
    else if (c === "minimize") w.minimize()
    else if (c === "restore") { w.restore(); w.focus() }
    else if (c === "close") { w.destroy(); app.exit(0); return }
    say({ cmd: c, position: w.getPosition(), minimized: w.isMinimized() })
  })
})
