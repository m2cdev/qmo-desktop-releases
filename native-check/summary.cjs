// Prints the native check's results as a table in the job summary. Exits 1 only when the harness itself broke
// (no result, or a phase threw); a failed native check is a finding, recorded in result-<os>.json.
const fs = require("fs")
const [file, os] = process.argv.slice(2)
if (!fs.existsSync(file)) { console.log(`no result file ${file}`); process.exit(1) }
const r = JSON.parse(fs.readFileSync(file, "utf8"))
const rows = r.checks.map((c) => `| ${c.phase} | ${c.ok ? "PASS" : "FAIL"} | ${c.name} | ${JSON.stringify(c.d ?? "").slice(0, 300).replace(/\|/g, "/")} |`)
const md = [`### native-check ${os} (${r.platform} ${r.arch}, OS ${r.os}, Electron ${r.electron})`, "", "| phase | result | check | detail |", "|---|---|---|---|", ...rows, ""].join("\n")
console.log(md)
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n")
r.passed = r.checks.length > 0 && r.checks.every((c) => c.ok)
fs.writeFileSync(file, JSON.stringify(r, null, 2))
process.exit(r.checks.some((c) => /ran without an error/.test(c.name) && !c.ok) || !r.checks.some((c) => c.phase === "2") ? 1 : 0)
