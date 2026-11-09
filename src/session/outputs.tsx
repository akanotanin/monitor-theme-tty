/**
 * 每一条命令的输出。
 *
 * 口径：
 *   · 输出跟着实时数据重渲染（节点推送每几秒一次）—— ls 的进度条、top 的读数都是活的；
 *   · 对齐交给 CSS 网格（.ls-grid / .kv / .probe-row），不在字符串里补空格：中文是双宽字；
 *   · 颜色只做语义：绿=输出/正常、青=节点/路径、品红=错误/离线、琥珀=数字/警告、
 *     蓝灰=注释/次要。可点的词（节点名、示例命令）用青色下划线，悬停给一层底色。
 */
import { useEffect, useMemo, useState, type ReactNode } from "react"

import { api, groupsOf, offlineSeconds, speedHistory, type Node } from "@/lib/api"
import { barCells, spark, tiny, tinyUptime, tone } from "@/lib/ascii"
import { bytes, cpuName, CYCLES, daysUntil, duration, money, osName, percent, rate, uptime } from "@/lib/format"
import { healthOf, HEALTH_META, type Alert } from "@/lib/health"
import { buildMap } from "@/lib/map"
import { cny, budgetOf } from "@/lib/money"
import { remarkChips } from "@/lib/notes"
import { searchNodes } from "@/lib/search"
import { fleetTotals, summarize } from "@/lib/summary"
import { THEME, THEME_VERSION, type Me } from "@/lib/meta"
import { COMMANDS, COMMAND_GROUPS, type Parsed } from "@/session/parse"

export type Ctx = {
  nodes: Node[]
  me: Me | null
  run: (cmd: string) => void
  error: string | null
  closed: boolean
  history: string[]
}

const toneCls = { ok: "text-green", warn: "text-amber", hot: "text-magenta" } as const

/** 进度条：填充格跟着读数档位变色，空格恒为暗色。 */
function Bar({ pct, w = 8, positive = false }: { pct: number | null; w?: number; positive?: boolean }) {
  const [filled, empty] = barCells(pct, w)
  return (
    <span className="bar" data-tone={positive ? "ok" : tone(pct)}>
      <span>{"█".repeat(filled)}</span>
      <span className="empty">{"░".repeat(empty)}</span>
    </span>
  )
}

function KV({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kv">
      <span>{label}</span>
      <span className="min-w-0">{children}</span>
    </div>
  )
}

function Usage({ text, hint }: { text: string; hint?: string }) {
  return (
    <div>
      <div className="text-magenta">{text}</div>
      {hint ? <div className="text-muted">{"# " + hint}</div> : null}
    </div>
  )
}

function findNode(nodes: Node[], q: string): Node | undefined {
  const lower = q.toLowerCase()
  return (
    nodes.find((n) => n.name === q) ??
    nodes.find((n) => n.name.toLowerCase() === lower) ??
    (() => {
      const r = searchNodes(nodes, q)
      return r.active && r.hit === 1 ? r.shown[0] : undefined
    })()
  )
}

/* ─────────────────────────── ls / grep ─────────────────────────── */

function LsRow({ node, run }: { node: Node; run: (c: string) => void }) {
  const m = node.metrics
  const live = node.online && m
  const cpu = live ? m.cpu : null
  const mem = live && m.mem_total > 0 ? percent(m.mem_used, m.mem_total) : null
  const dsk = live && m.disk_total > 0 ? percent(m.disk_used, m.disk_total) : null
  const up = live ? tinyUptime(m.uptime) : null
  const ago = node.online ? null : offlineSeconds(node)
  const off = ago === null ? null : tinyUptime(Math.max(1, ago))
  const pct = (v: number | null, digits = 0) =>
    v === null ? <span className="text-muted">—</span> : (
      <span className={toneCls[tone(v)]}>{v.toFixed(digits).padStart(digits ? 5 : 3)}%</span>
    )
  return (
    <div className="ls-grid ls-row" data-tty-node={node.name} data-online={node.online ? "1" : "0"}>
      <span className={node.online ? "text-green" : "text-magenta"} aria-label={node.online ? "在线" : "离线"}>
        {node.online ? "●" : "○"}
      </span>
      <button className="node-link" title={node.name} onClick={() => run(`cat ${node.name}`)}>
        {node.name}
      </button>
      <span className="text-muted col-cc">{node.country || "--"}</span>
      <span className="col-cpu whitespace-pre">{cpu === null ? pct(null) : <><Bar pct={cpu} /> {pct(cpu)}</>}</span>
      <span className="col-mem whitespace-pre">{mem === null ? pct(null) : <><Bar pct={mem} /> {pct(mem)}</>}</span>
      <span className="col-disk whitespace-pre">{dsk === null ? pct(null) : <><Bar pct={dsk} /> {pct(dsk)}</>}</span>
      <span className="col-up ls-up text-right" title={ago === null ? undefined : `最后上报 ${duration(ago)} 前`}>
        {up ?? (off === null ? "—" : `off ${off}`)}
      </span>
      <span className="col-net ls-net whitespace-pre">
        {live ? (
          <>
            <span className="text-muted">↓</span><span className="num">{tiny(m.net_rx)}</span>{" "}
            <span className="text-muted">↑</span><span className="num">{tiny(m.net_tx)}</span>
          </>
        ) : (
          <span className="text-muted">—</span>
        )}
      </span>
    </div>
  )
}

