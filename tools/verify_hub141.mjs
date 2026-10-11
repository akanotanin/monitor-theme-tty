// tty 的 hub 1.4.1 适配验收（release note「第三方主题请适配」逐条 + 端到端行为）：
//
//   A. **浏览器禁用站点数据**（localStorage 访问抛 SecurityError）时页面照常 —— 开场序列、
//      ls 节点行、命令行可用，控制台无异常。夹具在页面任何脚本之前把 window.localStorage
//      换成一枚会抛异常的 getter（并自证机制真的生效了）。
//   B. **匿名 /api/ws 握手回 503**：主题必须继续轮询 /api/nodes 兜底、并隔一段时间再试 ——
//      只做断线重连、没有轮询的主题会停在旧数据上。
//   C. **`/api/nodes/{id}/metrics` 每行新增 `swap_used`/`tcp`/`udp`/`procs`**：charts 要多画
//      一行 swap；老形状（没有这些键）仍只画四行 —— 两个方向都钉。
//   D. **推送压缩**：带 `?gzip` 时收得下二进制 gzip 帧；浏览器没有 DecompressionStream、
//      或 hub 只推文本帧时收得下文本帧 —— 判据落在「帧里的节点名真的画出来了」。
//   E. **站点图标**：四份兜底文件都在（含 apple-touch-icon-precomposed.png），hub 给
//      index.html 的 `?v=` 改写被原样保留（主题不许在运行时动那两条 link）。
//   F. **纯文本渲染**：agent 上报的字符串带 <img onerror> / <svg onload> 也不许执行。
//   G. **离线时长**：`last_seen_ago` 按 hub 时钟显示（访客时钟偏 8 小时也是「2 分钟」），
//      不许拿 last_seen 减浏览器时钟。
//   H. **history_days**：status 里显示 hub 下发的保留天数。
//
// 用法：node tools/verify_hub141.mjs [截图目录=shots/hub141]
//   先 `npm run build` —— 验的是 dist/，不是源码。
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'

const OUT = process.argv[2] || 'shots/hub141'
mkdirSync(OUT, { recursive: true })
const PORT = 5261
const CDP_PORT = 29661
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff2': 'font/woff2', '.md': 'text/markdown' }

/* ------------------------------------------------------------------ 夹具 */

const GB = 1024 ** 3
const now = Math.floor(Date.now() / 1000)

const mk = (id, name, country, online = true, over = {}) => ({
  id, name, sort: id, public: true, online, country, group: '',
  last_seen: online ? now : now - 8 * 3600, // 离线那台的 last_seen 故意差 8 小时（时钟偏差陷阱）
  last_seen_ago: online ? 1 : 120,
  metrics: online ? {
    uptime: 15552000, cpu: 23.4, load: [0.4, 0.5, 0.6], mem_total: 2 * GB, mem_used: 1 * GB,
    swap_total: 1 * GB, swap_used: 128 * 1024 * 1024, disk_total: 40 * GB, disk_used: 12 * GB,
    net_rx: 1048576, net_tx: 262144, total_rx: 1 * GB, total_tx: 512 * 1024 ** 2,
    month_rx: 2 * GB, month_tx: 1 * GB, tcp: 84, udp: 6, procs: 142,
  } : null,
  os: 'Debian GNU/Linux 12 (bookworm)', kernel: '6.1.0-23-amd64', arch: 'x86_64', virt: 'kvm',
  cpu_name: 'AMD EPYC 7763', cpu_cores: 2, mem_total: 2 * GB, swap_total: 1 * GB, disk_total: 40 * GB,
  agent_version: '1.2.1', price: 0, currency: 'CNY', billing_cycle: '',
  expires_at: null, expires_in: null, traffic_limit: 0, traffic_mode: 'sum', traffic_reset_day: 1,
  total_rx: 0, total_tx: 0, month_rx: 0, month_tx: 0, month_start: '', day_rx: 0, day_tx: 0,
  ...over,
})

