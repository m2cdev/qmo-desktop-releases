// Capture check renderer: the app's own quality code (capture-quality.ts) and tab receiver (tab-receiver.ts).
// Since 0.1.133 (Youssef 2026-12-17) there is no quality choice: the native size up to H.264's limit, 60 fps when it fits.
import { AUDIO_TYPES, h264Level, maxFps, nativeSize, RECORD_SPEC, sizeForRecording, videoBitrate, videoTypes } from "../../app/src/renderer/src/lib/capture-quality"
import { tabReceiver } from "../../app/src/renderer/src/lib/tab-receiver"
import { defaultCapture, orderSources } from "../../app/src/renderer/src/lib/source-pick"

const w = window as any
const log = (s: string) => w.qmo.log(s)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const result: Record<string, unknown> = { platform: navigator.userAgent }

type Pic = { width: number; height: number; fps: number }
/** As session.ts startRecording: the type for the picture's H.264 level, its bitrate, and 30 fps when only 5.1 is there. */
async function record(name: string, stream: MediaStream, pic: Pic, secs: number, only?: string): Promise<Record<string, unknown>> {
  const video = stream.getVideoTracks()[0]
  const types = only ? [only] : video ? videoTypes(h264Level(pic.width, pic.height, pic.fps)) : AUDIO_TYPES
  const mime = types.find((t) => MediaRecorder.isTypeSupported(t))!
  if (video && /avc1\.(64|4d)0033/.test(mime) && h264Level(pic.width, pic.height, pic.fps) === "34") {
    pic = { ...pic, fps: 30 }
    await video.applyConstraints({ ...video.getConstraints(), frameRate: { max: 30 } }).catch(() => undefined)
  }
  const videoBps = videoBitrate(pic.width, pic.height, pic.fps)
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: videoBps, audioBitsPerSecond: RECORD_SPEC.audioBps, videoKeyFrameIntervalDuration: 4000 } as MediaRecorderOptions)
  const chunks: Blob[] = []
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
  rec.start(1000)
  await sleep(secs * 1000)
  const settings = video?.getSettings()
  rec.stop(); await new Promise((r) => (rec.onstop = r))
  const blob = new Blob(chunks, { type: mime })
  const file = `${name}.${mime.includes("webm") ? "webm" : "mp4"}`
  const faststart = await w.qmo.save(file, await blob.arrayBuffer())
  const out = { file, mime, pic, requestedVideoBps: videoBps, bytes: blob.size, kbpsTotal: Math.round((blob.size * 8) / secs / 1000), trackSettings: settings, faststart }
  log(name + " " + JSON.stringify(out))
  return out
}
const ownCapture = () => navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: RECORD_SPEC.fps, max: RECORD_SPEC.fps } }, audio: true })

/** A slide like a shared Google Slides deck, drawn at size, with a ticker so frames keep coming. */
function slideCanvas(width: number, height: number, fps: number): { stream: MediaStream; stop: () => void } {
  const c = document.createElement("canvas"); c.width = width; c.height = height
  const g = c.getContext("2d")!
  const s = height / 1080
  let n = 0
  const draw = () => {
    g.fillStyle = "#fff"; g.fillRect(0, 0, width, height); g.fillStyle = "#111"
    g.font = `bold ${Math.round(64 * s)}px Arial`; g.fillText("Q4 Pipeline Review: Map2Close", 100 * s, 160 * s)
    g.font = `${Math.round(30 * s)}px Arial`
    ;["Booked demos up 38% quarter over quarter (412 vs 298)", "Connect rate 7.4% on local presence numbers, 3.1% on shared", "Average deal size $18,450 with 27 day median cycle"].forEach((t, i) => g.fillText("• " + t, 130 * s, (260 + i * 60) * s))
    g.font = `${Math.round(16 * s)}px Arial`; g.fillStyle = "#333"
    g.fillText("Footnote: figures from Qmo Analytics, workspace Map2Close, December 2026. Small print at 16 px to check legibility.", 100 * s, 500 * s)
    g.font = `${Math.round(24 * s)}px Arial`; g.fillText(String(++n), width - 120 * s, height - 40 * s)
  }
  draw()
  const t = setInterval(draw, 1000 / fps)
  const stream = c.captureStream(fps)
  return { stream, stop: () => { clearInterval(t); stream.getTracks().forEach((x) => x.stop()) } }
}

