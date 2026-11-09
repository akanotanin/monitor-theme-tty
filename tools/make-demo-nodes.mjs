// 生成一份可复现的演示机群（48 台），用于本地预览与截图。
// 用法：node tools/make-demo-nodes.mjs > tools/demo_nodes.json
const CITIES = [
  ["东京", "JP", "亚太"], ["大阪", "JP", "亚太"], ["香港", "HK", "亚太"], ["新加坡", "SG", "亚太"],
  ["首尔", "KR", "亚太"], ["台北", "TW", "亚太"], ["曼谷", "TH", "亚太"], ["马尼拉", "PH", "亚太"],
  ["雅加达", "ID", "亚太"], ["悉尼", "AU", "亚太"], ["墨尔本", "AU", "亚太"], ["奥克兰", "NZ", "亚太"],
  ["孟买", "IN", "亚太"], ["班加罗尔", "IN", "亚太"], ["迪拜", "AE", "中东"],
  ["法兰克福", "DE", "欧洲"], ["阿姆斯特丹", "NL", "欧洲"], ["伦敦", "GB", "欧洲"], ["巴黎", "FR", "欧洲"],
  ["米兰", "IT", "欧洲"], ["马德里", "ES", "欧洲"], ["华沙", "PL", "欧洲"], ["斯德哥尔摩", "SE", "欧洲"],
  ["赫尔辛基", "FI", "欧洲"], ["苏黎世", "CH", "欧洲"], ["维也纳", "AT", "欧洲"], ["布拉格", "CZ", "欧洲"],
  ["布达佩斯", "HU", "欧洲"], ["索菲亚", "BG", "欧洲"],
  ["洛杉矶", "US", "北美"], ["圣何塞", "US", "北美"], ["西雅图", "US", "北美"], ["达拉斯", "US", "北美"],
  ["纽约", "US", "北美"], ["芝加哥", "US", "北美"], ["多伦多", "CA", "北美"], ["墨西哥城", "MX", "北美"],
  ["圣保罗", "BR", "南美"], ["布宜诺斯艾利斯", "AR", "南美"],
  ["莫斯科", "RU", "其他"], ["伊斯坦布尔", "TR", "其他"], ["特拉维夫", "IL", "其他"], ["开普敦", "ZA", "其他"],
  ["约翰内斯堡", "ZA", "其他"], ["里斯本", "PT", "欧洲"], ["都柏林", "IE", "欧洲"], ["哥本哈根", "DK", "欧洲"],
]
const CPUS = ["AMD EPYC 7763", "AMD Ryzen 9 5950X", "Intel Xeon Gold 6248", "Intel Xeon E5-2680 v4", "AMD EPYC 7B13", "Intel Core i9-13900K"]
const OS = ["Debian GNU/Linux 12 (bookworm)", "Ubuntu 24.04 LTS", "Alpine Linux 3.20", "Rocky Linux 9.4", "Arch Linux"]
const VIRT = ["kvm", "lxc", "vmware"]
const AGENTS = ["1.4.1", "1.4.0", "1.3.2"]
const REMARKS = ["", "", "", "KVM · 2C2G", "月付 · 含备份", "流量单向上行", "测试机"]
let seed = 20261109
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296
const pick = (a) => a[Math.floor(rnd() * a.length)]
const giB = (n) => Math.round(n * 1024 ** 3)