// 第 4 台：agent 上报的字符串全埋上「会被执行才会出事」的向量（<script> 经 innerHTML 是惰性的）。
const VEC = '<img src=x onerror=window.__xss=1>'
const FLEET = [
  mk(1, '东京 01', 'JP', true, { group: '亚太' }),
  mk(2, '法兰克福 01', 'DE', true, { group: '欧洲', swap_total: 0, metrics: { ...mk(1, '', '', true).metrics, swap_total: 0, swap_used: 0 } }),
  mk(3, '马尼拉 01', 'PH', false, { group: '亚太' }),
  mk(4, VEC, 'JP', true, {
    os: `Xubuntu ${VEC}`, kernel: `6.9.0 ${VEC}`, arch: 'x86_64', virt: VEC,
    cpu_name: `Ryzen ${VEC}`, group: `机房 ${VEC}`, public_remark: `<svg onload=window.__xss=3>`,
  }),
]

// 历史指标：新形状（hub 1.4.1，每行多 swap_used/tcp/udp/procs）与老形状（少了它们）。
const rowsNew = Array.from({ length: 30 }, (_, i) => ({
  ts: now - (30 - i) * 60, cpu: 20 + (i % 5), mem_used: GB, disk_used: 10 * GB,
  net_rx: 1024, net_tx: 2048, swap_used: 100 * 1024 * 1024, tcp: 40 + (i % 10), udp: 8, procs: 90 + i,
}))
const rowsOld = rowsNew.map(({ swap_used: _s, tcp: _t, udp: _u, procs: _p, ...rest }) => rest)

/* ------------------------------------------------------------------ 桩服务器 */

const stats = { nodesHits: 0, metricsHits: 0, upgrades: 0, wsGzip: 0, wsText: 0, frames: 0, icons: 0 }
let wsMode = 'auto' // auto | refuse | text
let frameSet = 'fleet' // fleet = 推夹具；marker = 推「帧里的节点名」哨兵
let rowsShape = 'new' // new | old

const stamp = (html) => {
  let out = html
  for (const href of ['/favicon.svg', '/apple-touch-icon.png']) {
    const file = join('dist', href.slice(1))
    if (!existsSync(file)) continue
    const v = createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 8)
    out = out.split(`"${href}"`).join(`"${href}?v=${v}"`)
  }
  return out
}

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`)
  const path = url.pathname
  if (path === '/__stats') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    return res.end(JSON.stringify({ ...stats, wsMode, frameSet, rowsShape }))
  }
  if (path === '/__ws') { wsMode = url.searchParams.get('mode') || 'auto'; res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ wsMode })) }
  if (path === '/__frames') { frameSet = url.searchParams.get('set') || 'fleet'; res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ frameSet })) }
  if (path === '/__seed') { rowsShape = url.searchParams.get('rows') || 'new'; res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ rowsShape })) }
  if (path.startsWith('/api/')) {
    if (path === '/api/nodes') stats.nodesHits += 1
    if (/^\/api\/nodes\/\d+\/metrics$/.test(path)) stats.metricsHits += 1
    const body = path === '/api/me'
      ? { authed: false, github: false, public_page: true, site: `http://127.0.0.1:${PORT}`, site_name: '适配验收', history_days: 30 }
      : path === '/api/nodes' ? { nodes: FLEET }
      : /^\/api\/nodes\/\d+\/metrics$/.test(path) ? { metrics: rowsShape === 'old' ? rowsOld : rowsNew, ping: [], probes: {}, loss: {}, step: 60 }
      : path.endsWith('/config') ? {}
      : {}
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    return res.end(JSON.stringify(body))
  }
  const file = join('dist', normalize(path === '/' ? '/index.html' : path).replace(/^(\.\.[/\\])+/, ''))
  if (!existsSync(file) || statSync(file).isDirectory()) {
    res.writeHead(200, { 'Content-Type': TYPES['.html'] })
    return res.end(stamp(readFileSync('dist/index.html', 'utf8')))
  }
  if (/favicon|apple-touch/.test(path)) stats.icons += 1
  // ★ 真实请求的首页就是 `/`（不是 `/index.html`）——这里也得 stamp，别只给回落页做。
  const isIndex = file.endsWith('index.html')
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' })
  res.end(isIndex ? stamp(readFileSync(file, 'utf8')) : readFileSync(file))
})

