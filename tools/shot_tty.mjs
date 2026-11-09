// tty 取景器：打开页面 → 依次执行命令 → 每步拍一张，顺带报控制台异常。
//
// 用法：
//   node tools/shot_tty.mjs http://127.0.0.1:18765 shots/session
//   node tools/shot_tty.mjs https://<你的站点> shots/live
//
// v2 的启动流程是「boot → motd → prompt」，不再自动跑 ls；脚本先拍首页，再执行 ls 取节点名。
// 命令输入走 React 认识的原生 input 事件（不是直接改 state），拍到的就是访客真敲下去的结果。
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

const BASE = (process.argv[2] || 'http://127.0.0.1:18765').replace(/\/$/, '')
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
const send = (method, params = {}) => new Promise((res, rej) => {
  const i = ++id
  pending.set(i, (m) => (m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)))
  ws.send(JSON.stringify({ id: i, method, params }))
})
const evalJS = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value

await send('Runtime.enable')
await send('Page.enable')
const errors = []
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text + ' ' + (m.params.exceptionDetails.exception?.description ?? ''))
})

const shot = async (name) => {
  await evalJS(`document.querySelector('.jump')?.style.setProperty('display','none')`)
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.data, 'base64'))
  console.log(`拍下 ${name}.png`)
}

const waitPrompt = async () => {
  for (let i = 0; i < 80; i++) {
    if (await evalJS(`!!document.querySelector('[data-slot=prompt] input')`)) return
    await sleep(250)
  }
  throw new Error('提示行一直没出现')
}

const setInput = async (text) => evalJS(`(() => {
  const i = document.querySelector('[data-slot=prompt] input');
  i.focus();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(i, ${JSON.stringify(text)});
  i.dispatchEvent(new Event('input', { bubbles: true }));
  return i.value;
})()`)

const clear = async () => {
  await evalJS(`(() => {
    const i = document.querySelector('[data-slot=prompt] input');
    i.focus();
    i.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', code: 'KeyL', ctrlKey: true, bubbles: true, cancelable: true }));
  })()`)
  await sleep(150)
}

const run = async (cmd, wait = 1000) => {
  const value = await setInput(cmd)
  if (value !== cmd) throw new Error(`输入框没有接受 ${cmd}`)
  await evalJS(`document.querySelector('[data-slot=prompt] input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))`)
  await sleep(wait)
  await evalJS(`document.querySelector('.transcript')?.scrollTo(0, document.querySelector('.transcript').scrollHeight)`)
  await sleep(150)
}

// 截图时模拟「减弱动态效果」：光标不闪、开机行一次到位。
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false })
await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('tty:last_login', '${Date.parse('2026-10-10T21:33:07+08:00')}') } catch {}` })
await send('Page.navigate', { url: BASE + '/' })
await waitPrompt()
await sleep(1200)
await shot('00-home')

await run('ls')
await shot('01-ls')
const names = JSON.parse(await evalJS(`(() => {
  const all = [...document.querySelectorAll('[data-tty-node]')].map((el) => el.dataset.ttyNode)
  return JSON.stringify({ first: all[0] ?? 'node-01', tokyo: all.find((n) => n.includes('东京')) ?? all[0] ?? 'node-01' })
})()`))
console.log('拿到的节点名:', names.first, '/', names.tokyo)

await clear(); await run(`cat ${names.tokyo}`); await shot('02-cat')
await clear(); await run('top'); await shot('03-top')
await clear(); await run('health'); await shot('04-health')
await clear(); await run('map'); await shot('05-map')
await clear(); await run(`ping ${names.tokyo}`, 1600); await shot('06-ping')
await clear(); await run(`charts ${names.tokyo}`, 1600); await shot('07-charts')
await clear(); await run('neofetch'); await shot('08-neofetch')
await clear(); await run('man cat'); await shot('09-man')
await clear(); await run('help'); await shot('10-help')
await clear(); await run('foo bar'); await shot('11-notfound')

// 手机机位
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
await send('Page.navigate', { url: BASE + '/' })
await waitPrompt()
await sleep(1200)
await shot('12-mobile-home')
await run('ls')
await shot('13-mobile-ls')
await clear(); await run(`cat ${names.first}`)
await shot('14-mobile-cat')

console.log(errors.length ? `控制台异常 ${errors.length} 条:\n` + errors.join('\n') : '控制台无异常')
ws.close()
chrome.kill()
