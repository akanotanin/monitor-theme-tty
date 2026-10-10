/**
 * 字符画零件：进度条 / 火花线 / 紧凑读数。
 *
 * 只做「数 → 字符」的映射，不上色（着色由渲染层按语义决定，见 tone）。
 * 用到的字符（█ ░ ▁▂▃▄▅▆▇）都是等宽字里真实存在的方块字符；正文里的对齐
 * 一律交给 CSS 网格，别在字符串里手动补空格（中日文是双宽，补不齐）。
 */

/** N 格进度条的填充/空白格数。 */
export function barCells(pct: number | null, width = 10): [number, number] {
  if (pct === null || !Number.isFinite(pct)) return [0, width]
  const clamped = Math.min(100, Math.max(0, pct))
  let filled = Math.round((clamped / 100) * width)
  // 有读数就至少亮一格：1% 画成全空条看着像「没读数」
  if (filled === 0 && clamped > 0) filled = 1
  return [filled, width - filled]
}

/** 读数档位：<60 正常、60~85 琥珀、≥85 红（htop 的读法，颜色只做语义）。 */
export function tone(pct: number | null): "ok" | "warn" | "hot" {
  if (pct === null || !Number.isFinite(pct)) return "ok"
  return pct >= 85 ? "hot" : pct >= 60 ? "warn" : "ok"
}

/** 八级火花线的字符表。 */
export const SPARKS = "▁▂▃▄▅▆▇█"

/**
 * 一串数值 → 火花线字符串。null 留空格（那一格没有采样）；超过 width 就等距抽样。
 * 按 **min~max 归一化**（不是 0~max）：延迟这种「一直有底噪」的读数，从 0 起画会是一条直线。
 */
export function spark(values: (number | null)[], width = 30): string {
  if (!values.length || width <= 0) return ""
  const picked: (number | null)[] = []
  if (values.length <= width) picked.push(...values)
  else for (let i = 0; i < width; i++) picked.push(values[Math.round((i * (values.length - 1)) / (width - 1))])
  const nums = picked.filter((v): v is number => v !== null && Number.isFinite(v))
  if (!nums.length) return " ".repeat(picked.length)
  const max = Math.max(...nums)
  const min = Math.min(...nums)
  const span = max - min || 1
  return picked
    .map((v) => (v === null || !Number.isFinite(v) ? " " : SPARKS[Math.min(7, Math.max(0, Math.round(((v - min) / span) * 7)))]))
    .join("")
}

/** 紧凑字节读数：874K / 87.3M / 1.2G（列表一行放得下）。 */
export function tiny(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "—"
  const abs = Math.abs(n)
  if (abs >= 1e12) return `${(n / 1e12).toFixed(1)}T`
  if (abs >= 1e9) return `${(n / 1e9).toFixed(1)}G`
  // 门槛前移到 999.5K：不然 999600 这种会被 K 档四舍五入成「1000K」（应该显示 1.0M）
  if (abs >= 999500) return `${(n / 1e6).toFixed(1)}M`
  if (abs >= 1e3) return `${Math.round(n / 1e3)}K`
  return String(Math.round(n))
}

/** 紧凑时长：225d / 18h / 43m。 */
export function tinyUptime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return "—"
  const d = Math.floor(seconds / 86400)
  if (d >= 1) return `${d}d`
  const h = Math.floor(seconds / 3600)
  if (h >= 1) return `${h}h`
  const m = Math.floor(seconds / 60)
  return m >= 1 ? `${m}m` : "<1m"
}
