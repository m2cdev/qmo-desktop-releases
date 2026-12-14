// A stand-in meeting app for bubble-check: a SEPARATE Electron process (another app to the OS) that opens the demo
// meeting page and goes native full screen (macOS: its own full-screen Space, like Zoom / Meet in full screen;
// Windows: a borderless window over the whole monitor). Nobody is on it: the camera tiles are Chromium's fake device.
// env: MEETING_URL, MEET_READY (written once full screen), MEET_STOP (exit when it appears), MEET_SHOT, MEET_USERDATA
const { app, BrowserWindow, screen } = require("electron")
const fs = require("fs")
app.commandLine.appendSwitch("use-fake-device-for-media-stream")
app.commandLine.appendSwitch("use-fake-ui-for-media-stream")
app.setPath("userData", process.env.MEET_USERDATA)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 1200, height: 760, show: false, backgroundColor: "#1a1a1a", title: "Demo meeting (stand-in, nobody is on it)", autoHideMenuBar: true })
  w.removeMenu() // Windows: no File/Edit strip, so the full-screen frame matches its own capture (Zoom has none either)
  await w.loadURL(process.env.MEETING_URL)
  w.show(); w.focus(); app.focus({ steal: true })
  await wait(800)
  w.setFullScreen(true)
  for (let t = 0; t < 15000 && !w.isFullScreen(); t += 250) await wait(250)
  await wait(2500) // the macOS full-screen Space animation
  try { fs.writeFileSync(process.env.MEET_SHOT, (await w.webContents.capturePage()).toPNG()) } catch {}
  fs.writeFileSync(process.env.MEET_READY, JSON.stringify({ fullScreen: w.isFullScreen(), bounds: w.getBounds(), display: screen.getDisplayMatching(w.getBounds()).bounds, focused: w.isFocused(), pid: process.pid }))
  for (;;) { if (fs.existsSync(process.env.MEET_STOP)) break; await wait(300) }
  app.exit(0)
})
