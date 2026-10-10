// map：世界地图栅格化的几何判据 + 节点标记的行为判据。运行方式同其它 *.test.ts（npm test）。
//
// 判据钉的都是「地图该有形状」这一层：海岸线连成线（没有一个掉队的孤立子像素）、
// 已知城市落在海岸线上、几片大洋是空的、标记每台一枚且不并入相邻段。
// 数值（子像素数 / 非空格子数）是当前世界数据的实测值，给的是**区间**——
// 它们不随实现漂移，只在世界数据被有意改动时才会动，动了就该来看一眼。
import { buildMap, COAST_ROWS, MAP_H, MAP_W, nodeGeo, QUAD } from "./map.ts"

let failed = 0
function eq(got: unknown, want: unknown, what: string) {
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)]
  if (a !== b) {
    failed++
    console.error(`✗ ${what}\n    得到 ${a}\n    期望 ${b}`)
  }
}
function ok(cond: boolean, what: string, extra = "") {
  if (!cond) {
    failed++
    console.error(`✗ ${what}${extra ? ` — ${extra}` : ""}`)
  }
}

// —— 几何：96×24 的字符格，行行等宽，字符只来自象限表
eq(COAST_ROWS.length, MAP_H, "海岸线 24 行")
ok(
  COAST_ROWS.every((r) => [...r].length === MAP_W),
  "每行 96 格",
  COAST_ROWS.map((r) => [...r].length).filter((n) => n !== MAP_W).join(","),
)
const allowed = new Set<string>([...QUAD, "●", "○"])
const stray = [...new Set([...COAST_ROWS.join("")])].filter((c) => !allowed.has(c))
eq(stray, [], "地图字符只在象限表内（没有退回字体的小点/破字）")

// —— 海岸线位图：把字符展开回 2×2 子像素，逐格检查「没有一个亮子像素是孤立的」
//    （Bresenham 补全的不变式；采样步长被改粗、或漏掉线段连接，这条会当场警报）
const bitsOf = (ch: string) => QUAD.indexOf(ch as (typeof QUAD)[number])
const SW = MAP_W * 2
const SH = MAP_H * 2
const bmp: number[] = new Array(SW * SH).fill(0)
for (let y = 0; y < MAP_H; y++) {
  const row = [...COAST_ROWS[y]]
  for (let x = 0; x < MAP_W; x++) {
    const bits = bitsOf(row[x])
    if (bits <= 0) continue
    bmp[2 * y * SW + 2 * x] = (bits >> 3) & 1
    bmp[2 * y * SW + 2 * x + 1] = (bits >> 2) & 1
    bmp[(2 * y + 1) * SW + 2 * x] = (bits >> 1) & 1
    bmp[(2 * y + 1) * SW + 2 * x + 1] = bits & 1
  }
}
let marked = 0
let isolated = 0
for (let y = 0; y < SH; y++) {
  for (let x = 0; x < SW; x++) {
    if (!bmp[y * SW + x]) continue
    marked++
    let nb = 0
    for (let dy = -1; dy <= 1 && !nb; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if ((dx || dy) && x + dx >= 0 && x + dx < SW && y + dy >= 0 && y + dy < SH && bmp[(y + dy) * SW + x + dx]) nb = 1
      }
    }
    if (!nb) isolated++
  }
}
eq(isolated, 0, "海岸线没有一个孤立子像素（线是连的）")
ok(marked >= 1200 && marked <= 2000, `岸线墨量在量级内（实测 ${marked} 个子像素）`)

// —— 已知落点（回归哨兵：城市该贴着海岸线、大洋肚子里是空的）
const near = (x: number, y: number) => {
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx
      const ny = y + dy
      if (nx >= 0 && nx < MAP_W && ny >= 0 && ny < MAP_H && COAST_ROWS[ny][nx] !== " ") return true
    }
  return false
}
const cell = (lon: number, lat: number): [number, number] => [
  Math.floor(((lon + 180) / 360) * MAP_W),
  Math.floor(((90 - lat) / 180) * MAP_H),
]
for (const [name, lon, lat] of [
  ["伦敦", -0.13, 51.51],
  ["东京", 139.69, 35.69],
  ["香港", 114.17, 22.32],
  ["新加坡", 103.82, 1.35],
  ["圣何塞", -121.89, 37.34],
  ["开普敦", 18.42, -33.92],
] as const) {
  const [x, y] = cell(lon, lat)
  ok(near(x, y), `${name}的格子贴着海岸线`, `cell=(${x},${y})`)
}
for (const [name, lon, lat] of [
  ["撒哈拉深处", 10, 25],
  ["大西洋中部", -30, 30],
  ["太平洋中部", -140, 0],
] as const) {
  const [x, y] = cell(lon, lat)
  eq(COAST_ROWS[y][x], " ", `${name}没有岸线（是海/内陆）`)
}

// —— 标记：每台一枚 ●/○，绝不并入相邻段；同格多台折叠为一枚（位置快照，总数看图头）
{
  const rows = buildMap([
    { name: "东京 01", country: "JP", online: true },
    { name: "测试 · 大阪", country: "", online: false },
    { name: "某台没国家", country: "ZZ", online: true },
  ])
  eq(rows.plotted, 2, "认不出位置的机器不计入落图（plotted=2）")
  const flat = rows.rows.map((runs) => runs.map((r) => r.text).join("")).join("\n").split("\n")
  const [tx, ty] = cell(139.6917, 35.6895)
  eq(flat[ty][tx], "●", "东京格是 ●")
  const [ox, oy] = cell(135.5023, 34.6937)
  eq(flat[oy][ox], "○", "大阪格是 ○（离线）")
  const mk = rows.rows
    .flat()
    .filter((r) => r.kind === "online" || r.kind === "offline")
    .map((r) => r.text)
  eq(mk.every((t) => [...t].length === 1), true, "每枚标记是独立的一段（相邻两枚不并段）")
  eq(mk.length, 2, "标记段数 = 落图台数")
}
{
  const a = buildMap([{ name: "东京 01", country: "JP", online: true }])
  const b = buildMap([{ name: "东京 01", country: "JP", online: true }])
  eq(JSON.stringify(a) === JSON.stringify(b), true, "同一输入两次构建结果一致")
}

// —— 落点解析：城市线索优先于国家
eq(nodeGeo("测试 · 法兰克福", "DE"), [8.6821, 50.1109], "城市线索（法兰克福）优先")
eq(nodeGeo("没有线索的名字", "HK"), [114.2, 22.3], "认不出城市时退到国家落点")
eq(nodeGeo("没有线索的名字", "ZZ"), null, "国家也不认识 → null（不上图）")

if (failed) {
  console.error(`\n${failed} 项不通过`)
  throw new Error("map 校验未通过")
}
console.log("map 校验通过")