const sendFrame = (socket, bin) => {
  const payload = Buffer.from(JSON.stringify(frameSet === 'marker'
    ? { nodes: [mk(90, bin ? 'gzip 帧' : '文本帧', 'JP')] }
    : { nodes: FLEET }))
  const data = bin ? gzipSync(payload) : payload
  let header
  if (data.length < 126) header = Buffer.from([bin ? 0x82 : 0x81, data.length])
  else if (data.length < 65536) { header = Buffer.alloc(4); header[0] = bin ? 0x82 : 0x81; header[1] = 126; header.writeUInt16BE(data.length, 2) }
  else { header = Buffer.alloc(10); header[0] = bin ? 0x82 : 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(data.length), 2) }
  try { socket.write(Buffer.concat([header, data])); stats.frames += 1 } catch { /* 对端已走 */ }
}

server.on('upgrade', (req, socket) => {
  stats.upgrades += 1
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`)
  if (wsMode === 'refuse') {
    socket.write('HTTP/1.1 503 Service Unavailable\r\ncontent-length: 0\r\nconnection: close\r\n\r\n')
    socket.destroy()
    return
  }
  const key = req.headers['sec-websocket-key'] || ''
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
  const bin = wsMode !== 'text' && url.searchParams.has('gzip')
  if (bin) stats.wsGzip += 1
  else stats.wsText += 1
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${accept}\r\n\r\n`)
  const timer = setInterval(() => sendFrame(socket, bin), 300)
  socket.on('data', (buf) => {
    if ((buf[0] & 0x0f) === 0x8) { try { socket.write(Buffer.from([0x88, 0x00])) } catch { /* 已断 */ } socket.destroy() }
  })
  socket.on('close', () => clearInterval(timer))
  socket.on('error', () => {})
})

await new Promise((r) => server.listen(PORT, '127.0.0.1', r))
const readStats = async () => (await (await fetch(`http://127.0.0.1:${PORT}/__stats`)).json())

/* ------------------------------------------------------------------ 浏览器 */

const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => existsSync(p)) || 'chrome'
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${CDP_PORT}`, '--remote-allow-origins=*', '--no-first-run', '--disable-gpu',
  '--hide-scrollbars', '--no-proxy-server', `--user-data-dir=${join(tmpdir(), `hub141tty${CDP_PORT}`)}`, '--no-sandbox', 'about:blank'], { stdio: 'ignore' })
let wsUrl = null
for (let i = 0; i < 80 && !wsUrl; i++) {
  try { wsUrl = (await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json()).find((t) => t.type === 'page')?.webSocketDebuggerUrl } catch { /* 等它起来 */ }
  if (!wsUrl) await sleep(250)
}
if (!wsUrl) throw new Error('Chrome 没起来')
const ws = new WebSocket(wsUrl)
await new Promise((r) => { ws.onopen = r })
let id = 0
let errors = []
const pending = new Map()
ws.onmessage = (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description ?? 'exception')
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args?.map((a) => a.value).join(' '))
}
const send = (m, p = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p })) })
const js = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value
await send('Runtime.enable'); await send('Page.enable')

let pass = 0, fail = 0
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`); if (ok) pass++; else fail++ }
const waitFor = async (expr, ms = 12000) => {
  for (let i = 0; i < Math.ceil(ms / 150); i++) { if (await js(expr)) return true; await sleep(150) }
  return false
}
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  if (r.result?.data) writeFileSync(join(OUT, name), Buffer.from(r.result.data, 'base64'))
}
const transcript = () => js(`document.querySelector('.term')?.innerText ?? ''`)
const lastOutput = () => js(`(() => {
  const term = document.querySelector('.term')
  const outs = term ? [...term.children].filter((el) => !el.classList.contains('promptline')) : []
  return outs.length ? outs[outs.length - 1].innerText : ''
})()`)
const rows = () => js(`document.querySelectorAll('.lsrow[data-tty-node]').length`)
const runCmd = async (cmd, wait = 1500) => {
  await js(`(() => { const i = document.querySelector('[data-slot=prompt] input'); if (i) i.focus(); return !!i })()`)
  await send('Input.insertText', { text: cmd })
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await sleep(wait)
}
const bootWait = async () => { await waitFor(`document.querySelector('.term')?.innerText.includes('机群已挂载')`, 12000); await sleep(350) }
const goto = async () => { await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }); await bootWait() }

await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })

/* ---------------------------------------------------------------- A. 禁用站点数据 */

