// Capture check renderer: the app's own quality code (capture-quality.ts) and tab receiver (tab-receiver.ts).
import { AUDIO_TYPES, fitSize, QUALITY, sizeForQuality, videoTypes, type RecordQuality } from "../../app/src/renderer/src/lib/capture-quality"
import { tabReceiver } from "../../app/src/renderer/src/lib/tab-receiver"

const w = window as any
const log = (s: string) => w.qmo.log(s)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const result: Record<string, unknown> = { platform: navigator.userAgent }

async function record(name: string, stream: MediaStream, q: RecordQuality, secs: number): Promise<Record<string, unknown>> {
  const types = stream.getVideoTracks().length ? videoTypes(q) : AUDIO_TYPES
  const mime = types.find((t) => MediaRecorder.isTypeSupported(t))!
  const spec = QUALITY[q]
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: spec.videoBps, audioBitsPerSecond: spec.audioBps, videoKeyFrameIntervalDuration: 4000 } as MediaRecorderOptions)
  const chunks: Blob[] = []
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
  rec.start(1000)
  await sleep(secs * 1000)
  const settings = stream.getVideoTracks()[0]?.getSettings()
  rec.stop(); await new Promise((r) => (rec.onstop = r))
  const blob = new Blob(chunks, { type: mime })
  const file = `${name}.${mime.includes("webm") ? "webm" : "mp4"}`
  const faststart = await w.qmo.save(file, await blob.arrayBuffer())
  const out = { file, mime, requestedVideoBps: spec.videoBps, bytes: blob.size, kbpsTotal: Math.round((blob.size * 8) / secs / 1000), trackSettings: settings, faststart }
  log(name + " " + JSON.stringify(out))
  return out
}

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
  result.mimes = Object.fromEntries((["standard", "high"] as const).map((q) => [q, videoTypes(q).map((t) => [t, MediaRecorder.isTypeSupported(t)])]))
  result.audioMimes = AUDIO_TYPES.map((t) => [t, MediaRecorder.isTypeSupported(t)])
  log("mimes " + JSON.stringify(result.mimes))

  // 1. The encoder at the size a 3024x1964 Retina screen is scaled to.
  for (const q of ["standard", "high"] as const) {
    const fit = fitSize(3024, 1964, QUALITY[q].maxWidth, QUALITY[q].maxHeight)
    const cv = slideCanvas(fit.width, fit.height, QUALITY[q].fps)
    try { result[`slide-${q}`] = { fit, ...(await record(`slide-${q}`, cv.stream, q, 20)) } } catch (e) { result[`slide-${q}`] = { error: String(e) } }
    cv.stop()
  }

  // 2. The real screen, scaled by the app's own sizeForQuality.
  try {
    const display = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: QUALITY.standard.fps }, audio: true })
    const v = display.getVideoTracks()[0]
    const native = v.getSettings()
    await sizeForQuality(v, "standard")
    result.screen = { native: { width: native.width, height: native.height }, audioTracks: display.getAudioTracks().length, ...(await record("screen-standard", display, "standard", 10)) }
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
    result.tab = { title: st.title, url: st.url, ...(await record("tab-standard", new MediaStream([track]), "standard", 15)) }
    tabReceiver.stop()
  } catch (e) { result.tab = { error: String(e) }; log("tab error " + e) }

  w.qmo.done(result)
}
void main()