const nodes = []
for (let i = 0; i < 48; i++) {
  const [city, country, group] = CITIES[i % CITIES.length]
  const id = i + 1
  const suffix = String(Math.floor(i / CITIES.length) + 1).padStart(2, "0")
  const name = `${city} ${suffix}`
  const offline = [7, 20, 38, 44].includes(i)
  const cpu = [8, 12, 18, 23, 29, 35, 42, 48, 55, 63, 74, 88][Math.floor(rnd() * 12)]
  const memTotal = giB(pick([1, 1, 2, 2, 4, 8]))
  const memPct = [18, 25, 32, 40, 48, 55, 63, 70, 78, 86][Math.floor(rnd() * 10)]
  const swapTotal = rnd() > 0.35 ? giB(1) : 0
  const diskTotal = giB(pick([20, 40, 80, 160]))
  const diskPct = [14, 22, 30, 38, 46, 54, 62, 70, 79, 88][Math.floor(rnd() * 10)]
  const netRx = Math.round((0.2 + rnd() * 8) * 1024 * 1024)
  const netTx = Math.round((0.05 + rnd() * 2) * 1024 * 1024)
  const dayRx = Math.round((1 + rnd() * 40) * 1024 ** 3)
  const dayTx = Math.round((0.2 + rnd() * 12) * 1024 ** 3)
  const monthRx = Math.round((0.1 + rnd() * 2.2) * 1024 ** 4)
  const monthTx = Math.round((0.05 + rnd() * 1.2) * 1024 ** 4)
  const totalRx = Math.round((0.4 + rnd() * 8) * 1024 ** 4)
  const totalTx = Math.round((0.2 + rnd() * 4) * 1024 ** 4)
  const price = pick([0, 0, 29, 39, 59, 99, 5, 10])
  const currency = price === 5 || price === 10 ? (rnd() > 0.5 ? "USD" : "EUR") : "CNY"
  const expires = [3, 7, 12, 30, 90, 180][Math.floor(rnd() * 6)]
  const trafficLimit = rnd() > 0.35 ? giB(pick([1000, 2000, 4000])) : 0
  const metrics = offline ? null : {
    uptime: Math.round((3 + rnd() * 500) * 86400),
    cpu,
    load: [Number((cpu / 25).toFixed(2)), Number((cpu / 28).toFixed(2)), Number((cpu / 30).toFixed(2))],
    mem_total: memTotal,
    mem_used: Math.round((memTotal * memPct) / 100),
    swap_total: swapTotal,
    swap_used: swapTotal ? Math.round(swapTotal * (rnd() * 0.4)) : 0,
    disk_total: diskTotal,
    disk_used: Math.round((diskTotal * diskPct) / 100),
    net_rx: netRx,
    net_tx: netTx,
    total_rx: totalRx,
    total_tx: totalTx,
    month_rx: monthRx,
    month_tx: monthTx,
    tcp: Math.floor(rnd() * 220),
    udp: Math.floor(rnd() * 20),
    procs: Math.floor(60 + rnd() * 220),
  }
  nodes.push({
    id,
    name,
    sort: id,
    public: true,
    online: !offline,
    country,
    group,
    last_seen: 0,
    last_seen_ago: offline ? Math.round((1 + rnd() * 72) * 3600) : Math.round(rnd() * 4),
    metrics,
    os: pick(OS),
    kernel: pick(["6.1.0-23-amd64", "6.8.0-45-generic", "6.6.52", "5.15.0-119-generic"]),
    arch: "x86_64",
    virt: pick(VIRT),
    cpu_name: pick(CPUS),
    cpu_cores: pick([1, 2, 2, 4, 8]),
    mem_total: memTotal,
    swap_total: swapTotal,
    disk_total: diskTotal,
    agent_version: pick(AGENTS),
    price,
    currency,
    billing_cycle: price ? pick(["monthly", "monthly", "yearly", "quarterly"]) : "",
    expires_at: price ? new Date(Date.UTC(2026, 10, 9 + expires)).toISOString().slice(0, 10) : null,
    expires_in: price ? expires : null,
    traffic_limit: trafficLimit,
    traffic_mode: "sum",
    traffic_reset_day: 1,
    total_rx: totalRx,
    total_tx: totalTx,
    month_rx: monthRx,
    month_tx: monthTx,
    month_used: trafficLimit ? monthRx + monthTx : undefined,
    month_start: "2026-11-01",
    day_rx: dayRx,
    day_tx: dayTx,
    public_remark: pick(REMARKS) || undefined,
  })
}
// 把演示数据收一收：只留少量高读数，让表格与 health 都好看。
const online = nodes.filter((n) => n.online && n.metrics)
const hiCpu = online[9 % online.length]
const hiMem = online[12 % online.length]
const hiDisk = online[18 % online.length]
const hiTraffic = online[24 % online.length]
const hiExpiry = online[30 % online.length]
for (const n of online) {
  const m = n.metrics
  if (n !== hiCpu && m.cpu >= 80) {
    m.cpu = 30 + ((n.id * 7) % 42)
    m.load = [Number((m.cpu / 25).toFixed(2)), Number((m.cpu / 28).toFixed(2)), Number((m.cpu / 30).toFixed(2))]
  }
  if (n !== hiMem && m.mem_total > 0 && m.mem_used / m.mem_total >= 0.85) {
    m.mem_used = Math.round(m.mem_total * (0.36 + ((n.id * 5) % 24) / 100))
  }
  if (n !== hiDisk && m.disk_total > 0 && m.disk_used / m.disk_total >= 0.85) {
    m.disk_used = Math.round(m.disk_total * (0.34 + ((n.id * 3) % 26) / 100))
  }
  if (n !== hiTraffic && n.traffic_limit > 0 && (n.month_used ?? 0) > n.traffic_limit * 0.84) {
    n.traffic_limit = Math.round((n.month_used ?? 1) * 1.9)
  }
  if (n !== hiExpiry && typeof n.expires_in === "number" && n.expires_in < 30) {
    n.expires_in = 30 + (n.id % 60)
  }
}
if (hiCpu) { hiCpu.metrics.cpu = 94; hiCpu.metrics.load = [3.8, 3.4, 3.1] }
if (hiMem) hiMem.metrics.mem_used = Math.round(hiMem.metrics.mem_total * 0.94)
if (hiDisk) hiDisk.metrics.disk_used = Math.round(hiDisk.metrics.disk_total * 0.95)
if (hiTraffic) {
  hiTraffic.traffic_limit = 1000 * 1024 ** 3
  hiTraffic.month_rx = 880 * 1024 ** 3
  hiTraffic.month_tx = 120 * 1024 ** 3
  hiTraffic.month_used = hiTraffic.month_rx + hiTraffic.month_tx
}
if (hiExpiry) hiExpiry.expires_in = 3
process.stdout.write(JSON.stringify({ nodes }, null, 2) + "\n")