console.log('=== A、浏览器禁用站点数据（localStorage 抛 SecurityError）：页面照常 ===')
const BLOCK = `(() => {
  try {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() { throw new DOMException('The operation is insecure.', 'SecurityError') },
    })
  } catch (e) { window.__storageBlockFailed = String(e) }
})()`
const blockId = (await send('Page.addScriptToEvaluateOnNewDocument', { source: BLOCK })).result?.identifier
let errBase = 0
await goto()
const bl = JSON.parse((await js(`JSON.stringify((() => {
  const mechanism = (() => { try { localStorage; return 'no-throw' } catch { return 'throws' } })()
  return { failed: window.__storageBlockFailed ?? null, mechanism }
})())`)) ?? '{}')
check('机制自检：localStorage 访问真的会抛（桩真的生效了）', bl.failed === null && bl.mechanism === 'throws', JSON.stringify(bl))
check('★ 页面照常渲染（开场 + ls 节点行 ≥ 3，不是白页）', (await rows()) >= 3, `${await rows()} 行`)
const tA = await transcript()
check('★ 开场序列照常（Last login / [ OK ] hub 连接已建立）', /Last login: .+ on pts\/0/.test(tA) && tA.includes('[ OK ] hub 连接已建立'))
await runCmd('status', 800)
check('★ 命令行可用（status 有输出）', (await lastOutput()).includes('visitor'), (await lastOutput()).split('\n')[0])
check('A 组控制台无异常', errors.length === errBase, errors.slice(errBase).join(' | ').slice(0, 200))
errBase = errors.length
await shot('storage-disabled.png')
await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: blockId })

/* ---------------------------------------------------------------- B. WS 503 */

console.log('\n=== B、/api/ws 握手回 503：轮询兜底继续、WS 隔一会儿再试 ===')
await fetch(`http://127.0.0.1:${PORT}/__ws?mode=refuse`)
const beforeB = await readStats()
await goto()
await sleep(12000) // 覆盖两轮 5 秒：轮询 ≥2 次、WS 重试 ≥2 次
const afterB = await readStats()
check('★ WS 被拒后轮询继续在拉 /api/nodes（≥2 次）', afterB.nodesHits - beforeB.nodesHits >= 2, `窗口内 ${afterB.nodesHits - beforeB.nodesHits} 次`)
check('★ WS 隔一会儿会再试（≥2 次握手，含首次）', afterB.upgrades - beforeB.upgrades >= 2, `窗口内 ${afterB.upgrades - beforeB.upgrades} 次`)
check('★ 数据照常显示（节点行 ≥ 3）', (await rows()) >= 3, `${await rows()} 行`)
check('B 组控制台无异常', errors.length === errBase, errors.slice(errBase).join(' | ').slice(0, 200))
errBase = errors.length

/* ---------------------------------------------------------------- C. metrics 新字段 */

console.log('\n=== C、metrics 历史行新增 swap_used/tcp/udp/procs：charts 会多画一行 swap ===')
await fetch(`http://127.0.0.1:${PORT}/__seed?rows=new`)
await goto()
await runCmd('charts 东京 01', 2500)
const cNew = await lastOutput()
check('★ 新形状：charts 画出了 swap 行（hub 1.4.1 真用上新字段）', ['cpu', 'mem', 'swap', 'net rx', 'net tx'].every((k) => cNew.includes(k)) && /[▁▂▃▄▅▆▇█]/.test(cNew), cNew.split('\n').slice(0, 2).join(' / '))
check('C 组控制台无异常', errors.length === errBase, errors.slice(errBase).join(' | ').slice(0, 200))
await shot('charts-new-rows.png')
errBase = errors.length
await fetch(`http://127.0.0.1:${PORT}/__seed?rows=old`)
await goto()
await runCmd('charts 东京 01', 2500)
const cOld = await lastOutput()
check('★ 老形状：仍画四行、不出现 swap 行（不许拿空值硬画）', ['cpu', 'mem', 'net rx', 'net tx'].every((k) => cOld.includes(k)) && !cOld.includes('swap'), cOld.split('\n')[0])
check('C 组（老形状）控制台无异常', errors.length === errBase, errors.slice(errBase).join(' | ').slice(0, 200))
errBase = errors.length

/* ---------------------------------------------------------------- D. 推送压缩 */