export function LsOutput({ ctx, filter, grep }: { ctx: Ctx; filter?: string; grep?: boolean }) {
  const { nodes } = ctx
  const res = filter ? searchNodes(nodes, filter) : null
  const shown = res ? res.shown : nodes
  const up = shown.filter((n) => n.online).length
  const groups = groupsOf(nodes)
  return (
    <div>
      <div className="ls-head">
        <span>
          {grep
            ? `# grep ${JSON.stringify(filter ?? "")} — ${shown.length} / ${nodes.length} matched`
            : res?.active
              ? `# ${shown.length} / ${nodes.length} matched`
              : `# ${nodes.length} nodes · ${up} up · ${nodes.length - up} down`}
        </span>
        <span className="text-muted">· click a name to cat</span>
        {groups.length > 0 && (
          <span className="ml-auto flex flex-wrap items-center gap-1">
            <button className="chip" data-active={!filter} onClick={() => ctx.run("ls")}>all</button>
            {groups.map((g) => (
              <button key={g} className="chip" data-active={filter === g} onClick={() => ctx.run(`ls ${g}`)}>
                {g}
              </button>
            ))}
          </span>
        )}
      </div>
      {shown.length === 0 ? (
        <div className="text-muted">{"# no nodes match — try a country, a group or part of a name"}</div>
      ) : (
        <div>
          <div className="ls-grid ls-head-row" aria-hidden="true">
            <span>st</span>
            <span>name</span>
            <span className="col-cc">loc</span>
            <span className="col-cpu">cpu</span>
            <span className="col-mem">mem</span>
            <span className="col-disk">disk</span>
            <span className="col-up text-right">up</span>
            <span className="col-net">net</span>
          </div>
          {shown.map((n) => (
            <LsRow key={n.id} node={n} run={ctx.run} />
          ))}
        </div>
      )}
      <div className="ls-foot">
        {"# "}
        <span className="kbd">ls 东京</span> 过滤 ·{" "}
        <span className="kbd">grep 日本</span> 搜索 · <span className="kbd">Tab</span> 补全
      </div>
    </div>
  )
}

/* ─────────────────────────── cat ─────────────────────────── */

export function CatOutput({ ctx, name }: { ctx: Ctx; name: string }) {
  const node = findNode(ctx.nodes, name)
  if (!node) {
    return (
      <div>
        <span className="text-magenta">cat: {name}: no such node</span>
        <div className="text-muted">{"# ls 看全部 · grep <词> 搜索 · Tab 补全节点名"}</div>
      </div>
    )
  }
  const m = node.metrics
  const live = node.online && m
  const cpu = live ? m.cpu : null
  const mem = live && m.mem_total > 0 ? percent(m.mem_used, m.mem_total) : null
  const dsk = live && m.disk_total > 0 ? percent(m.disk_used, m.disk_total) : null
  const swp = live && m.swap_total > 0 ? percent(m.swap_used, m.swap_total) : null
  const ago = node.online ? null : offlineSeconds(node)
  const chips = remarkChips(node)
  const remain = typeof node.expires_in === "number" ? node.expires_in : daysUntil(node.expires_at)
  const meta = [node.country, osName(node.os), node.virt, node.arch].filter(Boolean).join(" · ")
  const metric = (label: string, value: string, unit: string, pct: number | null, sub: string) => (
    <div className="metric-cell">
      <div className="metric-label">{label}</div>
      <div className="metric-value">
        {value}
        {unit ? <span className="unit">{unit}</span> : null}
      </div>
      <div className="metric-bar">{pct === null ? <span className="text-muted">░ ░ ░ ░ ░ ░ ░ ░</span> : <Bar pct={pct} w={12} />}</div>
      <div className="metric-sub">{sub}</div>
    </div>
  )
  return (
    <div className="detail">
      <div className="detail-head">
        <div className="detail-identity">
          <span className={node.online ? "text-green text-[15px]" : "text-magenta text-[15px]"} aria-hidden="true">
            {node.online ? "●" : "○"}
          </span>
          <div className="min-w-0">
            <div className="detail-title">{node.name}</div>
            <div className="detail-meta">
              {meta || "unknown host"} · <span className={node.online ? "text-green" : "text-magenta"}>{node.online ? "online" : "offline"}</span>
            </div>
          </div>
        </div>
        <div className="detail-actions">
          <button className="btn" onClick={() => ctx.run(`ping ${node.name}`)}>ping</button>
          <button className="btn" onClick={() => ctx.run(`charts ${node.name}`)}>charts</button>
        </div>
      </div>
      <div className="metric-grid">
        {metric(
          "cpu",
          cpu === null ? "—" : cpu.toFixed(1),
          cpu === null ? "" : "%",
          cpu,
          live ? `${cpuName(node.cpu_name)}${node.cpu_cores ? ` ×${node.cpu_cores}` : ""}` : "no live report",
        )}
        {metric(
          "memory",
          mem === null || !m ? "—" : bytes(m.mem_used).replace(/ (MB|GB|TB)$/, ""),
          mem === null || !m ? "" : ` ${bytes(m.mem_used).split(" ").pop()}`,
          mem,
          mem === null || !m ? "no live report" : `/ ${bytes(m.mem_total)}`,
        )}
        {metric(
          "disk",
          dsk === null || !m ? "—" : bytes(m.disk_used).replace(/ (MB|GB|TB)$/, ""),
          dsk === null || !m ? "" : ` ${bytes(m.disk_used).split(" ").pop()}`,
          dsk,
          dsk === null || !m ? "no live report" : `/ ${bytes(m.disk_total)}`,
        )}
      </div>
      <div className="detail-body">
        <div className="detail-cols">
          <div>
            <KV label="uptime">{live ? <>{uptime(m.uptime)} <span className="text-muted">· load {m.load.map((x) => x.toFixed(2)).join(" ")}</span></> : "—"}</KV>
            {!node.online && (
              <KV label="last">
                {ago === null ? <span className="text-muted">—</span> : <><span className="text-amber">{duration(ago)}</span><span className="text-muted"> 前</span></>}
              </KV>
            )}
            {live && swp !== null && (
              <KV label="swap"><span className="text-amber">{bytes(m.swap_used)}</span><span className="text-muted"> / {bytes(m.swap_total)} · {Math.round(swp)}%</span></KV>
            )}
            <KV label="net">
              {live ? <><span className="text-muted">↓</span> <span className="text-amber">{rate(m.net_rx)}</span>{"  "}<span className="text-muted">↑</span> <span className="text-amber">{rate(m.net_tx)}</span></> : "—"}
            </KV>
            <KV label="today"><span className="text-muted">↓</span> <span className="text-amber">{bytes(node.day_rx)}</span>{"  "}<span className="text-muted">↑</span> <span className="text-amber">{bytes(node.day_tx)}</span></KV>
            {node.price > 0 && (
              <KV label="price">
                <span className="text-amber">{money(node.price, node.currency)}</span>
                <span className="text-muted"> / {CYCLES[node.billing_cycle] ?? node.billing_cycle}</span>
                {remain !== null && <span className="text-muted"> · {remain > 0 ? `${remain} 天后到期` : "已到期"}</span>}
              </KV>
            )}
          </div>
          <div>
            <KV label="group">{node.group || <span className="text-muted">ungrouped</span>}</KV>
            <KV label="kernel">{node.kernel || <span className="text-muted">—</span>}</KV>
            <KV label="agent">{node.agent_version || <span className="text-muted">—</span>}</KV>
            <KV label="month"><span className="text-muted">↓</span> <span className="text-amber">{bytes(node.month_rx)}</span>{"  "}<span className="text-muted">↑</span> <span className="text-amber">{bytes(node.month_tx)}</span></KV>
          </div>
        </div>
        {chips.length > 0 && (
          <div className="remark">
            {"# 备注: "}
            {chips.map((c, i) => (
              <span key={i}>
                {i > 0 ? " · " : ""}
                {c.own ? <span className="private">[私] {c.text}</span> : c.text}
              </span>
            ))}
          </div>
        )}
        <div className="detail-foot">
          <span>{"# "}点按钮继续查看，或直接敲命令：</span>
          <button className="btn" onClick={() => ctx.run(`ping ${node.name}`)}>ping {node.name}</button>
          <button className="btn" onClick={() => ctx.run(`charts ${node.name}`)}>charts {node.name}</button>
        </div>
      </div>
    </div>
  )
}

