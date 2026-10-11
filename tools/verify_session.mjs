// tty 会话验收：把「整站是一场 ssh 会话」这件事拆成可判定的断言。
//
// 用法：
//   node tools/verify_session.mjs http://127.0.0.1:29096      # 对着桩
//   node tools/verify_session.mjs https://<你的站点>      # 对着线上
//
// 判据都是「行为」而不是「实现」：命令走真键盘事件（insertText + dispatchKeyEvent），
// 断言读抄本的文字、输入框的值与几何（进度条列对齐、格子画外、字符宽度）。换皮不换行为，
// 这些断言就应该照旧全绿。
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

let BASE = (process.argv[2] || 'http://127.0.0.1:29096').replace(/\/$/, '')
const UPSTREAM = process.argv[3] || ''
let serve = null
if (UPSTREAM) {
  // 装上「本地 dist + 上游 hub 的 /api/*」再验：拿真实节点验未部署的构建
  const port = 5239 + Math.floor(Math.random() * 40)
  serve = spawn('node', ['tools/serve.mjs', String(port), '', '', UPSTREAM], { stdio: 'ignore' })
  BASE = `http://127.0.0.1:${port}`
  for (let i = 0; i < 40; i++) {
    try { await fetch(BASE + '/'); break } catch { await sleep(200) }
  }
  console.log(`本地 serve 起在 ${BASE}（/api/* → ${UPSTREAM}）`)
}
const PORT = 9820 + Math.floor(Math.random() * 50)
const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => existsSync(p)) || 'chrome'

let pass = 0
let fail = 0
const ok = (name, cond, extra = '') => {
  if (cond) {
    pass++
    console.log(`  ✓ ${name}`)
  } else {
    fail++
    console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`)
  }
}
const section = (title) => console.log(`\n[${title}]`)

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*',
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
  '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  ...(process.env.PROXY ? [`--proxy-server=${process.env.PROXY}`] : []),
  '--user-data-dir=' + (process.env.LOCALAPPDATA || '/tmp') + '/Temp/ttyverify' + PORT,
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
const ev = async (x) => {
  const m = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })
  if (m.result?.exceptionDetails) throw new Error('页面里抛了: ' + (m.result.exceptionDetails.exception?.description || '').slice(0, 300))
  return m.result?.result?.value
}
await send('Runtime.enable')
await send('Page.enable')
await send('Network.enable')
const consoleErrors = []
const wsUrls = []
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.method === 'Runtime.exceptionThrown') consoleErrors.push(m.params.exceptionDetails.text)
  // hub 1.4.0 起推送压缩是可选项：浏览器能解压时主题必须带上 ?gzip（拿 URL 钉住这件事）。
  if (m.method === 'Network.webSocketCreated') wsUrls.push(m.params.url)
})

const key = async (k, code, vk, modifiers = 0) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers })
}
const typeCmd = async (text) => {
  await ev(`document.querySelector('[data-slot=prompt] input').focus()`)
  await send('Input.insertText', { text })
}
const enter = async () => key('Enter', 'Enter', 13)
const transcript = () => ev(`document.querySelector('.term')?.innerText ?? ''`)
const lastOutput = () => ev(`(() => {
  const term = document.querySelector('.term')
  const outs = term ? [...term.children].filter((el) => !el.classList.contains('promptline')) : []
  return outs.length ? outs[outs.length - 1].innerText : ''
})()`)
const inputValue = () => ev(`document.querySelector('[data-slot=prompt] input')?.value ?? ''`)
const run = async (cmd, wait = 1400) => {
  await typeCmd(cmd)
  await enter()
  await sleep(wait)
}
const waitPrompt = async () => {
  for (let i = 0; i < 80; i++) {
    if (await ev(`!!document.querySelector('[data-slot=prompt] input')`)) break
    await sleep(250)
  }
}

await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
// 会话记忆（Last login）要从「没有存储」的干净状态开始：这一段先给每条新文档清一次存储。
// 看完「首次登录」把脚本摘掉，后面的刷新才看得到「上一次」。
const clearStore = (await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.clear() } catch {}` })).result?.identifier
await send('Page.navigate', { url: BASE + '/' })

// 等提示行出现 + 开机序列跑完
await waitPrompt()
await sleep(3500)