console.log('\n=== D、推送压缩：?gzip 二进制帧 / 文本帧两种都要能收 ===')
await fetch(`http://127.0.0.1:${PORT}/__frames?set=marker`)
await fetch(`http://127.0.0.1:${PORT}/__ws?mode=auto`)
const beforeD1 = await readStats()
await goto()
const gotGzip = await waitFor(`document.querySelector('.term').innerText.includes('gzip 帧')`, 8000)
const afterD1 = await readStats()
check('★ 浏览器能解 gzip：帧走到了页面（节点名「gzip 帧」画出来了）', gotGzip)
check('★ 服务端确实按 gzip 推的（升级数 +1、gzip 连接 +1、gzip 帧在发）', afterD1.wsGzip - beforeD1.wsGzip >= 1 && afterD1.frames - beforeD1.frames >= 1, JSON.stringify({ gzip: afterD1.wsGzip - beforeD1.wsGzip, frames: afterD1.frames - beforeD1.frames }))
check('D 组（gzip）控制台无异常', errors.length === errBase, errors.slice(errBase).join(' | ').slice(0, 200))
errBase = errors.length

// 浏览器不支持 DecompressionStream：请求里不该带 ?gzip，收文本帧。
const noDs = (await send('Page.addScriptToEvaluateOnNewDocument', { source: `delete window.DecompressionStream` })).result?.identifier
const beforeD2 = await readStats()
await goto()
const gotText = await waitFor(`document.querySelector('.term').innerText.includes('文本帧')`, 8000)
const afterD2 = await readStats()
check('★ 浏览器不支持压缩：收得下文本帧（节点名「文本帧」画出来了）', gotText)
check('★ 这种浏览器不带 ?gzip（服务端没见到 gzip 连接）', afterD2.wsGzip === beforeD2.wsGzip, `gzip ${beforeD2.wsGzip} → ${afterD2.wsGzip}`)
await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: noDs })

// hub 只推文本帧（旧 hub / 站长登录着的完整视图）：带了 ?gzip 也照样收。
await fetch(`http://127.0.0.1:${PORT}/__ws?mode=text`)
const beforeD3 = await readStats()
await goto()
const gotText2 = await waitFor(`document.querySelector('.term').innerText.includes('文本帧')`, 8000)
const afterD3 = await readStats()
check('★ hub 只推文本帧时照样收下（两种帧都能收）', gotText2)
check('★ 确认这是文本这一路（没有新的 gzip 连接）', afterD3.wsGzip === beforeD3.wsGzip && afterD3.wsText > beforeD3.wsText, JSON.stringify({ gzip: afterD3.wsGzip - beforeD3.wsGzip, text: afterD3.wsText - beforeD3.wsText }))
check('D 组（文本）控制台无异常', errors.length === errBase, errors.slice(errBase).join(' | ').slice(0, 200))
errBase = errors.length

/* ---------------------------------------------------------------- E. 站点图标 */

console.log('\n=== E、站点图标：四份兜底文件 + hub 的 ?v= 改写原样保留 ===')
{
  const files = ['dist/favicon.svg', 'dist/favicon.ico', 'dist/apple-touch-icon.png', 'dist/apple-touch-icon-precomposed.png']
  const missing = files.filter((f) => !existsSync(f))
  check('★ 四份兜底文件都在 dist/（含 precomposed）', missing.length === 0, missing.join(', '))
  const ico = existsSync('dist/favicon.ico') ? readFileSync('dist/favicon.ico').subarray(0, 4) : Buffer.alloc(0)
  check('favicon.ico 是真 ICO（00 00 01 00）', ico.equals(Buffer.from([0, 0, 1, 0])), ico.toString('hex'))
  const touch = existsSync('dist/apple-touch-icon.png') ? readFileSync('dist/apple-touch-icon.png') : Buffer.alloc(0)
  const w = touch.length > 24 ? touch.readUInt32BE(16) : 0
  const h = touch.length > 24 ? touch.readUInt32BE(20) : 0
  check('apple-touch-icon.png 是 180×180', w === 180 && h === 180, `${w}×${h}`)
  const pre = existsSync('dist/apple-touch-icon-precomposed.png') ? readFileSync('dist/apple-touch-icon-precomposed.png') : Buffer.alloc(1)
  check('precomposed 与 apple-touch-icon 同字节', pre.equals(touch) && touch.length > 0)
  const preRes = await fetch(`http://127.0.0.1:${PORT}/apple-touch-icon-precomposed.png`)
  check('precomposed 由站点回答（200 + image/png）', preRes.status === 200 && (preRes.headers.get('content-type') || '').includes('image/png'), `${preRes.status} ${preRes.headers.get('content-type')}`)
  await fetch(`http://127.0.0.1:${PORT}/__ws?mode=auto`)
  await goto()
  const links = JSON.parse((await js(`JSON.stringify([...document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]')].map((l) => l.getAttribute('rel') + '|' + l.getAttribute('href')))`)) ?? '[]')
  const icon = links.find((l) => l.startsWith('icon|'))
  const apple = links.find((l) => l.startsWith('apple-touch-icon|'))
  check('★ 标签页图标只有一条，且 hub 的 ?v= 版本号被原样保留（主题没动它）', !!icon && links.filter((l) => l.startsWith('icon|')).length === 1 && /\?v=[0-9a-f]{8}/.test(icon), links.join(' , '))
  check('★ apple-touch-icon 的 ?v= 也在', !!apple && /\?v=[0-9a-f]{8}/.test(apple), apple ?? '（没有这条 link）')
}