/* ─────────────────────────── top ─────────────────────────── */

export function TopOutput({ ctx }: { ctx: Ctx }) {
  const fleet = summarize(ctx.nodes)
  const budget = budgetOf(ctx.nodes)
  const series = speedHistory.get(null) ?? []
  const rx = series.map((s) => s.rx)
  const sparkline = rx.length > 1 ? spark(rx, 26) : ""
  const busiest = ctx.nodes
    .filter((n) => n.online && n.metrics)
    .sort((a, b) => (b.metrics?.cpu ?? 0) - (a.metrics?.cpu ?? 0))
    .slice(0, 3)
  const down = fleet.total - fleet.online
  return (
    <div>
      <div className="ls-head">
        <span>{"# fleet overview · live"}</span>
        <span className="text-muted">· {fleet.total} nodes · {fleet.online} online</span>
      </div>
      <div className="stat-grid">
        <div className="stat-cell">
          <div className="stat-label">nodes</div>
          <div className="stat-value">{fleet.online}<span className="sub">/{fleet.total}</span></div>
          <div className="stat-sub">{down > 0 ? <span className="hot">{down} down</span> : "all online"}</div>
          <div className="metric-bar"><Bar pct={percent(fleet.online, fleet.total)} w={12} positive /></div>
        </div>
        <div className="stat-cell">
          <div className="stat-label">net</div>
          <div className="stat-value"><span className="text-muted">↓</span>{rate(fleet.netRx)} <span className="text-muted">↑</span>{rate(fleet.netTx)}</div>
          <div className="stat-spark">{sparkline || <span className="text-muted">sampling…</span>}</div>
        </div>
        <div className="stat-cell">
          <div className="stat-label">today</div>
          <div className="stat-value"><span className="text-muted">↓</span>{bytes(fleet.dayRx)} <span className="text-muted">↑</span>{bytes(fleet.dayTx)}</div>
          <div className="stat-sub">total {bytes(fleet.totalRx)} / {bytes(fleet.totalTx)}</div>
        </div>
        <div className="stat-cell">
          <div className="stat-label">budget</div>
          <div className="stat-value">{budget.monthly === null ? <span className="text-muted">—</span> : <>≈{cny(budget.monthly)}<span className="sub">/mo</span></>}</div>
          <div className="stat-sub">{budget.remaining === null ? "no billing data" : `≈${cny(budget.remaining)} left · ${budget.monthlyCount} billed`}</div>
        </div>
      </div>
      <div className="top-rows">
        <div className="text-muted text-[11px]">{"# busiest"}</div>
        {busiest.length === 0 ? (
          <div className="text-muted">{"# no live metrics yet"}</div>
        ) : (
          busiest.map((n) => {
            const m = n.metrics!
            const mem = m.mem_total > 0 ? percent(m.mem_used, m.mem_total) : null
            return (
              <div key={n.id} className="top-row">
                <button className="node-link" onClick={() => ctx.run(`cat ${n.name}`)}>{n.name}</button>
                <span className="whitespace-pre"><span className="text-muted">cpu </span><Bar pct={m.cpu} w={6} /> <span className={toneCls[tone(m.cpu)]}>{m.cpu.toFixed(1)}%</span></span>
                <span className="whitespace-pre"><span className="text-muted">mem </span>{mem === null ? <span className="text-muted">—</span> : <><Bar pct={mem} w={6} /> <span className={toneCls[tone(mem)]}>{Math.round(mem)}%</span></>}</span>
              </div>
            )
          })
        )}
      </div>
      <div className="ls-foot">{"# net sparkline is sampled by this browser; today/total come from the hub."}</div>
    </div>
  )
}