async function main() {
  result.mimes = Object.fromEntries((["34", "33"] as const).map((l) => [l, videoTypes(l).map((t) => [t, MediaRecorder.isTypeSupported(t)])]))
  result.audioMimes = AUDIO_TYPES.map((t) => [t, MediaRecorder.isTypeSupported(t)])
  log("mimes " + JSON.stringify(result.mimes))

  // 1. The encoder at a 3024x1964 Retina screen's own size and the frame rate the app picks for it (60).
  {
    const n = nativeSize(3024, 1964)
    const pic = { ...n, fps: maxFps(n.width, n.height) }
    const cv = slideCanvas(pic.width, pic.height, pic.fps)
    try { result["slide-native"] = { fit: n, ...(await record("slide-native", cv.stream, pic, 20)) } } catch (e) { result["slide-native"] = { error: String(e) } }
    cv.stop()
  }

  // 1b. The meeting window, picked by the app's own default (source-pick.ts), its picture with the computer's sound mixed
  //     the way the app records (an AudioContext mix, session.ts startRecording). Flash + tone every 2 s for sync.
  try {
    await w.qmo.openMeeting()
    const list = orderSources(await w.qmo.sources())
    const d = defaultCapture(list, false)
    const picked = list.find((x) => x.id === d.sourceId)
    log("meeting default " + JSON.stringify(d) + " " + (picked?.name ?? ""))
    await w.qmo.choose(d.sourceId)
    const display = await ownCapture()
    const v = display.getVideoTracks()[0]
    const mpic = await sizeForRecording(v)
    // Baseline: the same window's own picture and sound, nothing mixed (what this machine's capture alone gives).
    result.meetingRaw = await record("meeting-raw", new MediaStream(display.getTracks()), mpic, 10)
    // The app's recording mixer (session.ts startRecording + public/qmo-mix-worklet.js); this runner has no mic.
    const mix = new AudioContext(); const out = mix.createMediaStreamDestination()
    await mix.audioWorklet.addModule("qmo-mix-worklet.js")
    const node = new AudioWorkletNode(mix, "qmo-mix", { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: "explicit" })
    if (display.getAudioTracks().length) mix.createMediaStreamSource(new MediaStream(display.getAudioTracks())).connect(node, 0, 0)
    node.connect(out)
    const stream = new MediaStream([...display.getVideoTracks(), ...out.stream.getAudioTracks()])
    await w.qmo.meetingDance()
    // At 15 s (after the cover closed at 12 s and the move at 13 s): frames per second on the running capture and on a
    // fresh capture of the same window, to tell a stalled capture from a meeting window that stopped drawing.
    const countFrames = async (t: MediaStreamTrack, ms: number) => {
      const r = new (window as any).MediaStreamTrackProcessor({ track: t }).readable.getReader(); let n = 0; const end = performance.now() + ms
      while (performance.now() < end) { const x: any = await Promise.race([r.read(), sleep(end - performance.now()).then(() => null)]); if (!x || x.done) break; x.value.close(); n++ }
      r.cancel().catch(() => undefined); t.stop(); return n
    }
    const probe = sleep(15000).then(async () => {
      const running = await countFrames(v.clone(), 2000)
      const fresh = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false }).then(async (s) => { const t = s.getVideoTracks()[0]; await sleep(1000); return countFrames(t, 3000) }, (e) => String(e))
      const after = await countFrames(v.clone(), 2000)
      return { runningFramesIn2s: running, freshFramesIn3sAfterWarmup: fresh, runningFramesIn2sAfterFresh: after }
    }).catch((e) => ({ error: String(e) }))
    result.meeting = { defaultMode: d.mode, pickedName: picked?.name ?? null, videoTracks: display.getVideoTracks().length, loopbackAudioTracks: display.getAudioTracks().length, pic: mpic, ...(await record("meeting-window", stream, mpic, 30)) }
    result.meetingDance = { ...(await w.qmo.danceResult()), stallProbe: await probe }
    // Move only, same capture: the window moved at 3 s with nothing ever on top of it.
    await w.qmo.meetingMoveOnly()
    result.meetingMove = await record("meeting-move", new MediaStream(display.getVideoTracks()), mpic, 10)
    // Sync probe (2026-12-17): the mixed recording's tone minus flash varied run to run on the Apple silicon runner
    // (-8 to 160 ms) while the raw capture stayed at 112 to 119 ms. Short mixed recordings of the same window: a mixer
    // made just before the recorder starts (as session.ts does, resume not awaited) vs one warmed up first, MP4 vs WebM.
    const sprobe: Record<string, unknown>[] = []
    const mixed = async (name: string, warmMs: number, only?: string) => {
      const c = new AudioContext(); const o = c.createMediaStreamDestination()
      if (c.state !== "running") void c.resume().catch(() => undefined)
      await c.audioWorklet.addModule("qmo-mix-worklet.js")
      const n = new AudioWorkletNode(c, "qmo-mix", { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: "explicit" })
      c.createMediaStreamSource(new MediaStream(display.getAudioTracks().map((t) => t.clone()))).connect(n, 0, 0)
      n.connect(o)
      if (warmMs) await sleep(warmMs)
      const at = { state: c.state, currentTime: c.currentTime, baseLatency: c.baseLatency, outputLatency: (c as any).outputLatency }
      const r = await record(name, new MediaStream([display.getVideoTracks()[0].clone(), ...o.stream.getAudioTracks()]), mpic, 10, only)
      await c.close()
      sprobe.push({ name, warmMs, at, ...r })
    }
    if (display.getAudioTracks().length) {
      try {
        const mp4 = videoTypes(h264Level(mpic.width, mpic.height, mpic.fps)).find((t) => MediaRecorder.isTypeSupported(t))
        await mixed("probe-cold-mp4-1", 0, mp4)
        await mixed("probe-warm-mp4-1", 1500, mp4)
        await mixed("probe-cold-webm-1", 0, "video/webm;codecs=vp9,opus")
        await mixed("probe-warm-webm-1", 1500, "video/webm;codecs=vp9,opus")
        await mixed("probe-cold-mp4-2", 0, mp4)
        await mixed("probe-warm-mp4-2", 1500, mp4)
        result.raw2 = await record("probe-raw-2", new MediaStream([display.getVideoTracks()[0].clone(), ...display.getAudioTracks().map((t) => t.clone())]), mpic, 10)
      } catch (e) { sprobe.push({ error: String(e) }) }
    }
    result.syncProbe = sprobe
    display.getTracks().forEach((t) => t.stop()); await mix.close()
    // A picked window that closed is refused, never swapped for the whole screen.
    const gone = list.find((x) => x.id === d.sourceId)!.id
    await w.qmo.closeMeeting(); await sleep(1000)
    await w.qmo.choose(gone)
    result.meetingClosed = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return "captured (wrong)" }, (e) => "refused: " + String(e))
    await w.qmo.choose(null)
  } catch (e) { result.meeting = { error: String(e) }; log("meeting error " + e) }

  // 1c. The recording mixer in this machine's Chromium (offline render of the app's worklet): a meeting on speakers
  //     that the mic hears again 140 ms later (the double audio), the rep talking alone and over it, two loud sides.
  try { result.mixer = await mixerCheck() } catch (e) { result.mixer = { error: String(e) }; log("mixer error " + e) }

  // 2. The real screen at its own size, sized by the app's own sizeForRecording.
  try {
    const display = await ownCapture()
    const v = display.getVideoTracks()[0]
    const native = v.getSettings()
    const pic = await sizeForRecording(v)
    result.screen = { native: { width: native.width, height: native.height }, expected: nativeSize(native.width ?? 0, native.height ?? 0), audioTracks: display.getAudioTracks().length, ...(await record("screen-native", display, pic, 10)) }
    display.getTracks().forEach((t) => t.stop())
  } catch (e) { result.screen = { error: String(e) }; log("screen error " + e) }

  // 3. One Chrome tab through the app's Qmo extension.
  try {
    tabReceiver.start()
    const live = new Promise<MediaStreamTrack>((resolve, reject) => {
      const off = tabReceiver.subscribe((s) => { log("tab " + s.status + (s.error ? " " + s.error : "")); if (s.status === "live" && s.track) { off(); resolve(s.track) } })
      setTimeout(() => reject(new Error("no tab picture within 60 s")), 60_000)
    })
    result.extensionId = await w.qmo.startTab()
    const track = await live
    await sleep(2000)
    const st = tabReceiver.get()
    // As session.ts: a tab's size is what arrives (the extension sizes and paces it in offscreen.js).
    const ts = track.getSettings()
    const tw = ts.width ?? 0, th = ts.height ?? 0
    result.tab = { title: st.title, url: st.url, ...(await record("tab-native", new MediaStream([track]), { width: tw, height: th, fps: maxFps(tw, th) }, 15)) }
    tabReceiver.stop()
  } catch (e) { result.tab = { error: String(e) }; log("tab error " + e) }

  w.qmo.done(result)
}
async function mixerCheck(): Promise<Record<string, unknown>> {
  const SR = 48000, LEN = 14 * SR
  let seed = 7
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1
  const T = Math.exp((-2 * Math.PI * 1500) / SR), TG = Math.sqrt((1 + T) / (1 - T))
  const talk = (spans: number[][], level: number, hz: number, ph: number) => {
    const x = new Float32Array(LEN)
    for (const [a, b] of spans) { let lp = 0; for (let i = a * SR; i < b * SR; i++) { lp = T * lp + (1 - T) * rnd(); x[i] = lp * TG * level * (0.55 + 0.45 * Math.sin((2 * Math.PI * hz * i) / SR + ph)) } }
    return x
  }
  const meeting = talk([[1, 5], [9, 12]], 0.12, 4, 0), rep = talk([[6, 8], [10, 11.5]], 0.1, 5.3, 1.7)
  const bleed = new Float32Array(LEN)
  for (const [ms, g] of [[40, 0.45], [47, 0.2], [63, -0.1]]) { const dl = Math.round((ms / 1000) * SR); for (let i = dl; i < LEN; i++) bleed[i] += meeting[i - dl] * g }
  const render = async (a: Float32Array, b: Float32Array) => {
    const ctx = new OfflineAudioContext(1, LEN + SR, SR)
    await ctx.audioWorklet.addModule("qmo-mix-worklet.js")
    const node = new AudioWorkletNode(ctx, "qmo-mix", { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: "explicit" })
    for (const [x, input] of [[a, 0], [b, 1]] as const) { const buf = ctx.createBuffer(1, LEN, SR); buf.copyToChannel(x, 0); const s = ctx.createBufferSource(); s.buffer = buf; s.connect(node, 0, input); s.start() }
    node.connect(ctx.destination)
    return (await ctx.startRendering()).getChannelData(0)
  }
  // The mixer's own delays: the meeting one 256-sample block, the mic 100 ms more.
  const LM = 256, LD = 256 + 4800
  const gainOf = (y: Float32Array, part: Float32Array, lag: number, a: number, b: number) => { let yp = 0, pp = 0; for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) { const p = part[i - lag] || 0; yp += y[i] * p; pp += p * p } return yp / pp }
  const mic = new Float32Array(LEN); for (let i = 0; i < LEN; i++) mic[i] = rep[i] + bleed[i]
  const y = await render(meeting, mic)
  const loudA = talk([[1, 12]], 0.9, 4, 0), loudB = talk([[1, 12]], 0.9, 5.3, 1.7)
  const z = await render(loudA, loudB)
  let peak = 0; for (const v of z) peak = Math.max(peak, Math.abs(v))
  const r = (v: number) => Math.round(v * 1000) / 1000
  const out = {
    echoCopyGainMeetingAlone: r(gainOf(y, bleed, LD, 3.1, 5)), echoCopyGainBothTalk: r(gainOf(y, bleed, LD, 10.2, 11.5)),
    meetingGain: r(gainOf(y, meeting, LM, 3, 5)), repGainAlone: r(gainOf(y, rep, LD, 6.2, 8)), repGainBothTalk: r(gainOf(y, rep, LD, 10.2, 11.5)),
    loudPeak: r(peak), plainSumPeak: r(Math.max(...Array.from({ length: 2000 }, (_, k) => Math.abs(loudA[SR + k * 200] + loudB[SR + k * 200])))),
  }
  log("mixer " + JSON.stringify(out))
  return out
}
void main()
