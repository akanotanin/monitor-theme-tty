// ⚠️ v1 的静态封面生成器（旧配色与旧文案）。v2 的 preview*.png 是从实际页面截的，
//    见 tools/shot_tty.mjs；保留此文件只作历史参考，不要再拿它生成 v2 预览。
//
// 生成主题预览图（preview.png = 面板卡片上那张）。
//
// 用法：node tools/preview-cover.mjs [输出路径]（默认 preview.png）
//
// 口径：
//   · 画面就是主题本身 —— 近黑底、磷光绿、整页没有任何边框/卡片/图片（终端里只有字符）；
//   · 左半是字标 + 一句话 + 命令行式的特性列表；右半是一段「正在进行的会话」实拍（ls/top 的
//     输出片段，含进度条与火花线）；底部一条 tmux 式状态栏。缩到卡片尺寸时靠大字标认主题。
//   · 字体内嵌随包的那两档 JetBrains Mono 全量 woff2（含方块/箭头字形，进度条与火花线
//     才不会掉进回退字体）。
//   · 尺寸 1440x810 CSS @ DPR 2 = 2880x1620，与主题家族的历史预览图同机位。
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const OUT = process.argv[2] || 'preview.png'
const W = 1440, H = 810, DPR = 2
const BAR_H = 48

const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => existsSync(p)) || 'chrome'