/* ─────────────────────────── ping / charts ─────────────────────────── */

type PingPoint = { task_id: number; ts: number; latency: number | null; band?: [number, number]; loss?: number }
type Probes = Record<string, string>
type Loss = Record<string, number>
/** hub 1.4.1 起历史行里多了 swap_used（桶内均值）；老 hub 没有，判空用。 */
type MetricsPoint = { ts: number; cpu: number; mem_used: number; disk_used: number; net_rx: number; net_tx: number; swap_used?: number }

function useMetrics(node: Node | undefined, series: "ping" | "metrics") {
  const [data, setData] = useState<{ metrics: MetricsPoint[]; ping: PingPoint[]; probes: Probes; loss?: Loss } | null>(null)
  const [err, setErr] = useState("")
  useEffect(() => {
    if (!node) return
    let active = true
    setData(null)
    setErr("")
    api<{ metrics: MetricsPoint[]; ping: PingPoint[]; probes: Probes; loss?: Loss }>(
      `/nodes/${node.id}/metrics?hours=24&points=120&series=${series}`,
    )
      .then((d) => { if (active) setData(d) })
      .catch((e: Error) => { if (active) setErr(e.message || "网络错误") })
    return () => { active = false }
  }, [node?.id, series])
  return { data, err }
}

function latencyTone(avg: number) {
  return avg >= 200 ? "text-magenta" : avg >= 100 ? "text-amber" : "text-green"
}

export function PingOutput({ ctx, name }: { ctx: Ctx; name: string }) {
  const node = findNode(ctx.nodes, name)
  const { data, err } = useMetrics(node, "ping")
  if (!node) {
    return <Usage text={`ping: ${name}: no such node`} hint="ls 看全部 · Tab 补全节点名" />
  }
  if (err) return <Usage text={`ping: fetch failed — ${err}`} hint="稍后再试，或换一台机器" />
  if (!data) return <div className="text-muted">{"# 正在取 24 小时的探测样本…"}</div>
  const ping = data.ping ?? []
  const ids = [...new Set(ping.map((p) => p.task_id))]
  if (!ids.length) return <div className="text-muted">{"# 这台机器 24 小时内没有探测样本（没配 ping 任务？）"}</div>
  return (
    <div>
      <div className="ls-head">
        <span>{"# ping " + node.name + " · last 24h"}</span>
        <span className="text-muted">· {ids.length} probes · min / avg / max</span>
      </div>
      {ids.map((id) => {
        const pts = ping.filter((p) => p.task_id === id).sort((a, b) => a.ts - b.ts)
        const values = pts.map((p) => p.latency)
        const nums = values.filter((v): v is number => v !== null && Number.isFinite(v))
        const label = data.probes?.[String(id)] ?? `probe-${id}`
        if (!nums.length) {
          return (
            <div key={id} className="probe-row">
              <span className="probe-name">{label}</span>
              <span className="probe-spark text-muted">no answer in 24h</span>
              <span className="probe-stats text-muted">—</span>
            </div>
          )
        }
        const min = Math.min(...nums)
        const max = Math.max(...nums)
        const avg = nums.reduce((a, b) => a + b, 0) / nums.length
        const loss = data.loss?.[String(id)]
        return (
          <div key={id} className="probe-row">
            <span className="probe-name" title={label}>{label}</span>
            <span className={`probe-spark ${latencyTone(avg)}`}>{spark(values, 56)}</span>
            <span className="probe-stats">
              min <span className="num">{min.toFixed(1)}</span> avg <span className="num">{avg.toFixed(1)}</span> max <span className="num">{max.toFixed(1)}</span> ms
              {loss !== undefined && loss > 0 && <span className="probe-loss"> · loss {loss.toFixed(1)}%</span>}
            </span>
          </div>
        )
      })}
      <div className="ls-foot">{"# 每一行按该线路自己的 min~max 拉伸；回答“稳不稳”，不是绝对值。"}</div>
    </div>
  )
}

