// Stand-in for app.heyqmo.com on 127.0.0.1 (bubble-check): fake sign-in + a demo coach page. No real Qmo data, no calls.
const http = require("http")
const PORT = Number(process.env.PORT || 4799)
const cards = []
const clients = new Set()
const user = { id: "demo-user", email: "demo@qmo.test", name: "Demo Rep", companyId: "demo-co", companyName: "Demo workspace" }
const coachPage = `<!doctype html><html><head><meta charset=utf-8><style>
body{margin:0;font-family:Inter,Arial,sans-serif;background:#0f1115;color:#eee}
h1{font-size:13px;letter-spacing:.08em;color:#9aa;margin:14px 16px 4px;text-transform:uppercase}
#tick{font-size:11px;color:#7c8;margin:0 16px 8px}
.card{margin:8px 12px;padding:12px 14px;border-radius:12px;background:#1b1f27;border-left:4px solid #FFC801}
.card b{display:block;font-size:14px;margin-bottom:4px}.card span{font-size:12px;color:#bbb}
.card.new{animation:pop .4s ease}@keyframes pop{from{transform:scale(.9);opacity:0}}
.demo{position:fixed;bottom:6px;left:0;right:0;text-align:center;font-size:10px;color:#667}
</style></head><body><h1>Live coach (demo)</h1><div id=tick></div><div id=cards></div>
<div class=demo>Stand-in coach page for a test run. Synthetic cards, no real call.</div>
<script>
window.__ticks=[];setInterval(()=>{window.__ticks.push(Date.now());document.getElementById('tick').textContent='Listening · '+new Date().toLocaleTimeString()},250)
window.__got=[];const draw=(c)=>{window.__got.push({...c,at:Date.now()});const d=document.createElement('div');d.className='card new';d.innerHTML='<b>'+c.headline+'</b><span>'+c.body+'</span>';const box=document.getElementById('cards');box.prepend(d);while(box.children.length>4)box.lastChild.remove()}
let busy=false;setInterval(()=>{if(busy)return;busy=true;fetch('/demo/cards?since='+window.__got.length).then(r=>r.json()).then(a=>a.forEach(draw)).catch(()=>{}).finally(()=>{busy=false})},300)
</script></body></html>`
http.createServer((req, res) => {
  const u = new URL(req.url, "http://x")
  let body = ""
  req.on("data", (c) => (body += c))
  req.on("end", () => {
    const json = (o, s = 200) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(o)) }
    if (u.pathname === "/oauth/desktop") {
      const to = new URL(u.searchParams.get("redirect_uri"))
      to.searchParams.set("code", "demo-code"); to.searchParams.set("state", u.searchParams.get("state"))
      res.writeHead(302, { location: to.toString() }); return res.end()
    }
    if (u.pathname === "/api/desktop/token") return json({ access_token: "demo-access", expires_in: 3600, refresh_token: "demo-refresh", user })
    if (u.pathname === "/demo/meeting") { res.writeHead(200, { "content-type": "text/html" }); return res.end(require("fs").readFileSync(__dirname + "/meeting.html")) }
    if (u.pathname === "/desktop/coach") { res.writeHead(200, { "content-type": "text/html" }); return res.end(coachPage) }
    if (u.pathname === "/demo/cards") return json(cards.slice(Number(u.searchParams.get("since") || 0)))
    if (u.pathname === "/demo/stream") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" }); res.write(":ok\n\n")
      for (const c of cards) res.write(`data: ${JSON.stringify(c)}\n\n`)
      clients.add(res); req.on("close", () => clients.delete(res)); return
    }
    if (u.pathname === "/demo/card" && req.method === "POST") {
      const c = JSON.parse(body); cards.push(c); for (const r of clients) r.write(`data: ${JSON.stringify(c)}\n\n`); return json({ ok: true, clients: clients.size })
    }
    if (u.pathname === "/api/me" || u.pathname === "/api/desktop/me") return json({ user })
    if (u.pathname.startsWith("/api/")) return json([], 200)
    res.writeHead(404); res.end("not found")
  })
}).listen(PORT, "127.0.0.1", () => console.log("stub on", PORT))