section('会话记忆（Last login）')
{
  const t = await transcript()
  ok('没有存储时是「首次登录」', t.includes('Last login: 首次登录 on pts/0'), t.split('\n')[0])
  const stored = await ev(`localStorage.getItem('tty:last_login')`)
  ok('这一场开始时把时间戳写进了存储', typeof stored === 'string' && Number(stored) > 1e12, String(stored))
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: clearStore })
  await send('Page.navigate', { url: BASE + '/' })
  await waitPrompt()
  await sleep(1500)
  const t2 = await transcript()
  const want = await ev(`new Date(${Number(stored)}).toLocaleString('zh-CN', { hour12: false })`)
  ok('刷新一次：Last login = 上一次会话的时间（不是「首次登录」）', t2.includes(`Last login: ${want} on pts/0`) && !t2.includes('首次登录'), String(want))
}

section('开机与连接')
{
  const t = await transcript()
  ok('抄本里有 Last login 行', /Last login: .+ on pts\/0/.test(t))
  ok('[ OK ] hub 连接已建立', t.includes('[ OK ] hub 连接已建立'))
  ok('[ OK ] 机群已挂载 — N 台 · M 在线', /\[ OK \] 机群已挂载 — \d+ 台 · \d+ 在线/.test(t))
  ok('自动执行了 ls（回显行）', /visitor@.+:~\$ ls/.test(t))
  ok('ls 统计行（total N · M up · K down）', /total \d+ · \d+ up · \d+ down/.test(t))
}

section('ls 列表结构')
{
  const header = await ev(`JSON.stringify([...document.querySelectorAll('.lsrow.text-dim > span')].map((el) => el.textContent))`)
  ok('列头 = st/name/cc/cpu/mem/disk/up/net', header === JSON.stringify(['st', 'name', 'cc', 'cpu', 'mem', 'disk', 'up', 'net']), header)
  const rows = await ev(`document.querySelectorAll('.lsrow[data-tty-node]').length`)
  ok(`节点行 ≥ 1（实际 ${rows}）`, rows >= 1)
  const cells = await ev(`document.querySelector('.lsrow[data-tty-node]')?.children.length ?? 0`)
  ok('每行 8 格', cells === 8, `实际 ${cells}`)
  const isButton = await ev(`document.querySelector('.lsrow[data-tty-node] button.linkish')?.textContent === document.querySelector('.lsrow[data-tty-node]')?.dataset.ttyNode`)
  ok('节点名是可点的按钮（点它 = cat）', isButton === true)
  const upAlign = await ev(`(() => { const el = document.querySelector('.lsrow[data-tty-node] > span:nth-child(7)'); return el ? getComputedStyle(el).textAlign : '（没有节点行）' })()`)
  ok('uptime 列右对齐', upAlign === 'right', upAlign)
  const onlineCount = await ev(`document.querySelectorAll('.lsrow[data-tty-node][data-online="1"]').length`)
  ok(`有在线节点（${onlineCount}）`, onlineCount >= 1)
}

section('字体与字符宽度（对齐的地基）')
{
  ok('JetBrains Mono 已加载', await ev(`document.fonts.check('13px "JetBrains Mono"')`) === true)
  const ratios = JSON.parse(await ev(`(() => {
    const probe = (ch) => {
      const el = document.createElement('span')
      el.style.cssText = 'font-family:"JetBrains Mono",monospace;font-size:100px;position:absolute;white-space:pre'
      el.textContent = ch
      document.body.appendChild(el)
      const w = el.getBoundingClientRect().width
      el.remove()
      return w
    }
    const ref = probe('M')
    const out = {}
    for (const ch of ['█', '░', '▁', '●', '○', '─', '↑', '↓', '╭', '╯', '│']) out[ch] = probe(ch) / ref
    return JSON.stringify(out)
  })()`))
  const badGlyphs = Object.entries(ratios).filter(([, r]) => Math.abs(r - 1) > 0.02).map(([ch, r]) => `${ch}=${r.toFixed(2)}`)
  ok('方块/框线/箭头字形与 M 同宽（没掉进回退字体）', badGlyphs.length === 0, badGlyphs.join(' '))
}

section('cat 详情')
{
  const name = await ev(`document.querySelector('.lsrow[data-tty-node]')?.dataset.ttyNode ?? ''`)
  await run(`cat ${name}`)
  const out = await lastOutput()
  ok('标题行 = 机器名 + [在线]/[离线]', out.includes(name) && /\[(在线|离线)\]/.test(out), out.split('\n')[0])
  ok('键值行齐全（uptime/cpu/memory/disk/net/today）', ['uptime', 'cpu', 'memory', 'disk', 'net', 'today'].every((k) => out.includes(k)))
  const barXs = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.barcol > span:nth-child(2)')].map((el) => Math.round(el.getBoundingClientRect().x)))`))
  ok('cpu/memory/disk 进度条同列', new Set(barXs).size === 1, barXs.join(','))
  const hrCount = await ev(`document.querySelectorAll('.hr').length`)
  ok('标题下有横线', hrCount >= 1)
  const clickable = await ev(`[...document.querySelectorAll('button.linkish')].some((el) => el.textContent.includes('ping '))`)
  ok('底部提示里 ping/charts 可点', clickable === true)
}

