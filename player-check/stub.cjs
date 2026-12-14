// Stand-in for app.heyqmo.com on 127.0.0.1 (player-check): fake sign-in, one synthetic meeting and one synthetic cold
// call for the Recordings tabs, and the meeting's detail with a test video. No real Qmo data, no calls.
const http = require("http"), fs = require("fs")
const PORT = Number(process.env.PORT || 4799)
const user = { id: "demo-user", email: "demo@qmo.test", name: "Demo Rep", companyId: "demo-co", companyName: "Demo workspace" }
const at = new Date(Date.now() - 3600e3).toISOString()
const meeting = { id: "demo-meeting", kind: "meeting", title: "Demo meeting (player check)", startedAt: at, durationSec: 30, lead: null, mediaStatus: "ready", notesStatus: "ready" }
const call = { id: "demo-call", kind: "call", title: "Demo cold call (player check)", startedAt: at, durationSec: 30, lead: null, mediaStatus: null, notesStatus: null, recordingState: "none", transcriptState: "none" }
const asked = []
http.createServer((req, res) => {
  const u = new URL(req.url, "http://x")
  const json = (o, s = 200) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(o)) }
  req.resume()
  req.on("end", () => {
    if (u.pathname === "/oauth/desktop") {
      const to = new URL(u.searchParams.get("redirect_uri"))
      to.searchParams.set("code", "demo-code"); to.searchParams.set("state", u.searchParams.get("state"))
      res.writeHead(302, { location: to.toString() }); return res.end()
    }
    if (u.pathname === "/api/desktop/token") return json({ access_token: "demo-access", expires_in: 3600, refresh_token: "demo-refresh", user })
    if (u.pathname === "/api/me" || u.pathname === "/api/desktop/me") return json({ user })
    if (u.pathname === "/demo/asked") return json(asked)
    if (u.pathname === "/api/desktop/recordings") {
      const kind = u.searchParams.get("kind")
      asked.push(u.search)
      const data = kind === "meeting" ? [meeting] : kind === "call" ? [call] : [meeting, call]
      return json({ data, team: false, more: null })
    }
    if (u.pathname === "/api/desktop/recordings/demo-meeting") return json({ data: { ...meeting, videoUrl: "https://player-check.test/clip.mp4", notes: null, meetingNotes: null, transcript: [{ speaker: "rep", text: "Test video for the player check.", startMs: 0 }] } })
    if (u.pathname.startsWith("/api/")) return json({ data: [] }, 200)
    res.writeHead(404); res.end("not found")
  })
}).listen(PORT, "127.0.0.1", () => console.log("stub on", PORT))