export function ChartsOutput({ ctx, name }: { ctx: Ctx; name: string }) {
  const node = findNode(ctx.nodes, name)
  const { data, err } = useMetrics(node, "metrics")
  if (!node) {
    return <Usage text={`charts: ${name}: no such node`} hint="ls 看全部 · Tab 补全节点名" />
  }
  if (err) return <Usage text={`charts: fetch failed — ${err}`} hint="稍后再试" />
  if (!data) return <div className="text-muted">{"# 正在取 24 小时的资源样本…"}</div>
  const pts = [...(data.metrics ?? [])].sort((a, b) => a.ts - b.ts)
  if (!pts.length) return <div className="text-muted">{"# 这台机器 24 小时内没有资源样本"}</div>
  const memTotal = node.metrics?.mem_total ?? node.mem_total
  const swapTotal = node.metrics?.swap_total ?? node.swap_total
  const diskTotal = node.metrics?.disk_total ?? node.disk_total
  const hasSwapHistory = swapTotal > 0 && pts.some((p) => typeof p.swap_used === "number")
  const rows: { label: string; values: (number | null)[]; current: ReactNode }[] = [
    {
      label: "cpu",
      values: pts.map((p) => p.cpu),
      current: <><Bar pct={node.metrics?.cpu ?? null} /> <span className={toneCls[tone(node.metrics?.cpu ?? null)]}>{(node.metrics?.cpu ?? 0).toFixed(1)}%</span></>,
    },
    {
      label: "mem",
      values: pts.map((p) => (memTotal > 0 ? (p.mem_used / memTotal) * 100 : null)),
      current: <><Bar pct={node.metrics && memTotal > 0 ? percent(node.metrics.mem_used, memTotal) : null} /> <span className="text-muted">{node.metrics ? bytes(node.metrics.mem_used) + " / " + bytes(memTotal) : "—"}</span></>,
    },
    ...(hasSwapHistory ? [{
      label: "swap",
      values: pts.map((p) => (typeof p.swap_used === "number" ? (p.swap_used / swapTotal) * 100 : null)),
      current: <><Bar pct={node.metrics ? percent(node.metrics.swap_used, swapTotal) : null} /> <span className="text-muted">{node.metrics ? bytes(node.metrics.swap_used) + " / " + bytes(swapTotal) : "—"}</span></>,
    }] : []),
    {
      label: "disk",
      values: pts.map((p) => (diskTotal > 0 ? (p.disk_used / diskTotal) * 100 : null)),
      current: <><Bar pct={node.metrics && diskTotal > 0 ? percent(node.metrics.disk_used, diskTotal) : null} /> <span className="text-muted">{node.metrics ? bytes(node.metrics.disk_used) + " / " + bytes(diskTotal) : "—"}</span></>,
    },
    {
      label: "net rx",
      values: pts.map((p) => p.net_rx),
      current: <span className="text-amber">{rate(node.metrics?.net_rx ?? 0)}</span>,
    },
    {
      label: "net tx",
      values: pts.map((p) => p.net_tx),
      current: <span className="text-amber">{rate(node.metrics?.net_tx ?? 0)}</span>,
    },
  ]
  return (
    <div>
      <div className="ls-head">
        <span>{"# charts " + node.name + " · last 24h"}</span>
        <span className="text-muted">· {pts.length} buckets</span>
      </div>
      {rows.map((r) => (
        <div key={r.label} className="chart-row">
          <span className="chart-label">{r.label}</span>
          <span className="chart-spark">{spark(r.values, 56)}</span>
          <span className="chart-now">{r.current}</span>
        </div>
      ))}
      <div className="chart-axis"><span>-24h</span><span className="text-muted">·</span><span>now</span></div>
    </div>
  )
}

/* ─────────────────────────── map ─────────────────────────── */

