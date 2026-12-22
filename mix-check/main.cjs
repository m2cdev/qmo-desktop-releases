// npx electron mix-check/main.cjs <dir with check.html + qmo-mix-worklet.js>
const { app, BrowserWindow } = require("electron")
const path = require("path")
const dir = path.resolve(process.argv[process.argv.length - 1])
app.whenReady().then(() => {
  const w = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true } })
  w.loadFile(path.join(dir, "check.html"))
  const t = setInterval(() => {
    const s = w.getTitle()
    if (s.startsWith("RESULT")) { console.log(s); clearInterval(t); app.exit(JSON.parse(s.slice(7)).pass ? 0 : 1) }
  }, 200)
  setTimeout(() => { console.log("TIMEOUT " + w.getTitle()); app.exit(1) }, 60000)
})