section('top 概览')
{
  await run('top')
  const out = await lastOutput()
  ok('nodes / busiest / net / today / total / budget 六行', ['nodes', 'busiest', 'net', 'today', 'total', 'budget'].every((k) => out.includes(k)))
  ok('busiest 的机器名可点', await ev(`[...document.querySelectorAll('button.linkish')].some((el) => el.closest('.kv'))`) === true)
}

section('ping / charts（取数类）')
{
  const name = await ev(`document.querySelector('.lsrow[data-tty-node]')?.dataset.ttyNode ?? ''`)
  await run(`ping ${name}`, 5200)
  const out = await lastOutput()
  const hasLines = /min [\d.]+ avg [\d.]+ max [\d.]+ ms/.test(out)
  const noData = out.includes('没有探测样本')
  ok('ping：有线路行（或明确报无样本）', hasLines || noData, out.split('\n').slice(0, 2).join(' / '))
  if (hasLines) ok('ping：火花线在（▁▂▃…）', /[▁▂▃▄▅▆▇█]/.test(out))
  await run(`charts ${name}`, 5200)
  const out2 = await lastOutput()
  ok('charts：cpu/mem/net 行 + 火花线', ['cpu', 'mem', 'net rx', 'net tx'].every((k) => out2.includes(k)) && /[▁▂▃▄▅▆▇█]/.test(out2))
}

section('neofetch / man')
{
  await run('neofetch')
  const out = await lastOutput()
  ok('名片：窗口 logo（╭ ╯ 与 >_）在', out.includes('╭') && out.includes('╯') && out.includes('>_'))
  ok('名片：合计行齐全（host/memory/disk/net/uptime/theme）', ['host', 'memory', 'disk', 'net', 'uptime', 'theme'].every((k) => out.includes(k)))
  const side = await ev(`(() => {
    const f = document.querySelector('.fetch')
    if (!f || !f.querySelector('.logo')) return 'no-fetch'
    const logo = f.querySelector('.logo').getBoundingClientRect()
    const info = f.querySelector('.min-w-0').getBoundingClientRect()
    return logo.right <= info.left + 1 ? 'side' : 'stacked'
  })()`)
  ok('宽屏：logo 与信息并排（logo 右沿 ≤ 信息左沿）', side === 'side', String(side))
  await run('man cat', 900)
  const mout = await lastOutput()
  ok('man cat：用法 / 说明 / 示例 三节 + 用法行原文', mout.includes('用法') && mout.includes('说明') && mout.includes('示例') && mout.includes('cat <节点>'))
  ok('man 的示例可点（button）', (await ev(`[...document.querySelectorAll('button.linkish')].some((b) => b.textContent.startsWith('cat '))`)) === true)
  await run('man foo', 900)
  ok('man 未知命令 → 明确说法', (await lastOutput()).includes('没有 foo 的手册页'))
  await typeCmd('man su')
  await key('Tab', 'Tab', 9)
  ok('Tab 补全 man 的参数（su → sudo）', (await inputValue()) === 'man sudo ', await inputValue())
  for (let i = 0; i < 9; i++) await key('Backspace', 'Backspace', 8)
  ok('退格清空 man 输入', (await inputValue()) === '')
}

section('彩蛋与 exit（新会话）')
{
  await run('whoami', 700)
  ok('whoami → visitor', (await lastOutput()).trim() === 'visitor', await lastOutput())
  await run('sudo ls', 700)
  ok('sudo → 经典拒绝', (await lastOutput()).includes('not in the sudoers file'))
  await run('exit', 600)
  ok('exit：先给出「Connection to … closed.」', /Connection to .+ closed\./.test(await transcript()))
  await sleep(2400)
  const t = await transcript()
  ok('exit：片刻后自动重登（新的 Last login，且不是「首次登录」）', t.includes('Last login:') && !t.includes('首次登录'))
  ok('exit：旧会话被清掉（sudo 输出没了、只剩一条 Last login）', !t.includes('sudoers file') && (t.match(/Last login:/g) || []).length === 1)
  ok('exit：重新挂载 + 重跑 ls', /机群已挂载/.test(t) && /visitor@.+:~\$ ls/.test(t))
  ok('推送连接带 ?gzip（hub 1.4.0 起可选的压缩帧）', wsUrls.some((u) => u.includes('/api/ws?gzip')), wsUrls.slice(-2).join(' '))
}