for (const f of ['public/fonts/jetbrains-mono-400.woff2', 'public/fonts/jetbrains-mono-500.woff2']) {
  if (!existsSync(f)) throw new Error(`缺少 ${f}（主题自带字体）。`)
}
const woff = (f) => `data:font/woff2;base64,${readFileSync(f).toString('base64')}`

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
@font-face{font-family:"JetBrains Mono";font-style:normal;font-weight:400;src:url(${woff('public/fonts/jetbrains-mono-400.woff2')}) format("woff2")}
@font-face{font-family:"JetBrains Mono";font-style:normal;font-weight:500;src:url(${woff('public/fonts/jetbrains-mono-500.woff2')}) format("woff2")}
:root{--bg:#0a0f0a;--bar:#0d130d;--phos:#44ff77;--dim:#3cae63;--amber:#ffc24b;--red:#ff6b6b}
*{box-sizing:border-box;margin:0}
html,body{width:${W}px;height:${H}px;overflow:hidden;background:var(--bg);color:var(--phos);
  font-family:"JetBrains Mono",ui-monospace,monospace;-webkit-font-smoothing:antialiased;text-rendering:geometricPrecision}
body{position:relative}
body::after{content:"";position:absolute;inset:0;pointer-events:none;z-index:5;
  background:repeating-linear-gradient(to bottom,rgba(68,255,119,.02) 0 1px,transparent 1px 3px)}
body::before{content:"";position:absolute;inset:0;pointer-events:none;z-index:4;
  background:radial-gradient(130% 100% at 50% 42%,transparent 55%,rgba(0,0,0,.32) 100%)}
.glow{text-shadow:0 0 30px rgba(68,255,119,.35)}
.cursor{display:inline-block;width:.55em;height:1.05em;margin-left:.12em;background:var(--phos);vertical-align:text-bottom}
.dim{color:var(--dim)} .amber{color:var(--amber)} .red{color:var(--red)}
.bar{position:absolute;left:0;right:0;bottom:0;height:${BAR_H}px;display:flex;align-items:center;gap:20px;
  padding:0 40px;background:var(--bar);border-top:1px solid rgba(60,174,99,.35);font-size:20px}
.bar .right{margin-left:auto;display:flex;gap:20px}
</style></head><body>

<!-- 左半：字标 -->
<div style="position:absolute;left:72px;top:58px">
  <div style="font-size:21px" class="dim"># Monitor Theme · 终端会话风</div>
  <div style="font-size:25px;margin-top:20px">visitor@tty:~$ <span class="glow">./preview.sh</span></div>
  <div class="glow" style="font-size:158px;font-weight:500;line-height:1;margin-top:22px">tty<span class="cursor"></span></div>
  <div style="font-size:28px;margin-top:30px">极简探针（Monitor）的终端会话主题</div>
  <div style="font-size:20px;margin-top:24px" class="dim">──────────────────────────────</div>
  <div style="font-size:22px;margin-top:26px;line-height:1.95">
    <span class="dim">#</span> 整站是一场 ssh 会话 —— 命令都能真敲<br>
    <span class="dim">#</span> ls 列表 · cat 详情 · top 概览 · ping 延迟<br>
    <span class="dim">#</span> charts 走势 · map 字符地图 · neofetch 名片<br>
    <span class="dim">#</span> man 手册 · ↑↓ 历史 · Tab 补全 · exit 重连
  </div>
</div>

<!-- 右半：一段「正在进行的会话」（纯字符，没有边框）。
     列宽是数过的：最长一行 53ch × 0.6em × 19px ≈ 604px < 700px 容器 —— 加 net 列会到 64ch
     ≈ 730px 被右缘裁掉，所以这里只留 5 列（net 在下面的 top 块里露面）。 -->
<div style="position:absolute;right:60px;top:126px;width:700px;font-size:19px;line-height:1.95">
  <div class="dim"># 现场片段 —— 会话仍在进行</div>
  <div>visitor@tty:~$ <span class="glow">ls</span></div>
  <div style="white-space:pre"><span>●</span> 东京 01  <span class="dim">JP</span>  <span>██░░░░░░░░</span> <span class="amber"> 21%</span>  <span>████░░░░░░</span> <span class="amber"> 37%</span>  <span class="dim">225d</span></div>
  <div style="white-space:pre"><span>●</span> 香港 01  <span class="dim">HK</span>  <span>█░░░░░░░░░</span> <span class="amber"> 10%</span>  <span>███████░░░</span> <span class="amber"> 72%</span>  <span class="dim"> 75d</span></div>
  <div style="white-space:pre"><span class="red">○</span> 莫斯科 01  <span class="dim">RU</span>  <span class="dim">—</span>            <span class="dim">—</span>            <span class="dim">  —</span></div>
  <div>visitor@tty:~$ <span class="glow">top</span></div>
  <div style="white-space:pre"><span class="dim">nodes  </span><span class="amber">94</span><span class="dim"> / 100 up · 6 down</span></div>
  <div style="white-space:pre"><span class="dim">net    </span><span class="dim">↓</span> <span class="amber">85 MB/s</span>  <span class="dim">↑</span> <span class="amber">36 MB/s</span></div>
  <div style="white-space:pre"><span class="dim">       </span><span>▁▁▄█▆▆▅▃▅▅▂▅</span><span class="dim">  ← 访客端采样</span></div>
  <div>visitor@tty:~$ <span class="cursor"></span></div>
</div>

<!-- 底部：tmux 式状态栏 -->
<div class="bar">
  <span class="glow">[tty]</span>
  <span class="dim">0:shell*</span>
  <span class="right">
    <span><span class="dim">↑</span> <span style="font-weight:500">94</span><span class="dim">/100</span></span>
    <span class="dim">Theme: tty</span>
    <span class="dim">13:05:44</span>
  </span>
</div>
</body></html>`

const dir = mkdtempSync(join(tmpdir(), 'tty-cover-'))
const page = join(dir, 'cover.html')
writeFileSync(page, html)
execFileSync(CHROME, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
  `--force-device-scale-factor=${DPR}`, `--window-size=${W},${H}`,
  `--user-data-dir=${join(dir, 'prof')}`, `--screenshot=${resolve(OUT)}`, `file:///${page}`,
], { stdio: 'pipe' })

const buf = readFileSync(OUT)
const size = `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`
if (size !== `${W * DPR}x${H * DPR}`) throw new Error(`输出尺寸 ${size}，应为 ${W * DPR}x${H * DPR}`)
if (buf.length < 20000) throw new Error(`输出只有 ${buf.length} 字节，像是空白页`)
console.log(`${OUT}  ${size}  ${(buf.length / 1024).toFixed(0)}KB`)
