// 本地静态伺服 dist/ + 桩掉 /api/*：不依赖任何远端 hub 也能验主题的渲染与设置项。
//
// 用法：node tools/serve.mjs [端口=5199] [config JSON 文件] [nodes JSON 文件] [上游 hub]
//   node tools/serve.mjs 5199 '{"listTop":"groups"}' tools/fake_nodes.json
//   node tools/serve.mjs 5199 '' '' http://127.0.0.1:28081     # /api/* 转给真 hub（经隧道），静态仍走本机
//   node tools/serve.mjs 5199 '' '' https://<你的站点>      # 直接对着线上 hub（含 WS 中继，真 1.4.1 也走得通）
//
// 三条能力，各有各的用途：
//   · **上游 hub**：桩数据只有节点列表，历史指标全是空对象；把 /api/* 转给真 hub、静态文件
//     仍走本机，就能在**部署到线上之前**拿真实数据验一版新构建（避开 CDN 与隧道对静态文件的
//     干扰）。/api/ws 也会被中继（101 之后双向 pipe 字节流）——所以 `?gzip` 的 gzip 帧
//     在本地也能真的收到，验「有 DecompressionStream 时走 gzip」不再依赖部署。
//   · **本地桩 WS**：不接上游时 /api/ws 也做真握手，并按 2 秒推 NODES 的帧（默认按客户端
//     有没有带 `?gzip` 决定 gzip 二进制帧还是文本帧，与 hub 同形）。想看「旧 hub 只推文本帧」
//     的形态：`curl 'http://127.0.0.1:<端口>/__ws?mode=text'`；关掉 WS：`mode=off`。
//   · **图标版本号**：hub 送 index.html 时会把 `/favicon.svg`、`/apple-touch-icon.png` 改写
//     成带 `?v=<摘要>` 的地址 —— 这里照做（摘要取文件 sha256 前 8 位），本地就能验「主题不许
//     动这两条 link」。
//
// 为什么要有它：经 SSH 隧道取静态文件时，同一个地址被并发请求（站点图标既是标签页图标、
// 又是顶栏那枚圆标）偶发只回来一半，会让人误判成主题的问题。把静态资源换成走本机，
// 就能把两边分开看。`/__stats` 给护栏/手测看计数（轮询次数、WS 升级数、gzip 帧数）。
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { extname, join, normalize } from 'node:path'
import { gzipSync } from 'node:zlib'

const PORT = Number(process.argv[2] || 5199)
const UPSTREAM = (process.argv[5] || '').replace(/\/$/, '')
const asJson = (arg) => {
  if (!arg) return null
  return existsSync(arg) ? JSON.parse(readFileSync(arg, 'utf8')) : JSON.parse(arg)
}
const CONFIG = asJson(process.argv[3]) ?? {}
const NODES = asJson(process.argv[4]) ?? { nodes: [] }
const SITE_NAME = process.env.SITE_NAME || 'tty 本地'

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff2': 'font/woff2',
}

const stats = { nodesHits: 0, upgrades: 0, wsGzip: 0, frames: 0, metrics: 0 }
let wsMode = 'auto' // auto = 带 ?gzip 就推 gzip 帧；text = 只推文本帧（旧 hub）；off = 拒绝升级

/** hub 送 index.html 时的图标版本号改写：`?v=` 取文件 sha256 前 8 位（与 hub 同口径）。 */
const ICON_LINKS = ['/favicon.svg', '/apple-touch-icon.png']
function stampIcons(html) {
  let out = html
  for (const href of ICON_LINKS) {
    const file = join('dist', href.slice(1))
    if (!existsSync(file)) continue
    const v = createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 8)
    out = out.split(`"${href}"`).join(`"${href}?v=${v}"`)
  }
  return out
}

/* ---------------------------------------------------------------- WebSocket */

