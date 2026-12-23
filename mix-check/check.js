// Runs the app's built meeting mixer (qmo-mix-worklet.js) in Electron's own Chrome, on this computer, from a file:// page
// under the app's exact security policy. Results go in the title: RESULT <json>.
const SR = 48000, N = SR * 8
let seed = 7
// Math.imul keeps the multiply exact. A plain float multiply loses the low bits, so the old generator repeated every 10,466
// samples (218 ms): the headphones "rep" was then the meeting 286 ms later (correlation 0.55), a speaker copy by
// construction, which a mixer that checks for real copies rightly cancels.
const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1
function choppy(rate, level) { // noise in bursts, `rate` bursts a second, silent between
  const x = new Float32Array(N); let lp = 0
  for (let i = 0; i < N; i++) { lp = 0.9 * lp + 0.1 * rnd(); x[i] = Math.sin((2 * Math.PI * rate * i) / SR) > -0.2 ? lp * level : 0 }
  return x
}
async function render(x, d) {
  const ctx = new OfflineAudioContext(1, N, SR)
  await ctx.audioWorklet.addModule("./qmo-mix-worklet.js")
  const node = new AudioWorkletNode(ctx, "qmo-mix", { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: "explicit" })
  const modes = []
  node.port.onmessage = (e) => modes.push(e.data)
  const buf = (a) => { const b = ctx.createBuffer(1, N, SR); b.getChannelData(0).set(a); return b }
  const A = ctx.createBufferSource(); A.buffer = buf(x); A.connect(node, 0, 0)
  const B = ctx.createBufferSource(); B.buffer = buf(d); B.connect(node, 0, 1)
  node.connect(ctx.destination); A.start(); B.start()
  const y = (await ctx.startRendering()).getChannelData(0)
  await new Promise((r) => setTimeout(r, 50))
  return { y, modes }
}
const db = (a, b) => Number((10 * Math.log10(a / b)).toFixed(1))
;(async () => {
  const out = { chrome: navigator.userAgent.match(/Chrome\/[\d.]+/)[0], platform: navigator.platform }
  // 1. Speakers: the mic hears the meeting 30 ms later through a small room, the meeting pausing three times a second.
  const x = choppy(3, 0.6), d = new Float32Array(N)
  for (let i = 2600; i < N; i++) d[i] = 0.5 * x[i - 1440] + 0.2 * x[i - 1900] + 0.1 * x[i - 2600]
  const s = await render(x, d)
  let e = 0, m = 0, raw = 0
  for (let i = 4 * SR; i < 7.9 * SR; i++) { const xm = x[i - 128]; e += (s.y[i] - xm) ** 2; m += xm * xm; raw += d[i - 5838] ** 2 }
  out.speakers = { modes: s.modes, echo_left_db: db(e, m), raw_echo_db: db(raw, m) }
  // 2. Headphones: the meeting never reaches the mic; the rep talks alone from 5 s.
  const x2 = choppy(3, 0.6), rep = choppy(4.3, 0.3)
  for (let i = 0; i < 5 * SR; i++) rep[i] = 0
  const h = await render(x2, rep)
  let pr = 0, pc = 0
  for (let i = 6.5 * SR; i < 7.9 * SR; i++) { const r = rep[i - 5838]; pr += r * r; pc += (h.y[i] - x2[i - 128]) * r }
  out.headphones = { modes: h.modes, rep_gain: Number((pc / pr).toFixed(3)) }
  out.pass = s.modes.some((v) => v.mixer === "aec3") && !s.modes.some((v) => v.mixer === "mdf") && out.speakers.echo_left_db < -20 && Math.abs(out.headphones.rep_gain - 1) < 0.1
  document.title = "RESULT " + JSON.stringify(out)
})().catch((err) => { document.title = "RESULT " + JSON.stringify({ pass: false, error: String(err) }) })