/* ---------------------------------------------------------------- F. 纯文本渲染 */

console.log('\n=== F、agent 上报的字符串按纯文本渲染（<img onerror> 不许执行）===')
await fetch(`http://127.0.0.1:${PORT}/__frames?set=fleet`)
await goto()
check('★ 页面里没有凭空多出来的 <img>（向量是惰性的，没被解析成元素）', (await js('document.querySelectorAll(".term img").length')) === 0)
check('★ window.__xss 未被触碰（没有任何 onerror/onload 跑起来）', (await js('typeof window.__xss')) === 'undefined')
const tF = await transcript()
check('★ 向量原样当文字显示（ls 里的节点名）', tF.includes('<img src=x onerror='), tF.split('\n').slice(0, 3).join(' / ').slice(0, 160))
await runCmd(`cat ${VEC}`, 1500)
const fCat = await js(`document.querySelector('.term')?.innerText ?? ''`)
check('★ cat 出来的 os / 备注也是纯文本（向量照旧只是文字）', fCat.includes('Xubuntu <img'), '')
check('★ cat 之后仍无注入元素、__xss 仍未定义', (await js('document.querySelectorAll(".term img, .term svg").length')) === 0 && (await js('typeof window.__xss')) === 'undefined')
check('F 组控制台无异常', errors.length === errBase, errors.slice(errBase).join(' | ').slice(0, 200))
errBase = errors.length

/* ---------------------------------------------------------------- G. 离线时长 */

console.log('\n=== G、离线时长用 last_seen_ago（hub 时钟）：访客时钟偏 8 小时也显示「2 分钟」===')
await goto()
const tG = await transcript()
check('★ ls 的 off 列 = 2m（按 hub 的时钟，不是 last_seen 差了 8 小时的假读数）', /\boff 2m\b/.test(tG) && !/off 8h/.test(tG), (tG.match(/off \S+/g) ?? []).join(' '))
await runCmd('cat 马尼拉 01', 1500)
const gCat = await lastOutput()
check('★ cat 的 last 行 = 「2 分钟 前」', gCat.includes('2 分钟') && !gCat.includes('8 小时'), gCat.split('\n').slice(0, 3).join(' / ').replace(/\n/g, ' | ').slice(0, 160))
check('G 组控制台无异常', errors.length === errBase, errors.slice(errBase).join(' | ').slice(0, 200))
errBase = errors.length

/* ---------------------------------------------------------------- H. history_days */

console.log('\n=== H、history_days（hub 下发的保留天数）===')
await runCmd('status', 800)
check('★ status 显示 hub 的 history_days = 30', /history_days\s*30/.test(await lastOutput()), (await lastOutput()).replace(/\n/g, ' | ').slice(0, 160))
check('H 组控制台无异常', errors.length === errBase, errors.slice(errBase).join(' | ').slice(0, 200))

console.log(`\n${pass} PASS / ${fail} FAIL`)
ws.close(); chrome.kill(); server.close()
process.exit(fail ? 1 : 0)
