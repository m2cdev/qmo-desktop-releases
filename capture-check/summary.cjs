// Capture check summary: what each recording really is (ffprobe), its box order (index first = faststart), one
// frame of each as a PNG to read the slide text, and pass/fail lines.
const fs = require("node:fs")
const path = require("node:path")
const { execFileSync } = require("node:child_process")
const [out, os] = process.argv.slice(2)
const ffprobe = process.env.FFPROBE || "ffprobe"
const ffmpeg = process.env.FFMPEG || "ffmpeg"
const result = JSON.parse(fs.readFileSync(path.join(out, "result.json"), "utf8"))

function boxes(file) {
  const fd = fs.openSync(file, "r"); const size = fs.fstatSync(fd).size; const names = []
  for (let o = 0; o + 8 <= size && names.length < 6;) {
    const h = Buffer.alloc(16); fs.readSync(fd, h, 0, 16, o)
    let n = h.readUInt32BE(0); const t = h.toString("latin1", 4, 8)
    if (n === 1) n = Number(h.readBigUInt64BE(8)); if (n === 0) n = size - o
    names.push(t); if (n < 8) break; o += n
  }
  fs.closeSync(fd); return names
}

const checks = []
const ok = (name, pass, detail) => { checks.push({ name, pass, detail }); console.log(`${pass ? "PASS" : "FAIL"} ${name}: ${detail}`) }
for (const key of ["slide-native", "meeting", "screen", "tab"]) {
  const r = result[key]
  if (!r || r.error) { ok(key, false, r ? r.error : "missing"); continue }
  const f = path.join(out, r.file)
  const p = JSON.parse(execFileSync(ffprobe, ["-v", "error", "-show_entries", "stream=codec_type,codec_name,profile,width,height,avg_frame_rate,bit_rate,sample_rate,channels:format=duration,bit_rate", "-of", "json", f]).toString())
  const v = p.streams.find((s) => s.codec_type === "video")
  const a = p.streams.find((s) => s.codec_type === "audio")
  const order = boxes(f)
  r.probe = { video: v, audio: a, format: p.format, boxes: order }
  try { execFileSync(ffmpeg, ["-v", "error", "-y", "-ss", "5", "-i", f, "-frames:v", "1", path.join(out, `${key}.png`)]) } catch (e) { r.frameError = String(e) }
  const vk = v?.bit_rate ? Math.round(v.bit_rate / 1000) : Math.round(p.format.bit_rate / 1000)
  ok(`${key} format`, Boolean(v), `${v?.codec_name} ${v?.profile || ""} ${v?.width}x${v?.height} ${v?.avg_frame_rate} fps, ${vk} kbps${a ? `, audio ${a.codec_name} ${a.channels}ch` : ""}, mime ${r.mime}`)
  if (r.file.endsWith(".mp4")) ok(`${key} faststart`, order[0] === "ftyp" && order[1] === "moov" && !order.includes("moof"), order.join(" "))
}
const fpsOf = (v) => { const [a, b] = String(v?.avg_frame_rate || "0/1").split("/").map(Number); return b ? a / b : 0 }
// Native size and frame rate (Youssef 2026-12-17: a 3024x1964 screen recorded at 2462x1598 in 0.1.132).
if (result["slide-native"]?.probe?.video) {
  const v = result["slide-native"].probe.video
  ok("slide native size", v.width === 3024 && v.height === 1964, `${v.width}x${v.height} (3024x1964 kept as is)`)
  ok("slide 60 fps asked, H.264 level", result["slide-native"].pic.fps === 60 || /0033/.test(result["slide-native"].mime), `fps ${result["slide-native"].pic.fps}, recorded ${fpsOf(v).toFixed(1)}, mime ${result["slide-native"].mime}, ${Math.round(result["slide-native"].requestedVideoBps / 1e5) / 10} Mbps asked`)
}
if (result.screen?.probe?.video) {
  const v = result.screen.probe.video, e = result.screen.expected
  ok("screen native size", v.width === e.width && v.height === e.height, `${v.width}x${v.height}, screen ${result.screen.native.width}x${result.screen.native.height}, expected ${e.width}x${e.height}; fps asked ${result.screen.pic.fps}, track ${result.screen.trackSettings?.frameRate}, recorded ${fpsOf(v).toFixed(1)}`)
}
if (result.tab?.probe?.video) {
  const v = result.tab.probe.video, s = result.tab.trackSettings || {}
  ok("tab native size", v.width === s.width && v.height === s.height, `${v.width}x${v.height}, tab track ${s.width}x${s.height}; fps asked ${result.tab.pic.fps}, recorded ${fpsOf(v).toFixed(1)}`)
}
// Flash (picture) and tone (sound) times in a recording of the fake meeting, and tone minus flash per beat.
// Only the meeting's own 1 kHz tone counts (band pass): with no sound card (GitHub's Windows runners) Chromium records
// its built in fake input instead, a 400 Hz 20 ms beep every 0.5 s, which once read as a 125 to 165 ms "offset".
function syncOf(f) {
  let flashes = [], tones = [], err
  try {
    const vs = execFileSync(ffmpeg, ["-v", "error", "-i", f, "-vf", "signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-", "-an", "-f", "null", "-"], { maxBuffer: 64 << 20 }).toString()
    // A flash is a jump of 60+ in brightness over the picture just before it, to 150+. Not a fixed "180": a window moved
    // partly off the screen (Windows runner 1024x768, window 1010 wide moved to x=260) records its off-screen part
    // black, so its full white flash averaged 175 and read as "no flash" though it was there, on time (2026-12-17).
    let base = null, inFlash = false, ts = 0
    for (const line of vs.split("\n")) {
      const t = line.match(/pts_time:([\d.]+)/); if (t) ts = Number(t[1])
      const y = line.match(/YAVG=([\d.]+)/); if (!y) continue
      const v = Number(y[1])
      if (base === null) { base = v; continue }
      if (!inFlash && v - base > 60 && v > 150) { flashes.push(ts); inFlash = true } else if (inFlash) { if (v < base + 30) { inFlash = false; base = v } } else base = v
    }
    const r = require("node:child_process").spawnSync(ffmpeg, ["-v", "info", "-i", f, "-vn", "-af", "bandpass=f=1000:width_type=h:width=200,silencedetect=n=-35dB:d=0.3", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 64 << 20 })
    tones = [...String(r.stderr).matchAll(/silence_end: ([\d.]+)/g)].map((x) => Number(x[1]))
  } catch (e) { err = String(e) }
  const offs = flashes.map((fl) => { const near = tones.reduce((b, t) => (Math.abs(t - fl) < Math.abs(b - fl) ? t : b), Infinity); return Math.abs(near - fl) < 0.8 ? Math.round((near - fl) * 1000) : null }).filter((x) => x !== null)
  const med = offs.length ? [...offs].sort((a, b) => a - b)[Math.floor(offs.length / 2)] : null
  return { flashes, tones, sync: { flashes: flashes.length, tones: tones.length, offsetsMs: offs, medianMs: med, error: err } }
}
// Meeting window (Youssef 2026-12-16): the default picks the meeting window, the file has picture AND sound for the
// whole length, and the flashes line up with the tones (audio/video sync).
if (result.meeting && !result.meeting.error) {
  const m = result.meeting, f = path.join(out, m.file), p = m.probe || {}
  ok("meeting default picks the meeting window", m.defaultMode === "window" && /^Meet - abc-defg-hij/.test(m.pickedName || ""), `${m.defaultMode} "${m.pickedName}"`)
  ok("meeting has video and audio streams", Boolean(p.video && p.audio), `video ${p.video?.codec_name} ${p.video?.width}x${p.video?.height}, audio ${p.audio?.codec_name || "none"}, loopback tracks ${m.loopbackAudioTracks}`)
  const dur = Number(p.format?.duration || 0)
  ok("meeting duration", dur >= 27 && dur <= 33, `${dur.toFixed(2)} s of 30`)
  const { flashes, tones, sync } = syncOf(f)
  m.sync = sync
  const offs = sync.offsetsMs, med = sync.medianMs
  const raw = result.meetingRaw && result.meetingRaw.file ? syncOf(path.join(out, result.meetingRaw.file)).sync : null
  if (result.meetingRaw) result.meetingRaw.sync = raw
  ok("meeting picture flashes seen", flashes.length >= 10, `${flashes.length} flashes`)
  // What Qmo's mixer adds on top of this machine's own capture (the raw window recording, nothing mixed), and how
  // the offset moves over the 30 s (a steady slide = sound and picture drifting apart).
  const slide = offs.length >= 4 ? Math.round((offs.slice(-3).reduce((a, b) => a + b, 0) - offs.slice(0, 3).reduce((a, b) => a + b, 0)) / 3) : null
  if (tones.length) ok("meeting audio/video sync", offs.length >= 8 && Math.abs(med) <= 150 && Math.abs(slide) <= 120, `median tone minus flash ${med} ms over ${offs.length} pairs (tones ${tones.length}); first to last slide ${slide} ms; for reference this machine's raw capture (first 10 s, nothing mixed) ${raw ? raw.medianMs : "n/a"} ms`)
  else ok("meeting audio/video sync", false, `no tone heard in the recording: this runner has no sound output to loop back (loopback tracks ${m.loopbackAudioTracks})`)
  const dz = result.meetingDance || {}
  let magenta = 0
  try {
    const vs = execFileSync(ffmpeg, ["-v", "error", "-i", f, "-vf", "signalstats,metadata=print:key=lavfi.signalstats.VAVG:file=-", "-an", "-f", "null", "-"], { maxBuffer: 64 << 20 }).toString()
    for (const line of vs.split("\n")) { const v = line.match(/VAVG=([\d.]+)/); if (v && Number(v[1]) > 170) magenta++ }
  } catch (e) { m.coverError = String(e) }
  ok("an unrelated app on top of the meeting never shows in the recording", magenta === 0 && !m.coverError, `${magenta} frames of the magenta cover window${m.coverError ? " " + m.coverError : ""}`)
  ok("meeting window moved mid-recording, still recorded", Array.isArray(dz.moved) && flashes.some((t) => t > 14 && t < 17), `moved to ${dz.moved}, flashes after the move at ${flashes.filter((t) => t > 13 && t < 17).map((t) => t.toFixed(1)).join(",")}`)
  ok("minimized meeting window: reported honestly", dz.minimizedReally !== undefined, `listed before ${dz.listedBefore}, minimized ${dz.minimizedReally}, listed while minimized ${dz.listedWhileMinimized} (the app's notice shows when false), listed after restore ${dz.listedAfterRestore}; flashes during 17-21 s: ${flashes.filter((t) => t > 17.5 && t < 21).length}`)
  if (result.meetingMove && result.meetingMove.file) {
    const mv = syncOf(path.join(out, result.meetingMove.file))
    ok("meeting window moved with nothing on top: picture keeps going", mv.flashes.filter((t) => t > 3.5).length >= 2, `flashes at ${mv.flashes.map((t) => t.toFixed(1)).join(",")} (moved at 3 s)`)
  }
  ok("closed meeting window refused (never the whole screen)", /^refused/.test(result.meetingClosed || ""), String(result.meetingClosed))
} else ok("meeting", false, result.meeting ? result.meeting.error : "missing")
const mx = result.mixer || {}
if (!mx.error && mx.loudPeak !== undefined) {
  ok("mixer: the meeting's copy through the mic is taken out (double audio)", Math.abs(mx.echoCopyGainMeetingAlone) < 0.1 && Math.abs(mx.echoCopyGainBothTalk) < 0.15, `copy gain ${mx.echoCopyGainMeetingAlone} meeting alone, ${mx.echoCopyGainBothTalk} while both talk (1 = full double)`)
  ok("mixer: meeting and rep each kept once", Math.abs(mx.meetingGain - 1) < 0.05 && mx.repGainAlone > 0.95 && mx.repGainBothTalk > 0.9, `meeting ${mx.meetingGain}, rep alone ${mx.repGainAlone}, rep over the meeting ${mx.repGainBothTalk}`)
  ok("mixer: two loud sides never clip", mx.loudPeak <= 1, `peak ${mx.loudPeak} (plain sum ${mx.plainSumPeak})`)
} else ok("mixer", false, mx.error || "missing")
ok("H.264 High profile supported (level 5.2 or 5.1)", Boolean(result.mimes?.["34"]?.[0]?.[1] || result.mimes?.["34"]?.[1]?.[1]), JSON.stringify(result.mimes?.["34"]?.slice(0, 3)))
result.checks = checks
for (const p of [...(result.syncProbe || []), ...(result.raw2 ? [{ name: "probe-raw-2", ...result.raw2 }] : [])]) {
  if (!p.file) continue
  try { p.sync = syncOf(path.join(out, p.file)).sync; console.log(`probe ${p.name}: median ${p.sync.medianMs} ms ${JSON.stringify(p.sync.offsetsMs)} at ${JSON.stringify(p.at || {})}`) } catch (e) { console.log(`probe ${p.name}: ${e}`) }
}
fs.writeFileSync(path.join(out, `summary-${os}.json`), JSON.stringify(result, null, 2))