export function MapOutput({ ctx }: { ctx: Ctx }) {
  const sig = useMemo(() => ctx.nodes.map((n) => `${n.id}${n.online ? "1" : "0"}`).join(""), [ctx.nodes])
  const { rows, plotted } = useMemo(() => buildMap(ctx.nodes), [sig]) // eslint-disable-line react-hooks/exhaustive-deps
  const up = ctx.nodes.filter((n) => n.online).length
  return (
    <div>
      <div className="ls-head">
        <span>{"# map — " + ctx.nodes.length + " nodes · " + up + " online · " + plotted + " plotted"}</span>
        <span className="text-muted">· equirectangular 96×24</span>
      </div>
      <div className="map-wrap">
        <div className="map-art" role="img" aria-label={`世界地图：${plotted} 台机器落图，${up} 台在线`}>
          {rows.map((runs, y) => (
            <div key={y}>
              {runs.map((r, i) => {
                if (r.kind === "coast") return <span key={i} className="coast">{r.text}</span>
                if (r.kind === "online") return <span key={i} className="online">{r.text}</span>
                if (r.kind === "offline") return <span key={i} className="offline">{r.text}</span>
                return <span key={i}>{r.text}</span>
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="map-legend">
        <span className="on">● online</span>
        <span className="off">○ offline</span>
        <span>▞ coastline</span>
        <span className="text-muted">· same cell = same city; the header count is the truth</span>
      </div>
    </div>
  )
}

/* ─────────────────────────── status / help / history ─────────────────────────── */

export function StatusOutput({ ctx }: { ctx: Ctx }) {
  const up = ctx.nodes.filter((n) => n.online).length
  const stream = ctx.closed ? (
    <span className="text-magenta">× closed（站点转私有？）</span>
  ) : ctx.error ? (
    <span className="text-amber">○ polling — {ctx.error}</span>
  ) : (
    <span className="text-green">● live · websocket</span>
  )
  return (
    <div className="panel">
      <div className="ls-head"><span>{"# session status"}</span><span className="text-muted">· pts/0 · read-only</span></div>
      <div className="status-grid">
        <div>
          <KV label="site">{ctx.me?.site_name || <span className="text-muted">（未设置）</span>}</KV>
          <KV label="theme"><span className="text-green">{THEME}</span><span className="text-muted"> v{THEME_VERSION} · ssh session</span></KV>
          <KV label="nodes"><span className="text-amber">{ctx.nodes.length}</span><span className="text-muted"> · {up} up · {ctx.nodes.length - up} down</span></KV>
          <KV label="visitor">{ctx.me?.authed ? "已登录（能看到私有备注）" : "匿名访客"}</KV>
        </div>
        <div>
          <KV label="stream">{stream}</KV>
          <KV label="history"><span className="text-amber">{ctx.me?.history_days ?? 7}</span><span className="text-muted"> days</span></KV>
          <KV label="commands"><span className="text-amber">{ctx.history.length}</span><span className="text-muted"> in this session</span></KV>
          <KV label="proto"><span className="text-muted">GET /api/nodes · GET /api/me</span></KV>
        </div>
      </div>
      <div className="ls-foot">{"# 画面没在动时先跑 status：stream 那行会告诉你数据是走着还是断了。"}</div>
    </div>
  )
}

function Example({ cmd, children, run }: { cmd: string; children: ReactNode; run: (c: string) => void }) {
  return (
    <button className="linkish" onClick={() => run(cmd)}>
      {children}
    </button>
  )
}

export function HelpOutput({ ctx }: { ctx: Ctx }) {
  const run = ctx.run
  const first = ctx.nodes[0]?.name ?? "node-01"
  return (
    <div>
      <div className="ls-head">
        <span>{"# available commands"}</span>
        <span className="text-muted">· click an example to run it</span>
      </div>
      {COMMAND_GROUPS.map((group) => {
        const list = group.names
          .map((name) => COMMANDS.find((c) => c.name === name))
          .filter((c): c is (typeof COMMANDS)[number] => !!c && !c.hidden)
        if (!list.length) return null
        return (
          <div key={group.label} className="help-group">
            <div className="help-head">{"# " + group.label}</div>
            {list.map((c) => {
              const ex = c.example?.(first)
              return (
                <div key={c.name} className="help-row">
                  <span className="help-usage">{c.usage}</span>
                  <span className="help-summary">
                    {c.summary}
                    {ex && (
                      <>
                        {" "}
                        <span className="help-example">
                          → <Example cmd={ex} run={run}>{ex}</Example>
                        </span>
                      </>
                    )}
                  </span>
                </div>
              )
            })}
          </div>
        )
      })}
      <div className="ls-foot">
        {"# keys: "}<span className="kbd">↑↓</span> history · <span className="kbd">Tab</span> complete · <span className="kbd">Ctrl+C</span> interrupt · <span className="kbd">Ctrl+L</span> clear · <span className="kbd">exit</span> reconnect
        <br />
        {"# 还有几条没列出来的彩蛋命令，Tab 补全里翻得到。"}
      </div>
    </div>
  )
}

export function HistoryOutput({ ctx }: { ctx: Ctx }) {
  if (!ctx.history.length) return <div className="text-muted">{"# no history yet"}</div>
  const list = [...ctx.history].reverse()
  return (
    <div>
      <div className="ls-head"><span>{"# history"}</span><span className="text-muted">· {list.length} entries</span></div>
      {list.map((h, i) => (
        <div key={i} className="whitespace-pre">
          <span className="text-muted">{String(i + 1).padStart(4)}  </span>
          <span className="text-green">{h}</span>
        </div>
      ))}
    </div>
  )
}

/* ─────────────────────────── neofetch / man / motd ─────────────────────────── */

function FetchLogo() {
  return (
    <pre className="fetch-logo text-muted" aria-hidden="true">
{`╭───────────╮
│ ● ● ●     │
│           │
│  `}<span className="text-green glow">{">_"}</span>{`       │
│           │
╰───────────╯`}
    </pre>
  )
}

export function NeofetchOutput({ ctx }: { ctx: Ctx }) {
  const fleet = summarize(ctx.nodes)
  const totals = fleetTotals(ctx.nodes)
  const budget = budgetOf(ctx.nodes)
  const offline = fleet.total - fleet.online
  const memPct = totals.memTotal > 0 ? percent(totals.memUsed, totals.memTotal) : null
  const dskPct = totals.diskTotal > 0 ? percent(totals.diskUsed, totals.diskTotal) : null
  const pairRead = (used: number, total: number, pct: number | null) =>
    total > 0 ? (
      <>
        <span className="text-amber">{bytes(used)}</span>
        <span className="text-muted"> / {bytes(total)}{pct === null ? "" : ` · ${Math.round(pct)}%`}</span>
      </>
    ) : (
      <span className="text-muted">—</span>
    )
  return (
    <div className="fetch">
      <FetchLogo />
      <div className="fetch-info">
        <div className="fetch-host glow">visitor@{ctx.me?.site_name || "tty"}</div>
        <div className="fetch-rule">──────────────</div>
        <div className="mt-1">
          <KV label="host"><span className="text-amber">{fleet.total}</span><span className="text-muted"> nodes · {fleet.online} up</span>{offline > 0 && <span className="text-magenta"> · {offline} down</span>}</KV>
          <KV label="memory">{pairRead(totals.memUsed, totals.memTotal, memPct)}</KV>
          {totals.swapTotal > 0 && <KV label="swap">{pairRead(totals.swapUsed, totals.swapTotal, percent(totals.swapUsed, totals.swapTotal))}</KV>}
          <KV label="disk">{pairRead(totals.diskUsed, totals.diskTotal, dskPct)}</KV>
          <KV label="net"><span className="text-muted">↓</span> <span className="text-amber">{rate(fleet.netRx)}</span>{"  "}<span className="text-muted">↑</span> <span className="text-amber">{rate(fleet.netTx)}</span><span className="text-muted"> (fleet)</span></KV>
          <KV label="uptime">
            {totals.longestUp ? (
              <><span className="text-muted">longest </span><span className="text-amber">{uptime(totals.longestUp.seconds)}</span><span className="text-muted"> · </span><button className="linkish" onClick={() => ctx.run(`cat ${totals.longestUp!.name}`)}>{totals.longestUp.name}</button></>
            ) : <span className="text-muted">—</span>}
          </KV>
          {budget.monthly !== null && (
            <KV label="budget"><span className="text-amber">≈{cny(budget.monthly)}</span><span className="text-muted">/mo · left </span><span className="text-amber">≈{budget.remaining === null ? "—" : cny(budget.remaining)}</span><span className="text-muted"> · {budget.monthlyCount} billed</span></KV>
          )}
          <KV label="theme"><span className="text-green">{THEME}</span><span className="text-muted"> v{THEME_VERSION} · ssh session</span></KV>
        </div>
        <div className="fetch-swatches">
          <span className="swatch"><span className="text-green">███</span> green</span>
          <span className="swatch"><span className="text-cyan">███</span> cyan</span>
          <span className="swatch"><span className="text-magenta">███</span> magenta</span>
          <span className="swatch"><span className="text-amber">███</span> amber</span>
          <span className="swatch"><span className="text-muted">███</span> muted</span>
        </div>
      </div>
    </div>
  )
}

export function ManOutput({ ctx, name }: { ctx: Ctx; name: string }) {
  const cmd = COMMANDS.find((c) => c.name === name.toLowerCase())
  if (!cmd) return <Usage text={`man: no manual entry for ${name}`} hint="man <命令> —— 命令名可以 Tab 补全" />
  const first = ctx.nodes[0]?.name ?? "node-01"
  const ex = cmd.example?.(first)
  return (
    <div>
      <div className="man-head">
        <span>{cmd.name.toUpperCase()}(1)</span>
        <span>tty manual</span>
        <span>TTY</span>
      </div>
      <div className="man-section">
        <h3>NAME</h3>
        <p><span className="text-green">{cmd.name}</span> — {cmd.summary}</p>
      </div>
      <div className="man-section">
        <h3>SYNOPSIS</h3>
        <div className="man-synopsis">{cmd.usage}</div>
      </div>
      <div className="man-section">
        <h3>DESCRIPTION</h3>
        {cmd.man.map((line, i) => <p key={i}>{line}</p>)}
      </div>
      {ex && (
        <div className="man-section">
          <h3>EXAMPLES</h3>
          <p><Example cmd={ex} run={ctx.run}>{ex}</Example></p>
        </div>
      )}
      <div className="man-section">
        <h3>SEE ALSO</h3>
        <div className="man-see">ls(1), cat(1), top(1), health(1), help(1)</div>
      </div>
    </div>
  )
}

/* ─────────────────────────── motd ─────────────────────────── */

const LOGO = [
  "████████╗████████╗██╗   ██╗",
  "╚══██╔══╝╚══██╔══╝╚██╗ ██╔╝",
  "   ██║      ██║   ╚████╔╝ ",
  "   ██║      ██║    ╚██╔╝  ",
  "   ╚═╝      ╚═╝     ╚═╝   ",
].join("\n")

export function MotdOutput({ ctx }: { ctx: Ctx }) {
  const fleet = summarize(ctx.nodes)
  const budget = budgetOf(ctx.nodes)
  const down = fleet.total - fleet.online
  const host = ctx.me?.site_name || "tty"
  const hints = [
    { cmd: "ls", label: `list ${fleet.total} nodes` },
    { cmd: "top", label: "fleet overview" },
    { cmd: "health", label: "run checks" },
    { cmd: "map", label: "world map" },
    { cmd: "neofetch", label: "site card" },
    { cmd: "help", label: "all commands" },
  ]
  return (
    <div className="motd">
      <div className="motd-main">
        <pre className="motd-logo" aria-hidden="true">{LOGO}</pre>
        <div className="motd-copy">
          <div className="motd-kicker">// MONITOR / TTY</div>
          <h1 className="motd-title">{host} <span className="ver">v{THEME_VERSION}</span></h1>
          <p className="motd-sub">一场只读的 ssh 会话 —— 机群、流量与预算都在这条提示符后面。</p>
          <div className="motd-meta">visitor@{host} · pts/0 · history {ctx.me?.history_days ?? 7}d</div>
        </div>
        <div className="motd-stats">
          <div className="motd-stat">
            <span className="label">nodes</span>
            <span className="value">{fleet.online}<span className="sub">/{fleet.total}</span></span>
          </div>
          <div className="motd-stat">
            <span className="label">status</span>
            <span className="value">{down > 0 ? <span className="hot">{down} down</span> : <span className="ok">all up</span>}</span>
          </div>
          <div className="motd-stat">
            <span className="label">net</span>
            <span className="value"><span className="text-muted">↓</span>{rate(fleet.netRx)} <span className="text-muted">↑</span>{rate(fleet.netTx)}</span>
          </div>
          <div className="motd-stat">
            <span className="label">budget</span>
            <span className="value">{budget.monthly === null ? <span className="muted">—</span> : <>≈{cny(budget.monthly)}<span className="sub">/mo</span></>}</span>
          </div>
        </div>
      </div>
      <div className="motd-hints">
        {hints.map((h) => (
          <button key={h.cmd} className="motd-hint" onClick={() => ctx.run(h.cmd)}>
            <span className="cmd-key">{h.cmd}</span>
            <span>{h.label}</span>
          </button>
        ))}
        <div className="motd-foot">
          {"# "}
          <span className="kbd">help</span> for the full set · <span className="kbd">↑↓</span> history · <span className="kbd">Tab</span> complete
        </div>
      </div>
    </div>
  )
}

/* ─────────────────────────── health ─────────────────────────── */

function alertDetail(a: Alert): ReactNode {
  switch (a.kind) {
    case "offline":
      return a.value < 0 ? "never reported" : `offline ${tinyUptime(Math.max(1, a.value))}`
    case "expiry":
      return a.value < 0 ? `expired ${Math.abs(a.value)}d ago` : a.value === 0 ? "expires today" : `${a.value}d to expiry`
    default:
      return `${a.value.toFixed(1)}%`
  }
}

export function HealthOutput({ ctx }: { ctx: Ctx }) {
  const health = healthOf(ctx.nodes)
  const up = ctx.nodes.filter((n) => n.online).length
  const kinds = (["offline", "cpu", "mem", "disk", "traffic", "expiry"] as const).filter((k) =>
    health.alerts.some((a) => a.kind === k),
  )
  return (
    <div>
      <div className="ls-head">
        <span>{"# health — " + health.alerts.length + " alerts"}</span>
        <span className="text-muted">· {up}/{ctx.nodes.length} online · {health.critical} critical · {health.warning} warning</span>
      </div>
      {health.ok ? (
        <div className="text-green">[ OK ] no alerts — 机群没有离线、高负载、到期或流量告警。</div>
      ) : (
        <>
          {kinds.map((kind) => {
            const list = health.alerts.filter((a) => a.kind === kind)
            return (
              <div key={kind} className="help-group">
                <div className="help-head">{"# " + HEALTH_META[kind].hint + " · " + list.length}</div>
                {list.map((a) => (
                  <div key={`${kind}-${a.node.id}`} className="alert-row">
                    <span className={a.level === "critical" ? "text-magenta" : "text-amber"} aria-hidden="true">
                      {a.level === "critical" ? "!" : "·"}
                    </span>
                    <button className="node-link" onClick={() => ctx.run(`cat ${a.node.name}`)}>{a.node.name}</button>
                    <span className={a.level === "critical" ? "text-magenta" : "text-amber"}>{alertDetail(a)}</span>
                  </div>
                ))}
              </div>
            )
          })}
          <div className="ls-foot">
            {"# thresholds: cpu 80/95 · mem 85/95 · disk 85/95 · traffic 85/95 · expiry 14/7 days"}
          </div>
        </>
      )}
    </div>
  )
}

/* ─────────────────────────── 彩蛋 ─────────────────────────── */

export function WhoamiOutput() {
  return <div className="text-green">visitor</div>
}

export function PwdOutput() {
  return <div className="text-green">/home/visitor</div>
}

export function UnameOutput({ host }: { host: string }) {
  return <div className="text-green">{`Linux ${host.replace(/\s+/g, "-")} 6.1.0-tty #1 SMP PREEMPT_DYNAMIC x86_64 GNU/Linux`}</div>
}

export function DateOutput() {
  return <div className="text-green">{new Date().toLocaleString("zh-CN", { hour12: false })}</div>
}

export function EchoOutput({ args }: { args: string[] }) {
  return <div className="text-green">{args.join(" ")}</div>
}

export function SshOutput({ host }: { host: string }) {
  return <div className="text-muted">{"visitor@" + host + ": 已经在这场会话里（pts/0）—— 敲 exit 才是离开。"}</div>
}

export function SudoOutput() {
  return (
    <div>
      <div className="text-magenta">visitor is not in the sudoers file. This incident will be reported.</div>
      <div className="text-muted">{"# 本站对访客是只读的 —— 看就好，改不了。"}</div>
    </div>
  )
}

/* ─────────────────────────── 总入口 ─────────────────────────── */

export function CommandOutput({ parsed, ctx }: { parsed: Parsed; ctx: Ctx }) {
  switch (parsed.name) {
    case "motd":
      return <MotdOutput ctx={ctx} />
    case "ls":
      return <LsOutput ctx={ctx} filter={parsed.args.join(" ") || undefined} />
    case "grep":
      return parsed.args.length ? <LsOutput ctx={ctx} filter={parsed.args.join(" ")} grep /> : <Usage text="grep: missing pattern" hint="用法: grep <词>（例: grep 东京）" />
    case "cat":
      return parsed.args.length ? <CatOutput ctx={ctx} name={parsed.args.join(" ")} /> : <Usage text="cat: missing node" hint="用法: cat <节点>（Tab 可以补全）" />
    case "top":
      return <TopOutput ctx={ctx} />
    case "health":
      return <HealthOutput ctx={ctx} />
    case "ping":
      return parsed.args.length ? <PingOutput ctx={ctx} name={parsed.args.join(" ")} /> : <Usage text="ping: missing node" hint="用法: ping <节点>" />
    case "charts":
      return parsed.args.length ? <ChartsOutput ctx={ctx} name={parsed.args.join(" ")} /> : <Usage text="charts: missing node" hint="用法: charts <节点>" />
    case "map":
      return <MapOutput ctx={ctx} />
    case "status":
      return <StatusOutput ctx={ctx} />
    case "neofetch":
      return <NeofetchOutput ctx={ctx} />
    case "man":
      return parsed.args.length ? <ManOutput ctx={ctx} name={parsed.args.join(" ")} /> : <Usage text="man: missing command" hint="用法: man <命令>（例: man cat）" />
    case "help":
      return parsed.args.length ? <ManOutput ctx={ctx} name={parsed.args.join(" ")} /> : <HelpOutput ctx={ctx} />
    case "whoami":
      return <WhoamiOutput />
    case "pwd":
      return <PwdOutput />
    case "uname":
      return <UnameOutput host={ctx.me?.site_name || "tty"} />
    case "date":
      return <DateOutput />
    case "echo":
      return <EchoOutput args={parsed.args} />
    case "ssh":
      return <SshOutput host={ctx.me?.site_name || "tty"} />
    case "sudo":
      return <SudoOutput />
    case "history":
      return <HistoryOutput ctx={ctx} />
    case "exit":
    case "logout":
    case "clear":
      return null
    default:
      return (
        <div>
          <span className="text-magenta">tty: {parsed.raw}: command not found</span>
          <div className="text-muted">{"# 输入 help 看可用命令。"}</div>
        </div>
      )
  }
}