const sendFrame = (socket, bin) => {
  const payload = Buffer.from(JSON.stringify(NODES))
  const data = bin ? gzipSync(payload) : payload
  let header
  if (data.length < 126) header = Buffer.from([bin ? 0x82 : 0x81, data.length])
  else if (data.length < 65536) {
    header = Buffer.alloc(4)
    header[0] = bin ? 0x82 : 0x81
    header[1] = 126
    header.writeUInt16BE(data.length, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = bin ? 0x82 : 0x81
    header[1] = 127
    header.writeBigUInt64BE(BigInt(data.length), 2)
  }
  try { socket.write(Buffer.concat([header, data])); stats.frames++ } catch { /* 对端已走 */ }
}

const headerLines = (raw) => {
  let out = ''
  for (let i = 0; i + 1 < raw.length; i += 2) out += `${raw[i]}: ${raw[i + 1]}\r\n`
  return out
}

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`)
  const path = url.pathname
  if (path === '/__stats') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    return res.end(JSON.stringify({ ...stats, wsMode, upstream: UPSTREAM || null }))
  }
  if (path === '/__ws') {
    wsMode = url.searchParams.get('mode') || 'auto'
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    return res.end(JSON.stringify({ wsMode }))
  }
  if (path.startsWith('/api/')) {
    if (UPSTREAM) {
      // 转给真 hub：方法与查询串原样带走，Host 换成上游自己的，浏览器 UA 一并转过去
      // （有些防护型 CDN 对非浏览器签名的请求会回 403）。
      const up = new URL(UPSTREAM + path + url.search)
      const mod = up.protocol === 'https:' ? httpsRequest : httpRequest
      const proxied = mod(up, { method: req.method, headers: { host: up.host, accept: req.headers.accept || '*/*', 'user-agent': req.headers['user-agent'] || 'monitor-theme-tty-dev' } }, (r) => {
        res.writeHead(r.statusCode || 502, { 'Content-Type': r.headers['content-type'] || 'application/json', 'Cache-Control': 'no-store' })
        r.pipe(res)
      })
      proxied.on('error', (e) => { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: String(e) })) })
      return req.pipe(proxied)
    }
    if (path === '/api/nodes') stats.nodesHits += 1
    if (/^\/api\/nodes\/\d+\/metrics$/.test(path)) stats.metrics += 1
    const series = url.searchParams.get('series')
    const metricNode = /^\/api\/nodes\/(\d+)\/metrics$/.exec(path)
    const fakeHistory = (id) => {
      const node = (NODES.nodes || []).find((n) => n.id === id)
      const now = Math.floor(Date.now() / 1000)
      const memTotal = node?.metrics?.mem_total || 2 * 1024 ** 3
      const diskTotal = node?.metrics?.disk_total || 40 * 1024 ** 3
      const swapTotal = node?.metrics?.swap_total || 0
      const metrics = series === 'ping' ? [] : Array.from({ length: 120 }, (_, i) => {
        const wave = Math.sin((i / 120) * Math.PI * 4 + id)
        const noise = Math.sin(i * 2.17 + id * 3.1) * 0.06
        return {
          ts: now - (119 - i) * 720,
          cpu: Math.max(0, Math.min(99, 22 + wave * 16 + noise * 30 + (id % 7) * 3)),
          mem_used: Math.round(memTotal * (0.38 + wave * 0.08 + noise)),
          disk_used: Math.round(diskTotal * (0.42 + wave * 0.03 + noise / 3)),
          ...(swapTotal ? { swap_used: Math.round(swapTotal * (0.2 + wave * 0.05)) } : {}),
          net_rx: Math.max(0, Math.round((2 + wave * 1.2 + noise) * 1024 * 1024)),
          net_tx: Math.max(0, Math.round((0.8 + wave * 0.5 + noise) * 1024 * 1024)),
        }
      })
      const ping = series === 'metrics' ? [] : [1, 2, 3].flatMap((task) => Array.from({ length: 120 }, (_, i) => {
        const jitter = Math.sin(i * 1.7 + task * 2.9 + id) * 12
        const drop = (i * 37 + task * 11 + id) % 61 === 0
        return { task_id: task, ts: now - (119 - i) * 720, latency: drop ? null : Math.max(1, 28 + task * 18 + jitter) }
      }))
      return {
        metrics,
        ping,
        probes: { 1: '电信', 2: '联通', 3: '移动' },
        loss: { 1: 0, 2: 1.7, 3: 0 },
      }
    }
    const body =
      path === '/api/me' ? { authed: false, github: false, public_page: true, site: `http://127.0.0.1:${PORT}`, site_name: SITE_NAME, history_days: 30 } :
      path === '/api/nodes' ? NODES :
      metricNode ? fakeHistory(Number(metricNode[1])) :
      path.endsWith('/config') ? CONFIG :
      path === '/api/version' ? { version: '1.4.1' } : {}
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    return res.end(JSON.stringify(body))
  }
  const file = path === '/' ? '/index.html' : path
  const full = join('dist', normalize(file).replace(/^(\.\.[/\\])+/, ''))
  if (!existsSync(full) || statSync(full).isDirectory()) {
    // 和 hub 一样：未知路径回落 index.html（SPA 的客户端路由），顺带做图标版本号改写。
    res.writeHead(200, { 'Content-Type': TYPES['.html'] })
    return res.end(stampIcons(readFileSync('dist/index.html', 'utf8')))
  }
  // ★ 真实请求的首页就是 `/`（不是 /index.html）——这里也得 stamp。
  const isIndex = full.endsWith('index.html')
  res.writeHead(200, { 'Content-Type': TYPES[extname(full)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' })
  res.end(isIndex ? stampIcons(readFileSync(full, 'utf8')) : readFileSync(full))
})

// ★ 握手要挂在 'upgrade' 上（http server 没有这个监听器时会直接掐掉带 Upgrade 头的连接）。
server.on('upgrade', (req, socket) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`)
  if (UPSTREAM) {
    // 真 hub 的 WS 也中继：升级请求原样转给上游，拿到 101 之后双向 pipe 字节流
    // （帧是明文流，谁发的谁收，本地什么都不用解）。
    const up = new URL(UPSTREAM + req.url)
    const mod = up.protocol === 'https:' ? httpsRequest : httpRequest
    const headers = { ...req.headers, host: up.host, 'user-agent': req.headers['user-agent'] || 'monitor-theme-tty-dev' }
    const preq = mod({ hostname: up.hostname, port: up.port || undefined, path: up.pathname + up.search, method: 'GET', headers }, (pres) => {
      // 非 101（例如 hub 的匿名 503）：回一条握手失败就走，浏览器自己会落到轮询。
      try {
        socket.write(`HTTP/1.1 ${pres.statusCode} ${pres.statusMessage || 'Error'}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`)
      } catch { /* 已断 */ }
      socket.destroy()
    })
    preq.on('upgrade', (pres, psock, phead) => {
      stats.upgrades += 1
      try {
        socket.write('HTTP/1.1 101 Switching Protocols\r\n' + headerLines(pres.rawHeaders) + '\r\n')
        if (phead && phead.length) socket.write(phead)
      } catch { psock.destroy(); socket.destroy(); return }
      psock.pipe(socket)
      socket.pipe(psock)
      socket.on('error', () => psock.destroy())
      psock.on('error', () => socket.destroy())
      socket.on('close', () => psock.destroy())
      psock.on('close', () => socket.destroy())
    })
    preq.on('error', () => socket.destroy())
    preq.end()
    return
  }
  if (url.pathname !== '/api/ws' || wsMode === 'off') {
    socket.destroy()
    return
  }
  stats.upgrades += 1
  const key = req.headers['sec-websocket-key'] || ''
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
  const bin = wsMode !== 'text' && url.searchParams.has('gzip')
  if (bin) stats.wsGzip += 1
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n')
  const timer = setInterval(() => sendFrame(socket, bin), 2000)
  socket.on('data', (buf) => {
    // 客户端发关闭帧（0x88）：回一条空的再断开，别让 TCP 半开着。
    if ((buf[0] & 0x0f) === 0x8) { try { socket.write(Buffer.from([0x88, 0x00])) } catch { /* 已断 */ } socket.destroy() }
  })
  socket.on('close', () => clearInterval(timer))
  socket.on('error', () => {})
})

server.listen(PORT, '127.0.0.1', () => console.log(
  `dist/ 已伺服在 http://127.0.0.1:${PORT}/  config=${JSON.stringify(CONFIG)}` +
  (UPSTREAM ? `  /api/*（含 ws）→ ${UPSTREAM}` : `  （/api/* 用桩数据；ws=${wsMode}）`),
))
