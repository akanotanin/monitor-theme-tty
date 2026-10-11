// tty 会话取景器：打开页面 → 依次执行一串命令 → 每步拍一张，顺带报字符宽度与
// 控制台异常。
//
// 用法：
//   node tools/shot_tty.mjs http://127.0.0.1:29096 shots/session
//   node tools/shot_tty.mjs https://<你的站点> shots/live
//
// 为什么用 CDP 的 Input 域而不是直接改 React 状态：命令行走的是真键盘事件
// （insertText 触发 input、dispatchKeyEvent 敲 Enter），拍到的就是访客真按下去的结果。
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const BASE = (process.argv[2] || 'http://127.0.0.1:29096').replace(/\/$/, '')
const OUT = process.argv[3] || 'shots/session'
const PORT = 9700 + Math.floor(Math.random() * 60)
const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => existsSync(p)) || 'chrome'

mkdirSync(OUT, { recursive: true })

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*',
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
  '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  ...(process.env.PROXY ? [`--proxy-server=${process.env.PROXY}`] : []),
  '--user-data-dir=' + (process.env.LOCALAPPDATA || '/tmp') + '/Temp/ttyshots' + PORT,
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
const evalJS = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value

await send('Runtime.enable')
await send('Page.enable')
const errors = []
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text + ' ' + (m.params.exceptionDetails.exception?.description ?? ''))
})

const shot = async (name, full = false) => {
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full })
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.result.data, 'base64'))
  console.log(`拍下 ${name}.png${full ? '（整页）' : ''}`)
}

const waitPrompt = async () => {
  for (let i = 0; i < 80; i++) {
    const ok = await evalJS(`!!document.querySelector('[data-slot=prompt] input')`)
    if (ok) return
    await sleep(250)
  }
  throw new Error('提示行一直没出现')
}

const run = async (cmd, wait = 1300) => {
  await evalJS(`document.querySelector('[data-slot=prompt] input')?.focus()`)
  await send('Input.insertText', { text: cmd })
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await sleep(wait)
  // 迟到的数据会把输出块撑长、提示行顶出视口——拍之前再贴一次底（页面自己不会滚，
  // 那是「往上翻着看时不被拽走」的刻意行为，截图时手动补）。
  await evalJS(`document.querySelector('[data-slot=prompt]')?.scrollIntoView({ block: 'nearest' })`)
  await sleep(150)
}

// 截图时模拟「减弱动态效果」：光标不闪、开机行一次到位 —— 否则半数的截图会正好
// 拍在光标熄灭的那 500ms 里，看起来像没有光标。
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false })
// 给存储里放一枚固定的「上一场会话时间」：开机第一行 Last login 因此有真实时间戳可看，
// 而且每次拍出来的图完全一致（固定值，不是 now）。首次访问的「首次登录」也是真实形态，
// 只是预览图想要它平常的样子。
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('tty:last_login', '${Date.parse('2026-10-10T21:33:07+08:00')}') } catch {}` })
await send('Page.navigate', { url: BASE + '/' })
await waitPrompt()
await sleep(4200) // 开机序列（3 行）+ 自动 ls

// 从页面里取真名（演示桩的节点是中文名）：第一台、以及「东京 01」如果存在。
const names = await evalJS(`(() => {
  const all = [...document.querySelectorAll('[data-tty-node]')].map((el) => el.dataset.ttyNode)
  return JSON.stringify({ first: all[0] ?? '', tokyo: all.find((n) => n.includes('东京')) ?? all[0] ?? '' })
})()`)
const { first, tokyo } = JSON.parse(names)
console.log('拿到的节点名:', first, '/', tokyo)

// 字符宽度探针：等宽字里，方块字符/箭头必须与 'M' 同宽，否则整列对齐会崩
const glyphs = await evalJS(`(() => {
  const probe = (ch) => {
    const el = document.createElement('span')
    el.style.cssText = 'font-family:"JetBrains Mono",monospace;font-size:100px;position:absolute;white-space:pre'
    el.textContent = ch
    document.body.appendChild(el)
    const w = el.getBoundingClientRect().width
    el.remove()
    return Math.round(w * 10) / 10
  }
  const ref = probe('M')
  const out = {}
  for (const ch of ['█','░','▁','▂','▇','●','○','·','─','↑','↓','$','~']) out[ch] = Math.round((probe(ch) / ref) * 100) / 100
  return JSON.stringify(out)
})()`)
console.log('字符宽度比（1 = 与 M 同宽）:', glyphs)

await shot('01-home')
await shot('01-home-full', true)

await run(`cat ${tokyo}`); await shot('02-cat')
await sleep(9000) // 火花线是访客端自己采样攒的（hub 没有全站速率历史）——等它攒出几个点
await run('top'); await shot('03-top')
await run('map'); await shot('04-map')
await run(`ping ${tokyo}`, 4800); await shot('05-ping')
await run(`charts ${tokyo}`, 4800); await shot('06-charts')
await run('neofetch'); await shot('06b-neofetch')
await run('man cat'); await shot('06c-man')
await run('help'); await shot('07-help')
await run('grep 东京'); await shot('08-grep')
await run('history'); await shot('09-history')
await run('status'); await shot('10-status')
await run('foo bar'); await shot('11-notfound')

// 手机机位
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
await send('Page.navigate', { url: BASE + '/' })
await waitPrompt()
await sleep(4200)
await shot('12-mobile-home')
await run(`cat ${first}`); await shot('13-mobile-cat')
await run('neofetch'); await shot('15-mobile-neofetch')
await run('map'); await shot('14-mobile-map')

console.log(errors.length ? `控制台异常 ${errors.length} 条:\n` + errors.join('\n') : '控制台无异常')
ws.close()
chrome.kill()