section('map')
{
  await run('map')
  const out = await lastOutput()
  ok('图例（在线/离线/海岸线）', out.includes('在线') && out.includes('离线') && out.includes('海岸线'))
  ok('图例海岸线样例 = 象限方块（不再是「. 海岸线」）', out.includes('▞ 海岸线') && !out.includes('. 海岸线'))
  ok('落图统计行', /\d+ 台落图/.test(out))
  const geo = JSON.parse(await ev(`(() => {
    const map = [...document.querySelectorAll('.term > div')].filter((el) => el.innerText.includes('海岸线')).pop()
    if (!map) return JSON.stringify({ found: false })
    const art = map.querySelector('.art')
    const rows = art ? [...art.children] : []
    const text = rows.map((r) => r.textContent).join('')
    const coast = [...text].filter((c) => '▘▝▖▗▀▄▌▐▚▞▛▜▙▟█'.includes(c)).length
    const odd = [...text].filter((c) => c !== ' ' && c !== '●' && c !== '○' && !'▘▝▖▗▀▄▌▐▚▞▛▜▙▟█'.includes(c))
    return JSON.stringify({
      found: true, rows: rows.length, widths: rows.map((r) => r.innerText.length), coast,
      odd: odd.slice(0, 8), mk: map.querySelectorAll('.mk').length, dots: [...text].filter((c) => c === '.').length,
    })
  })()`))
  ok('地图块存在', geo.found === true)
  const lines = out.split('\n').length
  ok(`地图网格 = 24 行（实际 ${lines} 行文字）`, geo.rows === 24 && lines >= 24)
  ok('每行 96 格等宽', geo.widths.length > 0 && geo.widths.every((w) => w === 96), (geo.widths || []).filter((w) => w !== 96).join(','))
  ok(`海岸线格子够密（${geo.coast} 格）`, geo.coast >= 400)
  ok('海岸线只用象限方块（没有退回小点/横杠）', geo.odd.length === 0 && geo.dots === 0, geo.odd.join(''))
  ok(`有节点标记（${geo.mk} 枚）`, geo.mk >= 1)
}

section('help / 未知命令 / 补全 / 历史')
{
  await run('help')
  const out = await lastOutput()
  ok('命令表全列（含新增的 neofetch / man）', ['ls', 'cat', 'top', 'ping', 'charts', 'grep', 'map', 'status', 'neofetch', 'man', 'history', 'clear'].every((k) => out.includes(k)))
  const first = await ev(`document.querySelector('.lsrow[data-tty-node]')?.dataset.ttyNode ?? ''`)
  ok('示例命令用的是站里第一台机器的真名', out.includes(`cat ${first}`))
  await run('foo bar')
  const out2 = await lastOutput()
  ok('未知命令 → command not found', out2.includes('command not found'))
  // Tab 补全：ch → charts（唯一命中）
  await typeCmd('ch')
  await key('Tab', 'Tab', 9)
  ok('Tab 补全 ch → "charts "', (await inputValue()) === 'charts ', await inputValue())
  await key('Backspace', 'Backspace', 8)
  await key('Backspace', 'Backspace', 8)
  await key('Backspace', 'Backspace', 8)
  await key('Backspace', 'Backspace', 8)
  await key('Backspace', 'Backspace', 8)
  await key('Backspace', 'Backspace', 8)
  await key('Backspace', 'Backspace', 8)
  ok('退格清空输入', (await inputValue()) === '')
  // 多命中 → 列候选（'c' 命中 cat / charts / clear 三条；'ca' 只命中 cat，是唯一命中）
  await typeCmd('c')
  await key('Tab', 'Tab', 9)
  await sleep(300)
  const cand = await lastOutput()
  ok('Tab 多命中 → 候选行列出 cat / charts / clear', cand.includes('cat') && cand.includes('charts') && cand.includes('clear'), cand)
  ok('多命中时不改动输入', (await inputValue()) === 'c', await inputValue())
  await key('Backspace', 'Backspace', 8)
  await run('status', 800)
  await key('ArrowUp', 'ArrowUp', 38)
  ok('↑ 翻出上一条命令（status）', (await inputValue()) === 'status', await inputValue())
  await key('ArrowDown', 'ArrowDown', 40)
  ok('↓ 回到空输入', (await inputValue()) === '')
}

