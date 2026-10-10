// tty 页面探针：报抄本首尾文字、状态栏、横向溢出与字符宽度 —— 不截图、纯读 DOM。
//
// 用法：node tools/probe_tty.mjs http://127.0.0.1:29096
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const BASE = (process.argv[2] || 'http://127.0.0.1:29096').replace(/\/$/, '')
const PORT = 9760 + Math.floor(Math.random() * 60)
const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => existsSync(p)) || 'chrome'

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*',
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
  ...(process.env.PROXY ? [`--proxy-server=${process.env.PROXY}`] : []),
  '--user-data-dir=' + (process.env.LOCALAPPDATA || '/tmp') + '/Temp/ttyprobe' + PORT,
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
const evalJS = async (expr) => {
  const m = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
  if (m.result?.exceptionDetails) {
    console.error('页面里抛了：', JSON.stringify(m.result.exceptionDetails).slice(0, 500))
    return undefined
  }
  return m.result?.result?.value
}
await send('Runtime.enable')
await send('Page.enable')
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
await send('Page.navigate', { url: BASE + '/' })
await sleep(5200)

const report = await evalJS(`(() => {
  const term = document.querySelector('[data-slot=session]')
  const text = term ? term.innerText : '(没有会话节点)'
  const lines = text.split('\\n')
  const statusbar = document.querySelector('.statusbar')?.innerText ?? '(没有状态栏)'
  const overflows = []
  for (const el of document.querySelectorAll('.lsrow, .kv, .statusbar, .promptline')) {
    const d = el.scrollWidth - el.clientWidth
    if (d > 2) overflows.push((el.className.split(' ')[0] || el.tagName) + ' 溢出 ' + d + 'px')
  }
  // 网格格子里内容比轨道宽时，scrollWidth 是查不出来的（会直接画到格子外面）——逐格比对。
  for (const el of document.querySelectorAll('.lsrow > *, .kv > *')) {
    const d = el.scrollWidth - el.clientWidth
    if (d > 2 && getComputedStyle(el).overflow === 'visible') overflows.push('格子内容画外 ' + d + 'px: ' + (el.textContent || '').slice(0, 24))
  }
  const bodyOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
  const cursor = document.querySelector('.cursor')
  const cs = cursor ? getComputedStyle(cursor) : null
  return JSON.stringify({
    totalLines: lines.length,
    head: lines.slice(0, 8),
    tail: lines.slice(-4),
    statusbar,
    overflows,
    bodyOverflow,
    cursor: cs ? { w: cs.width, h: cs.height, bg: cs.backgroundColor, anim: cs.animationName } : null,
    fontLoaded: document.fonts.check('13px "JetBrains Mono"'),
  }, null, 1)
})()`)
console.log(report)
ws.close()
chrome.kill()
