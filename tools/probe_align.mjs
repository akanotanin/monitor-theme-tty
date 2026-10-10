// 几何量测：cat 输出里三根进度条必须同列、横线在、光标在、无格子画外。
// 用法：node tools/probe_align.mjs http://127.0.0.1:29096
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const BASE = (process.argv[2] || 'http://127.0.0.1:29096').replace(/\/$/, '')
const PORT = 9770 + Math.floor(Math.random() * 60)
const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => existsSync(p)) || 'chrome'

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*',
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
  '--user-data-dir=' + (process.env.LOCALAPPDATA || '/tmp') + '/Temp/ttyalign' + PORT,
  'about:blank',
], { stdio: 'ignore' })

let id = 0
const pending = new Map()
let wsUrl = null
for (let i = 0; i < 60 && !wsUrl; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
    wsUrl = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl
  } catch { /* 等 Chrome */ }
  if (!wsUrl) await sleep(300)
}
const ws = new WebSocket(wsUrl)
await new Promise((r) => { ws.onopen = r })
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } }
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
const ev = async (x) => {
  const m = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })
  if (m.result?.exceptionDetails) throw new Error('页面抛了: ' + m.result.exceptionDetails.exception?.description)
  return m.result?.result?.value
}
await send('Runtime.enable')
await send('Page.enable')
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false })
await send('Page.navigate', { url: BASE + '/' })
await sleep(4300)

// 取第一台机器名，执行 cat
const name = await ev(`document.querySelector('[data-tty-node]')?.dataset.ttyNode ?? ''`)
await ev(`document.querySelector('[data-slot=prompt] input').focus()`)
await send('Input.insertText', { text: `cat ${name}` })
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
await sleep(1200)

const report = JSON.parse(await ev(`(() => {
  const round = (x) => Math.round(x * 10) / 10
  const bars = [...document.querySelectorAll('.barcol > span:nth-child(2)')].map((e) => round(e.getBoundingClientRect().x))
  const hr = document.querySelector('.hr')?.getBoundingClientRect()
  const cur = document.querySelector('.cursor')?.getBoundingClientRect()
  const gridBad = []
  for (const el of document.querySelectorAll('.lsrow > *, .kv > *, .barcol > *')) {
    const d = el.scrollWidth - el.clientWidth
    if (d > 2 && getComputedStyle(el).overflow === 'visible') gridBad.push((el.textContent || '').slice(0, 20) + ' 画外 ' + d + 'px')
  }
  return JSON.stringify({
    catName: ${JSON.stringify('')} || document.title,
    barXs: bars,
    barAligned: new Set(bars).size === 1,
    hrWidth: hr ? Math.round(hr.width) : 0,
    cursorVisible: !!cur && cur.width > 2,
    cursorPos: cur ? { x: Math.round(cur.x), y: Math.round(cur.y) } : null,
    gridBad,
    fontLoaded: document.fonts.check('13px "JetBrains Mono"'),
  })
})()`))

console.log(`cat 的机器: ${name}`)
console.log(`三根进度条起点 x: ${report.barXs.join(', ')} — ${report.barAligned ? '同列 ✓' : '★不齐★'}`)
console.log(`横线宽度: ${report.hrWidth}px；光标: ${report.cursorVisible ? `在 (${report.cursorPos.x}, ${report.cursorPos.y}) ✓` : '★不在★'}`)
console.log(`格子画外: ${report.gridBad.length ? report.gridBad.join(' | ') : '无 ✓'}`)
console.log(`字体已载: ${report.fontLoaded ? '✓' : '★未载★'}`)
ws.close()
chrome.kill()
