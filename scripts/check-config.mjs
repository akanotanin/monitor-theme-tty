// 主题清单与源码的一致性检查（npm run check / CI 的 npm run package 都会跑它）。
//
// 检查三件事：
//   ① theme.json 的身份与设置项（tty 没有设置项：整站就是终端，没有可配的）；
//   ② 站名缓存键在**三处**一致（index.html 的内联脚本 / public/title-probe.js / src/lib/meta.ts）
//      —— 键错一处，标签页标题的冷启动优化就静默失效；
//   ③ 打包要用的静态件都在（三档字体、三份图标兜底、字体栈声明）。
import { existsSync, readFileSync } from "node:fs"

let fail = 0
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "OK  " : "FAIL"}  ${name}${extra ? " — " + extra : ""}`)
  if (!ok) fail++
}

const theme = JSON.parse(readFileSync("theme.json", "utf8"))
const meta = readFileSync("src/lib/meta.ts", "utf8")

check("theme.json：name / short 都是 tty", theme.name === "tty" && theme.short === "tty", `${theme.name}/${theme.short}`)
const fields = (theme.config ?? []).filter((c) => c.type !== "title")
check("theme.json：没有设置项（tty 无可配项）", fields.length === 0, `${fields.length} 项`)
check("theme.json：版本与 meta.ts 的 THEME_VERSION 一致",
  meta.includes(`THEME_VERSION = "${theme.version}"`), theme.version)
const repo = (meta.match(/REPO_URL = "([^"]*)"/) || [])[1]
check("theme.json：url 与 meta.ts 的 REPO_URL 一致", repo === theme.url, JSON.stringify({ url: theme.url, repo }))

const KEY = "tty:site_name"
const html = readFileSync("index.html", "utf8")
const probe = readFileSync("public/title-probe.js", "utf8")
check("缓存键一致：站名 tty:site_name（index.html / title-probe.js / meta.ts 三处）",
  html.includes(KEY) && probe.includes(KEY) && meta.includes(KEY))
check("早跑脚本在 index.html 里（async）", /<script src="\/title-probe\.js" async><\/script>/.test(html))

for (const weight of [400, 500]) {
  check(`字体在包内：jetbrains-mono-${weight}`, existsSync(`public/fonts/jetbrains-mono-${weight}.woff2`))
}
const css = readFileSync("src/index.css", "utf8")
check('字体栈以 "JetBrains Mono" 打头', css.includes('--font-mono: "JetBrains Mono"'))

for (const file of ["public/favicon.svg", "public/favicon.ico", "public/apple-touch-icon.png"]) {
  check(`站点图标兜底：${file}`, existsSync(file))
}

console.log(fail ? `\n${fail} 项不一致` : "\n全部一致")
process.exit(fail ? 1 : 0)
