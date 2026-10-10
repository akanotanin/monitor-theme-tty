// 拍 `map` 命令的三档机位（桌面 1440 / 窄窗 700 / 手机 390），并打印地图几何：
// 行数、每行格数、海岸线格子数、标记数、横向溢出。改渲染时用它做同机位对照。
//
// 用法：
//   node tools/shot_map.mjs <baseUrl> [outdir]                      # 对现站/桩拍
//   node tools/shot_map.mjs <baseUrl> [outdir] <upstreamHub>        # 先在本机起 serve.mjs
//                                                                   # （/api/* 转给上游 hub），
//                                                                   # 拿真实节点拍新构建
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

let BASE = (process.argv[2] || 'http://127.0.0.1:29096').replace(/\/$/, '')
const OUT = process.argv[3] || 'shots/map'
const UPSTREAM = process.argv[4] || ''
const PORT = 9700 + Math.floor(Math.random() * 60)
const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => existsSync(p)) || 'chrome'

mkdirSync(OUT, { recursive: true })

let serve = null
if (UPSTREAM) {
  const port = 5199 + Math.floor(Math.random() * 40)
  serve = spawn('node', ['tools/serve.mjs', String(port), '', '', UPSTREAM], { stdio: 'ignore' })
  BASE = `http://127.0.0.1:${port}`
  for (let i = 0; i < 40; i++) {
    try { await fetch(BASE + '/'); break } catch { await sleep(200) }
  }
  console.log(`本地 serve 起在 ${BASE}（/api/* → ${UPSTREAM}）`)
}

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*',
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
  '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--user-data-dir=' + (process.env.LOCALAPPDATA || '/tmp') + '/Temp/ttyshotmap' + PORT,
  'about:blank',
], { stdio: 'ignore' })

let id = 0
const pending = new Map()
let wsUrl = null
for (let i = 0; i < 60 && !wsUrl; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
    wsUrl = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl
  } catch { /* 等 Chrome 起来 */ }
  if (!wsUrl) await sleep(300)
}
if (!wsUrl) throw new Error('Chrome 没起来')
const ws = new WebSocket(wsUrl)
await new Promise((r) => { ws.onopen = r })
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } }
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value

await send('Runtime.enable')
await send('Page.enable')
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })

const waitPrompt = async () => {
  for (let i = 0; i < 80; i++) {
    if (await ev(`!!document.querySelector('[data-slot=prompt] input')`)) return
    await sleep(250)
  }
  throw new Error('提示行一直没出现')
}

let bad = 0
const check = (cond, what, extra = '') => {
  if (!cond) { bad++; console.log(`  ✗ ${what}${extra ? ' — ' + extra : ''}`) }
  else console.log(`  ✓ ${what}`)
}

for (const [w, h, mob, label] of [[1440, 900, false, 'desktop'], [700, 900, false, 'narrow'], [390, 844, true, 'mobile']]) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: mob })
  await send('Page.navigate', { url: BASE + '/' })
  await waitPrompt()
  await sleep(4500)
  await ev(`document.querySelector('[data-slot=prompt] input')?.focus()`)
  await send('Input.insertText', { text: 'map' })
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await sleep(800)
  await ev(`document.querySelector('[data-slot=prompt]')?.scrollIntoView({ block: 'nearest' })`)
  await sleep(150)

  const geo = JSON.parse(await ev(`(() => {
    const map = [...document.querySelectorAll('.term > div')].filter((el) => el.innerText.includes('海岸线')).pop()
    if (!map) return JSON.stringify({ found: false })
    const art = map.querySelector('.art')
    const rows = art ? [...art.children] : []
    const text = rows.map((r) => r.textContent).join('')
    const coast = [...text].filter((c) => '▘▝▖▗▀▄▌▐▚▞▛▜▙▟█'.includes(c)).length
    const cs = getComputedStyle(art)
    const probe = document.createElement('span')
    probe.style.cssText = 'font-family:' + cs.fontFamily + ';font-size:' + cs.fontSize + ';white-space:pre;position:absolute'
    probe.textContent = 'M'.repeat(96)
    document.body.appendChild(probe)
    const charW = Math.round((probe.getBoundingClientRect().width / 96) * 100) / 100
    probe.remove()
    const r = art.getBoundingClientRect()
    const d = document.documentElement
    return JSON.stringify({
      found: true, rows: rows.length, widths96: rows.every((x) => x.textContent.length === 96),
      coast, mk: map.querySelectorAll('.mk').length, header: (map.previousElementSibling?.textContent || '').slice(0, 60),
      fontSize: cs.fontSize, lineHeight: cs.lineHeight, charW, artW: Math.round(r.width), artH: Math.round(r.height),
      docX: Math.round(r.x + scrollX), docY: Math.round(r.y + scrollY), dpr: devicePixelRatio,
      overflow: d.scrollWidth - d.clientWidth,
    })
  })()`))
  console.log(`== ${label} ${w}×${h} ==`)
  console.log(' ', JSON.stringify(geo))
  check(geo.found === true, 'map 块渲染出来了')
  check(geo.rows === 24 && geo.widths96, `24 行 × 96 格（rows=${geo.rows}）`)
  check(geo.coast >= 400, `海岸线格子够密（${geo.coast}）`)
  check(geo.mk >= 1, `有标记（${geo.mk} 枚）`)

  const r = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(`${OUT}/map-${label}.png`, Buffer.from(r.result.data, 'base64'))
  console.log(`  拍到 ${OUT}/map-${label}.png`)
  // 精确裁切：按文档坐标裁「地图块 + 上一行表头 + 下一行图例」（CDP 的 clip 吃文档坐标）
  const clip = {
    x: Math.max(0, geo.docX - 8), y: Math.max(0, geo.docY - 84),
    width: geo.artW + 16, height: geo.artH + 84 + 64, scale: 1,
  }
  const rc = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip })
  if (rc.result?.data) {
    writeFileSync(`${OUT}/clip-${label}.png`, Buffer.from(rc.result.data, 'base64'))
    console.log(`  精确裁切 ${OUT}/clip-${label}.png  ${JSON.stringify(clip)}`)
  } else {
    console.log(`  ⚠ 精确裁切失败：${JSON.stringify(rc.error || rc).slice(0, 200)}`)
  }
}

ws.close()
chrome.kill()
if (serve) serve.kill()
console.log(bad ? `\n${bad} 项不通过` : '\n全部通过')
process.exit(bad ? 1 : 0)
