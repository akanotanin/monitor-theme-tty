import type { Node } from "@/lib/api"

/**
 * `health` 的判定口径（纯函数，单测直接跑）。
 *
 * 只读 `/api/nodes` 已经给出的字段，不额外请求。阈值故意写得比界面上的
 * 琥珀/品红分档更宽一点：80% 是「该看一眼」，95% 才是「现在就要管」。
 * 离线按 hub 的时钟（last_seen_ago）算；老 hub 没有这个字段时才退回 last_seen。
 */
export type AlertKind = "offline" | "cpu" | "mem" | "disk" | "expiry" | "traffic"
export type AlertLevel = "critical" | "warning"

export type Alert = {
  kind: AlertKind
  level: AlertLevel
  node: Node
  /** offline: 秒；cpu/mem/disk/traffic: 百分比（traffic 为 0~100）；expiry: 剩余天数（可为负）。 */
  value: number
}

export type Health = {
  alerts: Alert[]
  critical: number
  warning: number
  /** 没有任何告警。 */
  ok: boolean
  offline: number
}

const LEVEL_ORDER: Record<AlertLevel, number> = { critical: 0, warning: 1 }
const KIND_ORDER: Record<AlertKind, number> = {
  offline: 0,
  cpu: 1,
  mem: 2,
  disk: 3,
  traffic: 4,
  expiry: 5,
}

function offlineSeconds(node: Pick<Node, "last_seen_ago" | "last_seen">, nowMs: number): number | null {
  if (typeof node.last_seen_ago === "number" && Number.isFinite(node.last_seen_ago)) return Math.max(0, node.last_seen_ago)
  if (node.last_seen > 0) return Math.max(0, Math.floor(nowMs / 1000) - node.last_seen)
  return null
}

function levelOf(pct: number, warn: number, critical: number): AlertLevel | null {
  if (pct >= critical) return "critical"
  if (pct >= warn) return "warning"
  return null
}

export function healthOf(nodes: Node[], nowMs = Date.now()): Health {
  const alerts: Alert[] = []
  let offline = 0

  for (const node of nodes) {
    if (!node.online) {
      offline++
      alerts.push({ kind: "offline", level: "critical", node, value: offlineSeconds(node, nowMs) ?? -1 })
      continue
    }
    const m = node.metrics
    if (m) {
      const cpu = m.cpu
      const cpuLevel = levelOf(cpu, 80, 95)
      if (cpuLevel) alerts.push({ kind: "cpu", level: cpuLevel, node, value: cpu })

      if (m.mem_total > 0) {
        const mem = (m.mem_used / m.mem_total) * 100
        const memLevel = levelOf(mem, 85, 95)
        if (memLevel) alerts.push({ kind: "mem", level: memLevel, node, value: mem })
      }
      if (m.disk_total > 0) {
        const disk = (m.disk_used / m.disk_total) * 100
        const diskLevel = levelOf(disk, 85, 95)
        if (diskLevel) alerts.push({ kind: "disk", level: diskLevel, node, value: disk })
      }
    }

    if (typeof node.expires_in === "number" && Number.isFinite(node.expires_in)) {
      const days = node.expires_in
      const level = days <= 7 ? "critical" : days <= 14 ? "warning" : null
      if (level) alerts.push({ kind: "expiry", level, node, value: days })
    }

    if (node.traffic_limit > 0) {
      const used = typeof node.month_used === "number" ? node.month_used : (node.month_rx || 0) + (node.month_tx || 0)
      const pct = (used / node.traffic_limit) * 100
      const level = levelOf(pct, 85, 95)
      if (level) alerts.push({ kind: "traffic", level, node, value: pct })
    }
  }

  alerts.sort((a, b) => {
    const level = LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]
    if (level !== 0) return level
    const kind = KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
    if (kind !== 0) return kind
    return a.node.name.localeCompare(b.node.name, "zh-CN")
  })

  const critical = alerts.filter((a) => a.level === "critical").length
  return { alerts, critical, warning: alerts.length - critical, ok: alerts.length === 0, offline }
}

export const HEALTH_META: Record<AlertKind, { label: string; hint: string }> = {
  offline: { label: "offline", hint: "离线" },
  cpu: { label: "cpu", hint: "CPU 高负载" },
  mem: { label: "mem", hint: "内存吃紧" },
  disk: { label: "disk", hint: "磁盘将满" },
  expiry: { label: "expiry", hint: "即将到期" },
  traffic: { label: "traffic", hint: "流量告警" },
}
