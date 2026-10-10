/**
 * `map` 命令的世界地图渲染。
 *
 * 字符格是 96×24；每个字符格再切成 2×2 子像素，用象限方块字符（▘▝▖▗ / ▀▄▌▐ /
 * ▚▞ / ▛▜▙▟ / █）把海岸线画成连续细线 —— 实际分辨率 192×48，线条在 11px 字号下
 * 约 3×7px。能这么画的前提是字体自带方块字形、且**精确填满字身框**：JetBrains Mono
 * 的 █ 占满 0,600 × -300,1020，▀/▄ 恰好在正中 360 处对半切 —— 相邻字符纵向叠一点、
 * 横向两半对接，天然无缝（见 FONTS.md 的选型说明）。
 *
 * 为什么不用「每格一个点」：96 格宽画世界海岸线时点距 4° 上下，线是断的、大陆只剩
 * 一团散点（旧版实测墨量仅 0.7%）；子像素线把形状交回真实几何。BRESENHAM 补全保证
 * 任何一格都不落下 —— 断线处看着像数据缺块，实际是采样漏格。
 *
 * 海岸线位图只依赖静态世界数据 → 模块加载时栅格化一次；节点标记每次推送只叠字，
 * 不重算线。
 */
import { CITY_HINTS, COUNTRY_LL, WORLD_OUTLINES } from "./world.ts"

/** 字符格尺寸：96 列 × 24 行；24 行 × 2 子像素正好让整幅地图是 2:1（1 经度 = 1 纬度）。 */
export const MAP_W = 96
export const MAP_H = 24

const SUB_W = MAP_W * 2
const SUB_H = MAP_H * 2

/** 象限位 → 方块字符：位 8=左上、4=右上、2=左下、1=右下。导出给护栏用（断言只出现这 16 个字符）。 */
export const QUAD = [" ", "▗", "▖", "▄", "▝", "▐", "▞", "▟", "▘", "▚", "▌", "▙", "▀", "▜", "▛", "█"] as const

/** 静态海岸线：模块加载时栅格化一遍（子像素位图 → 字符行）。 */
export const COAST_ROWS: string[] = (() => {
  const bmp = new Uint8Array(SUB_W * SUB_H)
  const set = (x: number, y: number) => {
    if (x >= 0 && x < SUB_W && y >= 0 && y < SUB_H) bmp[y * SUB_W + x] = 1
  }
  // Bresenham：相邻采样点之间的每个子像素都点亮，斜线也不会漏格
  const line = (x0: number, y0: number, x1: number, y1: number) => {
    const dx = Math.abs(x1 - x0)
    const dy = Math.abs(y1 - y0)
    const sx = x0 < x1 ? 1 : -1
    const sy = y0 < y1 ? 1 : -1
    let err = dx - dy
    for (;;) {
      set(x0, y0)
      if (x0 === x1 && y0 === y1) return
      const e2 = err * 2
      if (e2 > -dy) {
        err -= dy
        x0 += sx
      }
      if (e2 < dx) {
        err += dx
        y0 += sy
      }
    }
  }
  const sub = (lon: number, lat: number): [number, number] => [
    Math.min(SUB_W - 1, Math.max(0, Math.round(((lon + 180) / 360) * SUB_W - 0.5))),
    Math.min(SUB_H - 1, Math.max(0, Math.round(((90 - lat) / 180) * SUB_H - 0.5))),
  ]
  for (const ring of WORLD_OUTLINES) {
    for (let i = 0; i < ring.length; i++) {
      const [lon1, lat1] = ring[i]
      const [lon2, lat2] = ring[(i + 1) % ring.length]
      // 跨日期变更线的段跳过：等距投影画不下（全表只有南极底边那一段）
      if (Math.abs(lon2 - lon1) > 180) continue
      // 采样步长约半个子像素；两点之间再用 Bresenham 补全
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(lon2 - lon1), Math.abs(lat2 - lat1)) / 0.94))
      let prev: [number, number] | null = null
      for (let s = 0; s <= steps; s++) {
        const p = sub(lon1 + ((lon2 - lon1) * s) / steps, lat1 + ((lat2 - lat1) * s) / steps)
        if (prev) line(prev[0], prev[1], p[0], p[1])
        else set(p[0], p[1])
        prev = p
      }
    }
  }
  const rows: string[] = []
  for (let y = 0; y < MAP_H; y++) {
    let row = ""
    for (let x = 0; x < MAP_W; x++) {
      const bits =
        (bmp[2 * y * SUB_W + 2 * x] << 3) |
        (bmp[2 * y * SUB_W + 2 * x + 1] << 2) |
        (bmp[(2 * y + 1) * SUB_W + 2 * x] << 1) |
        bmp[(2 * y + 1) * SUB_W + 2 * x + 1]
      row += QUAD[bits]
    }
    rows.push(row)
  }
  return rows
})()

export type MapKind = "none" | "coast" | "online" | "offline"

/** 一行里的一段同色文字；标记（●/○）永远是独立的一段，方便渲染层挂 .mk。 */
export type MapRun = { text: string; kind: MapKind }

/** 节点落点：先认名字里的城市线索，再退到国家落点（与地球共享同一张表）。 */
export function nodeGeo(name: string, country: string): [number, number] | null {
  for (const h of CITY_HINTS) if (h.match.test(name)) return h.ll
  return COUNTRY_LL[country] ?? null
}

/**
 * 叠上节点标记。同一格挤了多台（同城多台）时后画的覆盖先画的 —— 地图是「位置快照」，
 * 总数由图头那行说；不为此挪动任何一台机器的坐标（岔开会把点推进海里）。
 */
export function buildMap(nodes: { name: string; country: string; online: boolean }[]): {
  rows: MapRun[][]
  plotted: number
} {
  const chars = COAST_ROWS.map((row) => [...row])
  const kinds: MapKind[][] = COAST_ROWS.map((row) => [...row].map((ch) => (ch === " " ? "none" : "coast")))
  let plotted = 0
  for (const n of nodes) {
    const ll = nodeGeo(n.name, n.country)
    if (!ll) continue
    plotted++
    const x = Math.floor(((ll[0] + 180) / 360) * MAP_W)
    const y = Math.floor(((90 - ll[1]) / 180) * MAP_H)
    if (x < 0 || x >= MAP_W || y < 0 || y >= MAP_H) continue
    chars[y][x] = n.online ? "●" : "○"
    kinds[y][x] = n.online ? "online" : "offline"
  }
  const rows: MapRun[][] = []
  for (let y = 0; y < MAP_H; y++) {
    const runs: MapRun[] = []
    for (let x = 0; x < MAP_W; x++) {
      const kind = kinds[y][x]
      const ch = chars[y][x]
      const last = runs[runs.length - 1]
      // 标记永不并入相邻段：每台机器一枚独立的 .mk（护栏数得清）
      if (last && last.kind === kind && kind !== "online" && kind !== "offline") last.text += ch
      else runs.push({ text: ch, kind })
    }
    rows.push(runs)
  }
  return { rows, plotted }
}
