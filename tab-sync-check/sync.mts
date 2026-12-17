// Qmo one control (Youssef 2026-12-17): Qmo in Chrome and Qmo Desktop start and stop together.
// Runs the real extension (extension/ in qmo-desktop) in real Chrome against the desktop's real bridge
// (src/main/tab-bridge.ts), with a WebRTC receiver page standing in for the desktop window, and records what arrives.
//   node --experimental-strip-types sync.mts <path to extension>
import { spawn } from "node:child_process"
import http from "node:http"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { startTabBridge } from "./tab-bridge.ts"
const T0 = Date.now()
const log = (s: string) => console.log(((Date.now() - T0) / 1000).toFixed(1).padStart(6), s)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const meet = `<!doctype html><title>Fake meeting</title><body style="margin:0"><canvas id=c width=1280 height=720></canvas><script>const c=document.getElementById('c').getContext('2d');function f(){c.fillStyle='hsl('+(Date.now()/10%360)+',60%,50%)';c.fillRect(0,0,1280,720);c.fillStyle='#fff';c.font='80px sans-serif';c.fillText(new Date().toISOString(),40,380);requestAnimationFrame(f)}f()</script>`
http.createServer((q, r) => { r.writeHead(200, { "content-type": "text/html" }).end(q.url?.startsWith("/recv") ? "<title>recv</title>" : meet) }).listen(4821, "127.0.0.1")
const prof = fs.mkdtempSync(path.join(os.tmpdir(), "qmo-sync-"))
const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : process.platform === "win32" ? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" : "/usr/bin/google-chrome")
const chrome = spawn(CHROME, ["--remote-debugging-pipe", "--enable-unsafe-extension-debugging", `--user-data-dir=${prof}`, "--no-first-run", "--no-default-browser-check", "--no-sandbox", "--autoplay-policy=no-user-gesture-required", "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] })
const out = chrome.stdio[3] as NodeJS.WritableStream, inp = chrome.stdio[4] as NodeJS.ReadableStream
let id = 0, buf = ""; const pending = new Map<number, (m: any) => void>()
inp.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\0")) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (m.id && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id) } } })
const send = (method: string, params: object = {}, sessionId?: string) => new Promise<any>((r) => { const i = ++id; pending.set(i, r); out.write(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0") })
const targets = async () => (await send("Target.getTargets")).result?.targetInfos || []
const attach = async (targetId: string) => (await send("Target.attachToTarget", { targetId, flatten: true })).result?.sessionId
const ev = async (s: string, e: string) => { const r = await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }, s); if (r.error) log("CDP error " + JSON.stringify(r.error).slice(0, 200)); return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description ?? r.result?.exceptionDetails?.text }
const results: Array<[string, boolean, string]> = []
const check = (name: string, ok: boolean, detail = "") => { results.push([name, ok, detail]); log(`${ok ? "PASS" : "FAIL"} ${name} ${detail}`) }
const until = async (fn: () => boolean | Promise<boolean>, ms: number) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(100) } return false }

// ---- fake desktop renderer: bridge + a receiver page in Chrome (stands in for tab-receiver.ts)
const got: Array<Record<string, unknown>> = []
let recvS = ""
let bridge: Awaited<ReturnType<typeof startTabBridge>>
const onMsg = async (m: Record<string, unknown>) => {
  got.push(m)
  if (m.type !== "ice" && m.type !== "offer") log(`desktop <- ${JSON.stringify(m).slice(0, 120)}`)
  // tab-receiver.ts: a dialer tab shared for Coach this tab is read at COACH_FPS (2); a meeting tab at up to 60.
  if (m.type === "hello") { bridge.send({ type: "ready", maxWidth: 4096, maxHeight: 2304, fps: m.purpose === "coach" ? 2 : 60 }); bridge.control({ type: "cancel" }) }
  if (m.type === "offer") {
    const sdp = await ev(recvS, `(async()=>{window.ice=[];window.nf=0;window.trk=null;if(window.pc)window.pc.close();const pc=new RTCPeerConnection({iceServers:[]});window.pc=pc;pc.onicecandidate=e=>{if(e.candidate)window.ice.push(e.candidate.toJSON())};pc.ontrack=e=>{window.trk=e.track;const v=document.createElement('video');v.muted=true;v.srcObject=new MediaStream([e.track]);v.play();window.v=v;const cb=()=>{window.nf++;v.requestVideoFrameCallback(cb)};v.requestVideoFrameCallback(cb)};await pc.setRemoteDescription({type:'offer',sdp:${JSON.stringify(m.sdp)}});const a=await pc.createAnswer();await pc.setLocalDescription(a);return a.sdp})()`)
    bridge.send({ type: "answer", sdp })
  }
  if (m.type === "ice") await ev(recvS, `window.pc&&window.pc.addIceCandidate(${JSON.stringify(m.candidate)}).then(()=>1,()=>0)`)
}
const pumpIce = setInterval(async () => { if (!recvS) return; const c = await ev(recvS, `(()=>{const x=window.ice||[];window.ice=[];return x})()`); for (const cand of (c as any[]) || []) bridge.send({ type: "ice", candidate: cand }) }, 150)
// 0.1.135: the bridge tells the app once Qmo for Chrome has reached it, so the app hides "Get Qmo for Chrome" (older refs ignore the extra argument).
let seen = 0
bridge = await startTabBridge((m) => void onMsg(m), [47811, 47812, 47813], () => ({ version: "0.1.134", signedIn: true }), 20_000, () => { seen++ })
log(`bridge on ${bridge.port}`)

await sleep(2500)
const ld = await send("Extensions.loadUnpacked", { path: process.argv[2] }); const ext = ld.result?.id; log("ext " + ext)
// The welcome tab opens on install, up to several seconds later on a slow runner, and takes the front: close it as soon
// as it shows (else the popup checks read the welcome page, which Qmo rightly can't record).
const closeWelcome = async () => { let n = 0; for (const x of await targets()) if (String(x.url).endsWith("/welcome.html")) { await send("Target.closeTarget", { targetId: x.targetId }); n++ } return n }
for (let i = 0; i < 40 && !(await closeWelcome()); i++) await sleep(250)
const mk = async (u: string) => { await send("Target.createTarget", { url: u }); await sleep(1500); const all = (await send("Target.getTargets")).result?.targetInfos || []; const page = all.filter((x: any) => x.type === "page" && String(x.url).startsWith(u)).pop(); const tabs = (await send("Target.getTargets", { filter: [{ type: "tab" }] })).result?.targetInfos || []; const tab = tabs.filter((x: any) => String(x.url).startsWith(u)).pop(); return { ...page, tabTargetId: tab?.targetId } }
const recv = await mk("http://127.0.0.1:4821/recv"); recvS = await attach(recv.targetId)
const swS = await attach((await targets()).find((x: any) => x.type === "service_worker" && String(x.url).includes(ext)).targetId)
check("0 desktop sees Qmo for Chrome is installed (hides Get Qmo for Chrome)", await until(() => seen > 0, 35_000), `seen ${seen}`)
const recState = async () => await ev(swS, `chrome.storage.session.get(null).then(x=>JSON.stringify({rec:x.rec&&x.rec.state,err:x.rec&&x.rec.error,pending:!!x.pending,grants:(x.grants||[]).length}))`)
const popupAction = async (tabTarget: string, click?: string, read?: string) => {
  if (await closeWelcome()) { log("closed a late welcome tab"); await sleep(300) }
  const tr = await send("Extensions.triggerAction", { id: ext, targetId: tabTarget }); if (tr.error) log("trigger " + JSON.stringify(tr.error)); await sleep(900)
  let p: any = null
  for (let i = 0; i < 30 && !p; i++) { p = (await targets()).find((x: any) => String(x.url).endsWith("/popup.html")); if (!p) await sleep(100) }
  if (!p) return "no popup"
  const ps = await attach(p.targetId)
  // A slow runner (Apple silicon, 3 cores) can take seconds to render the popup: wait for it (or for it to close itself).
  let shown: any = ""
  for (let i = 0; i < 60 && !shown; i++) { await sleep(100); shown = await ev(ps, `[...document.querySelectorAll('main section')].filter(s=>!s.hidden).map(s=>s.id).join(',')`); if (shown === undefined) break }
  await sleep(400)
  const said = read ? await ev(ps, read) : ""
  if (click) await ev(ps, `document.getElementById(${JSON.stringify(click)}).click()`)
  await sleep(click ? 900 : 300)
  const after = click ? await ev(ps, `[...document.querySelectorAll('main section')].filter(s=>!s.hidden).map(s=>s.id+':'+(s.querySelector('#errorText')?.textContent||'')).join(',')`) : ""
  await send("Target.closeTarget", { targetId: p.targetId })
  return read ? `${shown} | ${said}${after ? " | " + after : ""}` : after ? `${shown} | ${after}` : shown
}
const frames = async () => Number(await ev(recvS, `(async()=>{if(!window.pc)return 0;let n=0;(await window.pc.getStats()).forEach(r=>{if(r.type==='inbound-rtp'&&r.kind==='video')n=r.framesDecoded||0});return n-(window.nf0||0)})()`))
// GitHub's Apple silicon runner (3 cores, no GPU) decodes a 1960x1100 share at 8 to 22 fps, and right after the share
// starts sometimes under 2 fps for a while: give it 30 s to show 20 frames. Its VP8 encoder can also hand over the
// stand-in recording's data seconds after stop.
const live = async (ms = 30000) => until(async () => (await frames()) > 20, ms)
const recording = async (label: string) => {
  // Which recorder works on a GitHub runner varies: Intel's H.264 one handed over 0 bytes, Apple silicon's VP8 one
  // starved at 1960x1100. Try VP8, then H.264 (the app's), 5 s each.
  let r: unknown = ""
  for (const mt of ["video/webm;codecs=vp8", "video/mp4;codecs=avc1.640033"]) {
    r = await ev(recvS, `(async()=>{const t=window.trk;if(!t)return 'no track';const mt=${JSON.stringify(mt)};if(!MediaRecorder.isTypeSupported(mt))return JSON.stringify({bytes:0,unsupported:mt});const rec=new MediaRecorder(new MediaStream([t]),{mimeType:mt,videoBitsPerSecond:2e6});const ch=[];rec.ondataavailable=e=>ch.push(e.data);const fd=async()=>{let n=0;(await window.pc.getStats()).forEach(r=>{if(r.type==='inbound-rtp'&&r.kind==='video')n=r.framesDecoded||0});return n};const stopped=new Promise(r=>rec.onstop=r);const f0=await fd();rec.start(1000);await new Promise(r=>setTimeout(r,5000));if(rec.state!=='inactive')rec.stop();await Promise.race([stopped,new Promise(r=>setTimeout(r,12000))]);const b=new Blob(ch);return JSON.stringify({mime:mt,bytes:b.size,w:window.v.videoWidth,h:window.v.videoHeight,fps:Math.round(((await fd())-f0)/5)})})()`)
    log(`${label} recording: ${r}`)
    try { const j = JSON.parse(String(r)); if (j.bytes > 5_000 && j.w > 0 && j.fps >= 5) return r } catch { /* next */ }
  }
  return ""
}

// 1. The extension finds Qmo Desktop by itself.
check("1 extension links to desktop on install", await until(() => bridge.controlState().linked, 10000), JSON.stringify(bridge.controlState()))

// 2. Record in desktop, never-clicked meeting tab: Chrome needs the one click; the extension says so and waits.
const tabA = await mk("http://127.0.0.1:4821/meet-a"); 
got.length = 0
bridge.control({ type: "record" })
check("2 desktop Record on a never-clicked tab asks for the one click", await until(() => got.some((m) => m.type === "need_click"), 4000), String(await recState()))
// 3. One click on Qmo on the meeting tab: the recording starts with no Record press in Chrome.
const shown = await popupAction(tabA.tabTargetId)
check("3 one Qmo click starts it (no Record press)", (await until(() => got.some((m) => m.type === "hello" && m.from === "desktop"), 4000)) && (await live()), `popup showed ${shown}; ${await recState()}`)
check("3b produced recording (desktop start after click)", Boolean(await recording("3b")))

// 4. End in the desktop stops the extension.
got.length = 0
bridge.send({ type: "stop" })
check("4 desktop End stops the extension's capture", await until(async () => String(await recState()).includes('"rec":null') || !String(await recState()).includes('"rec":"'), 4000), String(await recState()))
// 5. Record in desktop again: same tab, no click at all.
got.length = 0
await ev(recvS, "window.nf0=0;if(window.pc){window.pc.close();window.pc=null}")
bridge.control({ type: "record" })
check("5 desktop Record with no click (tab clicked once before)", (await until(() => got.some((m) => m.type === "hello" && m.from === "desktop"), 4000)) && (await live()) && !got.some((m) => m.type === "need_click"), String(await recState()))
check("5b produced recording (desktop start, zero clicks)", Boolean(await recording("5b")))
// 6. Duplicate Record while recording: nothing new.
got.length = 0
bridge.control({ type: "record" })
await sleep(1500)
check("6 second desktop Record while recording makes no second share", !got.some((m) => m.type === "hello"), JSON.stringify(got.map((m) => m.type)))
// 7. Stop in Chrome ends the desktop side.
got.length = 0
const s7 = await popupAction(tabA.tabTargetId, "stop")
check("7 Stop in Chrome tells the desktop (bye)", await until(() => got.some((m) => m.type === "bye" || m.type === "gone"), 4000), `popup showed ${s7}; ${JSON.stringify(got.map((m) => m.type))}`)
// 8. Record this tab in Chrome: the desktop hears it came from Chrome (it opens and starts the meeting).
got.length = 0
await ev(recvS, "window.nf0=0;if(window.pc){window.pc.close();window.pc=null}")
const s8 = await popupAction(tabA.tabTargetId, "record")
check("8 Record this tab in Chrome reaches the desktop as a Chrome start", (await until(() => got.some((m) => m.type === "hello" && m.from === "chrome"), 4000)) && (await live()), `popup showed ${s8}`)
bridge.send({ type: "stop" }); await sleep(800)
// 9. Cancel: desktop Record on a new tab then Cancel; a later click on Qmo does not start anything.
const tabB = await mk("http://127.0.0.1:4821/meet-b")
await send("Target.activateTarget", { targetId: tabB.targetId }); await sleep(500)
got.length = 0
bridge.control({ type: "record" })
await sleep(1200)
check("9 front tab never clicked: no older tab is recorded, it asks for the click", !got.some((m) => m.type === "hello") && got.some((m) => m.type === "need_click"), JSON.stringify(got.map((m) => m.type)))
got.length = 0
bridge.control({ type: "cancel" })
await sleep(500)
const s9 = await popupAction(tabB.tabTargetId)
await sleep(1500)
check("9b after Cancel in the desktop, opening Qmo on a tab starts nothing", !got.some((m) => m.type === "hello"), `popup ${s9}; ${await recState()}`)
// 12. Coach this tab (Youssef 2026-12-17: cold calls on a web dialer in Chrome). The same share, said to be for coaching.
const tabC = await mk("http://127.0.0.1:4821/dialer-c")
await send("Target.activateTarget", { targetId: tabC.targetId }); await sleep(500)
got.length = 0
await ev(recvS, "window.nf0=0;if(window.pc){window.pc.close();window.pc=null}")
const s12 = await popupAction(tabC.tabTargetId, "coach")
const coachHello = () => got.find((m) => m.type === "hello")
const slowLive = async () => until(async () => (await frames()) > 3, 8000)
check("12 Coach this tab in Chrome reaches the desktop as a coach share from Chrome", (await until(() => coachHello()?.purpose === "coach" && coachHello()?.from === "chrome", 4000)) && (await slowLive()), `popup ${s12}; hello ${JSON.stringify(coachHello() ? { purpose: coachHello()!.purpose, from: coachHello()!.from } : null)}`)
// The badge reads "…" while the share connects, then LIVE: wait for it (a slow runner takes a few seconds).
let badgeC = ""
await until(async () => (badgeC = String(await ev(swS, `chrome.tabs.query({}).then(async ts=>{const t=ts.find(x=>String(x.url).includes('/dialer-c'));return t?await chrome.action.getBadgeText({tabId:t.id}):'no tab'})`))) === "LIVE", 6000)
const s12b = await popupAction(tabC.tabTargetId, undefined, `document.getElementById('liveWhat').textContent+' / '+document.getElementById('stopText').textContent`)
check("12b Chrome shows it is coaching (LIVE badge, Coaching, Stop coaching)", badgeC === "LIVE" && /Coaching \/ Stop coaching/.test(s12b), `badge ${badgeC}; popup ${s12b}`)
// 12c. While coaching, Record this tab on a meeting tab is refused: one share at a time, never switched to a recording.
got.length = 0
const s12c = await popupAction(tabA.tabTargetId, "record")
await sleep(1200)
check("12c Record this tab while coaching is refused and coaching keeps going", !got.some((m) => m.type === "hello" || m.type === "bye") && /coaching another tab/i.test(s12c) && String(await recState()).includes('"rec":"live"'), `popup ${s12c}; ${JSON.stringify(got.map((m) => m.type))}`)
// 12d. Stop session in the desktop stops the coaching in Chrome.
bridge.send({ type: "stop" })
check("12d desktop Stop session stops coaching in Chrome", await until(async () => !String(await recState()).includes('"rec":"'), 4000), String(await recState()))
// 13. Start cold-call session on "A Chrome tab" in the desktop: the dialer tab (clicked once) is shared for coaching, no click.
await send("Target.activateTarget", { targetId: tabC.targetId }); await sleep(500)
got.length = 0
await ev(recvS, "window.nf0=0;if(window.pc){window.pc.close();window.pc=null}")
bridge.control({ type: "record", purpose: "coach" })
check("13 desktop Start on a Chrome tab coaches the dialer tab with no click", (await until(() => coachHello()?.purpose === "coach" && coachHello()?.from === "desktop", 4000)) && (await slowLive()) && !got.some((m) => m.type === "need_click"), `hello ${JSON.stringify(coachHello() ?? null)?.slice(0, 120)}`)
// 13b. Stop coaching in Chrome ends the desktop's session. (A popup opened in the first seconds of a share closes when
// Chrome shows its "sharing this tab" bar, so the rep's Stop comes a few seconds in, as in real use.)
await sleep(3000)
got.length = 0
const s13 = await popupAction(tabC.tabTargetId, "stop")
check("13b Stop coaching in Chrome tells the desktop (bye)", await until(() => got.some((m) => m.type === "bye" || m.type === "gone"), 4000), `popup ${s13}`)
await sleep(800)
// 13c. Desktop asks for a dialer tab on a never-clicked tab: the one click there starts coaching (not a recording).
const tabD = await mk("http://127.0.0.1:4821/dialer-d")
await send("Target.activateTarget", { targetId: tabD.targetId }); await sleep(500)
got.length = 0
bridge.control({ type: "record", purpose: "coach" })
await until(() => got.some((m) => m.type === "need_click"), 4000)
const pendTitle = await ev(swS, `chrome.action.getTitle({})`)
await popupAction(tabD.tabTargetId)
check("13c after the one click the dialer tab is coached", (await until(() => coachHello()?.purpose === "coach" && coachHello()?.from === "desktop", 4000)) && /coach/i.test(String(pendTitle)), `title while waiting: ${pendTitle}`)
bridge.send({ type: "stop" }); await sleep(800)
// 10. Desktop quits and comes back: the extension relinks by itself.
bridge.close()
check("10a desktop gone: extension sees it", await until(async () => !(await ev(swS, "!!(link&&link.readyState===1)")), 3000))
const t10 = Date.now()
bridge = await startTabBridge((m) => void onMsg(m), [47811, 47812, 47813], () => ({ version: "0.1.134", signedIn: true }))
check("10b desktop back: extension relinks within 35 s", await until(() => bridge.controlState().linked, 36_000), `${((Date.now() - t10) / 1000).toFixed(1)} s`)
// 11. Service worker stays alive while linked (pings): wait 45 s, the link is still the same.
await sleep(45_000)
check("11 link survives 45 s idle (worker kept alive)", bridge.controlState().linked && Boolean(await ev(swS, "!!(link&&link.readyState===1)")))

clearInterval(pumpIce)
console.log("\nRESULTS"); for (const [n, ok, d] of results) console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d ? "  | " + d.slice(0, 160) : ""}`)
bridge.close(); chrome.kill(); process.exit(results.every((r) => r[1]) ? 0 : 1)
