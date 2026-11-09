import assert from "node:assert/strict"

import { healthOf } from "./health.ts"
import type { Node } from "./api.ts"

const GIB = 1024 ** 3

function node(over: Partial<Omit<Node, "metrics">> & { metrics?: Partial<NonNullable<Node["metrics"]>> | null } = {}): Node {
  const metrics = {
    uptime: 86400,
    cpu: 20,
    load: [0.1, 0.1, 0.1] as [number, number, number],
    mem_total: 2 * GIB,
    mem_used: 1 * GIB,
    swap_total: 0,
    swap_used: 0,
    disk_total: 40 * GIB,
    disk_used: 10 * GIB,
    net_rx: 1024,
    net_tx: 1024,
    total_rx: 0,
    total_tx: 0,
    month_rx: 0,
    month_tx: 0,
    tcp: 1,
    udp: 1,
    procs: 10,
    ...(over.metrics ?? {}),
  }
  return {
    id: 1,
    name: "node-01",
    sort: 1,
    public: true,
    online: true,
    country: "JP",
    group: "asia",
    last_seen: 0,
    last_seen_ago: 1,
    os: "Debian",
    kernel: "6.1",
    arch: "x86_64",
    virt: "kvm",
    cpu_name: "CPU",
    cpu_cores: 2,
    mem_total: 2 * GIB,
    swap_total: 0,
    disk_total: 40 * GIB,
    agent_version: "1.4.1",
    price: 0,
    currency: "CNY",
    billing_cycle: "monthly",
    expires_at: null,
    expires_in: null,
    traffic_limit: 0,
    traffic_mode: "sum",
    traffic_reset_day: 1,
    total_rx: 0,
    total_tx: 0,
    month_rx: 0,
    month_tx: 0,
    day_rx: 0,
    day_tx: 0,
    ...over,
    metrics,
  } as Node
}

// 全绿：没有任何告警。
{
  const h = healthOf([node()])
  assert.equal(h.ok, true)
  assert.equal(h.alerts.length, 0)
}

// 离线是 critical；last_seen_ago 缺失时按 last_seen 与 now 的差算。
{
  const h = healthOf([
    node({ name: "off-1", online: false, metrics: null, last_seen_ago: 7200 }),
    node({ name: "off-2", online: false, metrics: null, last_seen_ago: undefined, last_seen: 1_000_000 }),
  ], 1_003_600_000)
  assert.equal(h.offline, 2)
  assert.equal(h.critical, 2)
  assert.equal(h.alerts[0].value, 7200)
  assert.equal(h.alerts[1].value, 3600)
}

// CPU 80 警告、95 严重；内存 / 磁盘用 85 / 95。
{
  const h = healthOf([
    node({ name: "cpu-warn", metrics: { cpu: 80 } }),
    node({ name: "cpu-hot", metrics: { cpu: 95 } }),
    node({ name: "mem-hot", metrics: { mem_used: 1.9 * GIB, mem_total: 2 * GIB } }),
    node({ name: "disk-warn", metrics: { disk_used: 34 * GIB, disk_total: 40 * GIB } }),
  ])
  assert.deepEqual(
    h.alerts.map((a) => `${a.node.name}:${a.kind}:${a.level}`),
    ["cpu-hot:cpu:critical", "mem-hot:mem:critical", "cpu-warn:cpu:warning", "disk-warn:disk:warning"],
  )
}

// 到期：7 天内 critical、14 天内 warning、更远不算。
{
  const h = healthOf([
    node({ name: "d7", expires_in: 7 }),
    node({ name: "d14", expires_in: 14 }),
    node({ name: "d30", expires_in: 30 }),
  ])
  assert.deepEqual(h.alerts.map((a) => `${a.node.name}:${a.level}`), ["d7:critical", "d14:warning"])
}

// 流量：优先 month_used；老 hub 没有 month_used 时退回 month_rx + month_tx。
{
  const h = healthOf([
    node({ name: "used", traffic_limit: 100 * GIB, month_used: 95 * GIB }),
    node({ name: "fallback", traffic_limit: 100 * GIB, month_used: undefined, month_rx: 40 * GIB, month_tx: 45 * GIB }),
  ])
  assert.deepEqual(h.alerts.map((a) => `${a.node.name}:${a.kind}:${a.level}`), ["used:traffic:critical", "fallback:traffic:warning"])
}

// 结果按「严重程度 → 类型 → 名字」排序，critical 总在前面。
{
  const h = healthOf([
    node({ name: "z-off", online: false, metrics: null, last_seen_ago: 10 }),
    node({ name: "a-cpu", metrics: { cpu: 82 } }),
    node({ name: "b-mem", metrics: { mem_used: 1.8 * GIB, mem_total: 2 * GIB } }),
  ])
  assert.equal(h.alerts[0].node.name, "z-off")
  assert.equal(h.alerts[1].node.name, "a-cpu")
  assert.equal(h.alerts[2].node.name, "b-mem")
  assert.equal(h.critical, 1)
  assert.equal(h.warning, 2)
}

console.log("health 巡检口径：全部通过")