section('status / 状态栏')
{
  const t = await transcript()
  ok('status 输出（site/theme/nodes/stream/hub/visitor）', ['site', 'theme', 'nodes', 'stream', 'hub', 'visitor'].every((k) => t.includes(k)))
  const bar = await ev(`document.querySelector('.statusbar')?.innerText ?? ''`)
  ok('状态栏有 [tty] 与 0:shell*', bar.includes('[tty]') && bar.includes('0:shell*'))
  ok('状态栏有在线数 ↑ n/m', /↑ \d+\/\d+/.test(bar), bar)
  ok('状态栏有 Theme: tty', bar.includes('Theme: tty'))
  ok('状态栏时钟 HH:MM:SS', /\d\d:\d\d:\d\d/.test(bar))
  const clock1 = bar.match(/\d\d:\d\d:\d\d/)?.[0]
  await sleep(1600)
  const bar2 = await ev(`document.querySelector('.statusbar')?.innerText ?? ''`)
  const clock2 = bar2.match(/\d\d:\d\d:\d\d/)?.[0]
  ok('时钟在走', clock1 !== clock2, `${clock1} → ${clock2}`)
}

section('点节点名执行 cat')
{
  const before = (await transcript()).length
  await ev(`document.querySelector('.lsrow[data-tty-node] button.linkish')?.click()`)
  await sleep(1400)
  const t = await transcript()
  const name = await ev(`document.querySelector('.lsrow[data-tty-node]')?.dataset.ttyNode ?? ''`)
  ok('抄本变长', t.length > before)
  ok('末尾是这台机器的 cat 输出', t.includes(`cat ${name}`) && t.includes('uptime'))
}

section('Ctrl+L 清屏 / 直接开打')
{
  await key('l', 'KeyL', 76, 2)
  await sleep(400)
  const t = await transcript()
  ok('Ctrl+L 清空抄本（只剩提示行）', t.length < 200, `长度 ${t.length}`)
  ok('提示行还在', await ev(`!!document.querySelector('[data-slot=prompt]')`) === true)
  // 直接开打：失焦后敲字自动聚焦
  await ev(`document.querySelector('[data-slot=prompt] input').blur()`)
  await key('l', 'KeyL', 76) // 真键盘的 keydown（页面监听的是 keydown，不是 char 事件）
  await sleep(300)
  ok('没聚焦时敲字 → 自动聚焦并补进输入框', (await inputValue()).includes('l'), await inputValue())
  await key('Backspace', 'Backspace', 8)
}

section('几何与溢出')
{
  const overflow = await ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`)
  ok('无横向溢出', overflow === 0, `${overflow}px`)
  const gridBad = await ev(`(() => {
    const bad = []
    for (const el of document.querySelectorAll('.lsrow > *, .kv > *, .barcol > *')) {
      const d = el.scrollWidth - el.clientWidth
      if (d > 2 && getComputedStyle(el).overflow === 'visible') bad.push((el.textContent || '').slice(0, 20))
    }
    return JSON.stringify(bad)
  })()`)
  ok('网格格子无画外内容', gridBad === '[]', gridBad)
  ok('光标块可见（尺寸 > 2px）', await ev(`(() => { const c = document.querySelector('.cursor'); return !!c && c.getBoundingClientRect().width > 2 })()`) === true)
}

section('标题与控制台')
{
  // 站点名在 hub 设置里可能为空（测试 hub 就是空的）：那时标题保持占位 Monitor、不接管。
  const siteName = await ev(`fetch('/api/me').then((r) => r.json()).then((m) => m.site_name).catch(() => null)`)
  if (siteName) {
    ok('document.title 是站点名', (await ev(`document.title`)) === siteName, await ev(`document.title`))
    ok('标题接管标记 __titleOwned', (await ev(`window.__titleOwned === true`)) === true)
  } else {
    ok('站点名未设置 → 标题保持占位 Monitor', (await ev(`document.title`)) === 'Monitor', await ev(`document.title`))
    ok('站点名未设置 → 不接管标题', (await ev(`window.__titleOwned === undefined`)) === true)
  }
  ok('控制台无异常', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '))
}

console.log(`\n合计 ${pass} PASS / ${fail} FAIL`)
ws.close()
chrome.kill()
if (serve) serve.kill()
process.exit(fail ? 1 : 0)
