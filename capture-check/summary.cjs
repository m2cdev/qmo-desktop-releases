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
for (const key of ["slide-standard", "slide-high", "screen", "tab"]) {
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
if (result["slide-standard"]?.probe?.video) {
  const v = result["slide-standard"].probe.video
  ok("standard size", v.width === 1662 && v.height === 1080, `${v.width}x${v.height} (3024x1964 fitted to 1920x1080)`)
}
if (result["slide-high"]?.probe?.video) {
  const v = result["slide-high"].probe.video
  ok("high size", v.width === 2462 && v.height === 1600, `${v.width}x${v.height} (3024x1964 fitted to 2560x1600)`)
}
ok("H.264 High profile supported", Boolean(result.mimes?.standard?.[0]?.[1]), JSON.stringify(result.mimes?.standard?.slice(0, 3)))
result.checks = checks
fs.writeFileSync(path.join(out, `summary-${os}.json`), JSON.stringify(result, null, 2))
