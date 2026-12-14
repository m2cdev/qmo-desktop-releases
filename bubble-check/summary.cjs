// Prints the bubble check's results as a table in the job summary. Exits 1 only when the harness itself broke.
const fs = require("fs")
const [file, os] = process.argv.slice(2)
if (!fs.existsSync(file)) { console.log(`no result file ${file}`); process.exit(1) }
const r = JSON.parse(fs.readFileSync(file, "utf8"))
const rows = r.checks.map((c) => `| ${c.ok ? "PASS" : "FAIL"} | ${c.name} | ${JSON.stringify(c.d ?? "").slice(0, 300).replace(/\|/g, "/")} |`)
const md = [`### bubble-check ${os} (${r.platform} ${r.arch}, OS ${r.os}, Electron ${r.electron}): ${r.checks.filter((c) => c.ok).length}/${r.checks.length}`, "", "| result | check | detail |", "|---|---|---|", ...rows, ""].join("\n")
console.log(md)
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n")
process.exit(r.checks.length === 0 || r.checks.some((c) => /ran without an error/.test(c.name) && !c.ok) ? 1 : 0)
