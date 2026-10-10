/**
 * 每一条命令的输出渲染。
 *
 * 口径：
 *   · 所有输出都**跟着实时数据重渲染**（节点推送每几秒一次）——「top」里的数字、
 *     「ls」里的进度条都是活的，跟真终端里跑着的程序一样；
 *   · 对齐一律交给 CSS 网格（.lsrow / .kv），**不要在字符串里补空格** —— 中文是
 *     双宽字，字符数补不齐视觉宽度；
 *   · 颜色只做语义：绿=正常、琥珀=数字/偏高、红=错误/离线；可点的词（节点名、
 *     示例命令）用下划线 + 悬停反相。
 */
import { useEffect, useMemo, useState, type ReactNode } from "react"

import { api, speedHistory, type Node } from "@/lib/api"
import { barCells, spark, tiny, tinyUptime, tone } from "@/lib/ascii"
import { bytes, CYCLES, daysUntil, money, percent, rate, uptime } from "@/lib/format"
import { cny, budgetOf } from "@/lib/money"
import { remarkChips } from "@/lib/notes"
import { searchNodes } from "@/lib/search"
import { summarize } from "@/lib/summary"
import { CITY_HINTS, COUNTRY_LL, WORLD_OUTLINES } from "@/lib/world"
import { THEME, THEME_VERSION, type Me } from "@/lib/meta"
import type { Parsed } from "@/session/parse"

export type Ctx = {
  nodes: Node[]
  me: Me | null
  run: (cmd: string) => void
  error: string | null
  closed: boolean
  history: string[]
}

const toneCls = { ok: "text-phos", warn: "text-amber", hot: "text-red" } as const

/** 提示符（回显行与输入行共用）。 */
export function PromptText({ host }: { host: string }) {
  return (
    <span>
      <span className="text-phos glow">visitor@{host}</span>
      <span className="text-dim">:~$</span>{" "}
    </span>
  )
}

/** 进度条：填充格跟着读数档位变色，空格恒为暗色。 */
function Bar({ pct, w = 10 }: { pct: number | null; w?: number }) {
  const [filled, empty] = barCells(pct, w)
  return (
    <span className="whitespace-pre">
      <span className={toneCls[tone(pct)]}>{"█".repeat(filled)}</span>
      <span className="text-dim">{"░".repeat(empty)}</span>
    </span>
  )
}

/** 键值行（cat / top / status 共用）。 */
function KV({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kv">
      <span className="text-dim">{label}</span>
      <span className="min-w-0">{children}</span>
    </div>
  )
}

function Usage({ text, hint }: { text: string; hint?: string }) {
  return (
    <div>
      <span className="text-red">{text}</span>
      {hint ? <div className="text-dim">{"# " + hint}</div> : null}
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
  return (
    <div className="lsrow" data-tty-node={node.name} data-online={node.online ? "1" : "0"}>
      <span className={node.online ? "text-phos" : "text-red"}>{node.online ? "●" : "○"}</span>
      <button className="linkish min-w-0 truncate text-left" title={node.name} onClick={() => run(`cat ${node.name}`)}>
        {node.name}
      </button>
      <span className="text-dim">{node.country || "--"}</span>
      <span className="whitespace-pre">
        {cpu === null ? <span className="text-dim">{"—".padEnd(10 + 5)}</span> : <><Bar pct={cpu} /> <span className={toneCls[tone(cpu)]}>{String(Math.round(cpu)).padStart(3)}%</span></>}
      </span>
      <span className="whitespace-pre">
        {mem === null ? <span className="text-dim">{"—".padEnd(10 + 5)}</span> : <><Bar pct={mem} /> <span className={toneCls[tone(mem)]}>{String(Math.round(mem)).padStart(3)}%</span></>}
      </span>
      <span className="whitespace-pre">
        {dsk === null ? <span className="text-dim">{"—".padEnd(10 + 4)}</span> : <><Bar pct={dsk} /> <span className={toneCls[tone(dsk)]}>{String(Math.round(dsk)).padStart(3)}%</span></>}
      </span>
      <span className="whitespace-pre text-right text-dim">{up ?? "—"}</span>
      <span className="whitespace-pre">
        {live ? (
          <>
            <span className="text-dim">↓</span><span className="text-amber">{tiny(m.net_rx)}</span>
            {" "}
            <span className="text-dim">↑</span><span className="text-amber">{tiny(m.net_tx)}</span>
          </>
        ) : (
          <span className="text-dim">—</span>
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
  return (
    <div>
      <div className="text-dim">
        {grep
          ? `# grep ${JSON.stringify(filter ?? "")} — ${shown.length} / ${nodes.length} 台命中`
          : res?.active
            ? `# ${shown.length} / ${nodes.length} 台命中`
            : `total ${nodes.length} · ${up} up · ${nodes.length - up} down`}
      </div>
      {shown.length === 0 ? (
        <div className="text-dim">{"# 没有匹配的节点"}</div>
      ) : (
        <div className="mt-1">
          {/* 列头（ps 风格、暗色小写）：没有它，三根进度条各是什么只能靠猜 */}
          <div className="lsrow text-dim" aria-hidden="true">
            <span>st</span>
            <span>name</span>
            <span>cc</span>
            <span>cpu</span>
            <span>mem</span>
            <span>disk</span>
            <span className="text-right">up</span>
            <span>net</span>
          </div>
          {shown.map((n) => (
            <LsRow key={n.id} node={n} run={ctx.run} />
          ))}
        </div>
      )}
    </div>
  )
}

/* ─────────────────────────── cat ─────────────────────────── */

export function CatOutput({ ctx, name }: { ctx: Ctx; name: string }) {
  const node = findNode(ctx.nodes, name)
  if (!node) {
    return (
      <div>
        <span className="text-red">cat: {name}: 没有这台机器</span>
        <div className="text-dim">{"# ls 看全部 · grep <词> 搜索 · Tab 补全节点名"}</div>
      </div>
    )
  }
  const m = node.metrics
  const live = node.online && m
  const cpu = live ? m.cpu : null
  const mem = live && m.mem_total > 0 ? percent(m.mem_used, m.mem_total) : null
  const dsk = live && m.disk_total > 0 ? percent(m.disk_used, m.disk_total) : null
  const chips = remarkChips(node)
  const remain = daysUntil(node.expires_at)
  return (
    <div>
      <div>
        <span className="text-phos glow">{node.name}</span>{" "}
        <span className="text-dim">
          {[node.country, node.os, node.virt, node.arch].filter(Boolean).join(" · ")}
        </span>{" "}
        {node.online ? <span className="text-phos">[在线]</span> : <span className="text-red">[离线]</span>}
      </div>
      <div className="hr">{"─".repeat(42)}</div>
      <div className="mt-1">
        <KV label="uptime">{live ? <>{uptime(m.uptime)} <span className="text-dim">· load {m.load.map((x) => x.toFixed(2)).join(" ")}</span></> : "—"}</KV>
        <KV label="cpu">
          {cpu === null ? (
            <span className="text-dim">—</span>
          ) : (
            <span className="barcol">
              <span className="min-w-0 truncate text-dim">
                {node.cpu_name}
                {node.cpu_cores ? ` × ${node.cpu_cores}` : ""}
              </span>
              <span className="whitespace-pre">
                <Bar pct={cpu} /> <span className={toneCls[tone(cpu)]}>{cpu.toFixed(1)}%</span>
              </span>
            </span>
          )}
        </KV>
        <KV label="memory">
          {live ? (
            <span className="barcol">
              <span>
                <span className="text-amber">{bytes(m.mem_used)}</span>
                <span className="text-dim"> / {bytes(m.mem_total)}</span>
              </span>
              <span className="whitespace-pre">
                <Bar pct={mem} /> <span className={toneCls[tone(mem)]}>{mem === null ? "" : Math.round(mem) + "%"}</span>
              </span>
            </span>
          ) : (
            "—"
          )}
        </KV>
        <KV label="disk">
          {live ? (
            <span className="barcol">
              <span>
                <span className="text-amber">{bytes(m.disk_used)}</span>
                <span className="text-dim"> / {bytes(m.disk_total)}</span>
              </span>
              <span className="whitespace-pre">
                <Bar pct={dsk} /> <span className={toneCls[tone(dsk)]}>{dsk === null ? "" : Math.round(dsk) + "%"}</span>
              </span>
            </span>
          ) : (
            "—"
          )}
        </KV>
        <KV label="net">
          {live ? <><span className="text-dim">↓</span> <span className="text-amber">{rate(m.net_rx)}</span>{"  "}<span className="text-dim">↑</span> <span className="text-amber">{rate(m.net_tx)}</span></> : "—"}
        </KV>
        <KV label="today">
          <span className="text-dim">↓</span> <span className="text-amber">{bytes(node.day_rx)}</span>{"  "}
          <span className="text-dim">↑</span> <span className="text-amber">{bytes(node.day_tx)}</span>
        </KV>
        {node.price > 0 && (
          <KV label="price">
            <span className="text-amber">{money(node.price, node.currency)}</span>
            <span className="text-dim"> / {CYCLES[node.billing_cycle] ?? node.billing_cycle}</span>
            {remain !== null && <span className="text-dim"> · 剩余 {remain} 天</span>}
          </KV>
        )}
      </div>
      {chips.length > 0 && (
        <div className="text-dim">
          {"# 备注: "}
          {chips.map((c, i) => (
            <span key={i}>
              {i > 0 ? " · " : ""}
              {c.own ? <span className="text-amber">[私] {c.text}</span> : c.text}
            </span>
          ))}
        </div>
      )}
      <div className="text-dim">
        {"# "}
        <button className="linkish" onClick={() => ctx.run(`ping ${node.name}`)}>ping {node.name}</button>
        {" 看延迟 · "}
        <button className="linkish" onClick={() => ctx.run(`charts ${node.name}`)}>charts {node.name}</button>
        {" 看资源走势"}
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
  return (
    <div>
      <div className="text-dim">{"# 机群概览（实时）"}</div>
      <div className="mt-1">
        <KV label="nodes">
          <span className="text-amber">{fleet.online}</span>
          <span className="text-dim"> / {fleet.total} up</span>
          {fleet.total - fleet.online > 0 && <span className="text-red"> · {fleet.total - fleet.online} down</span>}
        </KV>
        <KV label="busiest">
          {fleet.busiest ? (
            <>
              <button className="linkish" onClick={() => ctx.run(`cat ${fleet.busiest!.name}`)}>{fleet.busiest.name}</button>
              <span className="text-dim"> · cpu </span>
              <span className={toneCls[tone(fleet.busiest.cpu)]}>{fleet.busiest.cpu.toFixed(1)}%</span>
            </>
          ) : (
            <span className="text-dim">—</span>
          )}
        </KV>
        <KV label="net">
          <span className="text-dim">↓</span> <span className="text-amber">{rate(fleet.netRx)}</span>{"  "}
          <span className="text-dim">↑</span> <span className="text-amber">{rate(fleet.netTx)}</span>
        </KV>
        <KV label="">
          <span className="art text-dim">{spark(rx, 44) || "（攒点中…）"}</span>
        </KV>
        <KV label="today">
          <span className="text-dim">↓</span> <span className="text-amber">{bytes(fleet.dayRx)}</span>{"  "}
          <span className="text-dim">↑</span> <span className="text-amber">{bytes(fleet.dayTx)}</span>
        </KV>
        <KV label="total">
          <span className="text-dim">↓</span> <span className="text-amber">{bytes(fleet.totalRx)}</span>{"  "}
          <span className="text-dim">↑</span> <span className="text-amber">{bytes(fleet.totalTx)}</span>
        </KV>
        <KV label="budget">
          {budget.monthly === null ? (
            <span className="text-dim">—</span>
          ) : (
            <>
              <span className="text-amber">≈{cny(budget.monthly)}</span>
              <span className="text-dim">/月 · 剩余 </span>
              <span className="text-amber">≈{budget.remaining === null ? "—" : cny(budget.remaining)}</span>
              <span className="text-dim"> · {budget.monthlyCount} 台计费</span>
            </>
          )}
        </KV>
      </div>
    </div>
  )
}

/* ─────────────────────────── ping / charts ─────────────────────────── */

type PingPoint = { task_id: number; ts: number; latency: number | null; band?: [number, number]; loss?: number }
type Probes = Record<string, string>
type Loss = Record<string, number>
type MetricsPoint = { ts: number; cpu: number; mem_used: number; disk_used: number; net_rx: number; net_tx: number }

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

export function PingOutput({ ctx, name }: { ctx: Ctx; name: string }) {
  const node = findNode(ctx.nodes, name)
  const { data, err } = useMetrics(node, "ping")
  if (!node) {
    return (
      <div>
        <span className="text-red">ping: {name}: 没有这台机器</span>
        <div className="text-dim">{"# ls 看全部 · Tab 补全节点名"}</div>
      </div>
    )
  }
  if (err) return <Usage text={`ping: 取数失败 — ${err}`} hint="稍后再试，或换一台机器" />
  if (!data) return <div className="text-dim">{"# 正在取 24 小时的探测样本…"}</div>
  const ids = [...new Set(data.ping.map((p) => p.task_id))]
  if (!ids.length) return <div className="text-dim">{"# 这台机器 24 小时内没有探测样本（没配 ping 任务？）"}</div>
  return (
    <div>
      <div className="text-dim">{"# ping " + node.name + " — 最近 24 小时"}</div>
      <div className="mt-1">
        {ids.map((id) => {
          const pts = data.ping.filter((p) => p.task_id === id).sort((a, b) => a.ts - b.ts)
          const values = pts.map((p) => p.latency)
          const nums = values.filter((v): v is number => v !== null && Number.isFinite(v))
          const label = data.probes[String(id)] ?? `probe-${id}`
          if (!nums.length) {
            return (
              <div key={id} className="whitespace-pre">
                <span className="text-dim">{label.padEnd(12)}</span>
                <span className="text-dim">（24 小时无应答）</span>
              </div>
            )
          }
          const min = Math.min(...nums)
          const max = Math.max(...nums)
          const avg = nums.reduce((a, b) => a + b, 0) / nums.length
          const loss = data.loss?.[String(id)]
          return (
            <div key={id} className="whitespace-pre">
              <span className="text-dim">{label.padEnd(12)}</span>
              <span className="text-phos">{spark(values, 34)}</span>
              <span className="text-dim">{"  min "}</span><span className="text-amber">{min.toFixed(1)}</span>
              <span className="text-dim">{" avg "}</span><span className="text-amber">{avg.toFixed(1)}</span>
              <span className="text-dim">{" max "}</span><span className="text-amber">{max.toFixed(1)}</span>
              <span className="text-dim">{" ms"}</span>
              {loss !== undefined && loss > 0 && <span className="text-red">{"  丢 " + loss.toFixed(1) + "%"}</span>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function ChartsOutput({ ctx, name }: { ctx: Ctx; name: string }) {
  const node = findNode(ctx.nodes, name)
  const { data, err } = useMetrics(node, "metrics")
  if (!node) {
    return (
      <div>
        <span className="text-red">charts: {name}: 没有这台机器</span>
        <div className="text-dim">{"# ls 看全部 · Tab 补全节点名"}</div>
      </div>
    )
  }
  if (err) return <Usage text={`charts: 取数失败 — ${err}`} hint="稍后再试" />
  if (!data) return <div className="text-dim">{"# 正在取 24 小时的资源样本…"}</div>
  const pts = [...data.metrics].sort((a, b) => a.ts - b.ts)
  if (!pts.length) return <div className="text-dim">{"# 这台机器 24 小时内没有资源样本"}</div>
  const memTotal = node.metrics?.mem_total ?? node.mem_total
  const rows: { label: string; values: (number | null)[]; current: ReactNode }[] = [
    {
      label: "cpu",
      values: pts.map((p) => p.cpu),
      current: (
        <>
          <Bar pct={node.metrics?.cpu ?? null} />{" "}
          <span className={toneCls[tone(node.metrics?.cpu ?? null)]}>{(node.metrics?.cpu ?? 0).toFixed(1)}%</span>
        </>
      ),
    },
    {
      label: "mem",
      values: pts.map((p) => (memTotal > 0 ? (p.mem_used / memTotal) * 100 : null)),
      current: (
        <>
          <Bar pct={node.metrics && memTotal > 0 ? percent(node.metrics.mem_used, memTotal) : null} />{" "}
          <span className="text-dim">{node.metrics ? bytes(node.metrics.mem_used) + " / " + bytes(memTotal) : "—"}</span>
        </>
      ),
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
      <div className="text-dim">{"# charts " + node.name + " — 最近 24 小时"}</div>
      <div className="mt-1">
        {rows.map((r) => (
          <div key={r.label} className="whitespace-pre">
            <span className="text-dim">{r.label.padEnd(7)}</span>
            <span className="art text-phos">{spark(r.values, 40)}</span>
            <span className="text-dim">{"  "}</span>
            {r.current}
          </div>
        ))}
      </div>
    </div>
  )
}

/* ─────────────────────────── map ─────────────────────────── */

const MAP_W = 96
const MAP_H = 26

type Cell = { ch: string; cls: string; mk?: boolean }

function llOf(n: Node): [number, number] | null {
  for (const h of CITY_HINTS) if (h.match.test(n.name)) return h.ll
  return COUNTRY_LL[n.country] ?? null
}

function buildMapCells(nodes: Node[]): { grid: Cell[][]; plotted: number } {
  const grid: Cell[][] = Array.from({ length: MAP_H }, () =>
    Array.from({ length: MAP_W }, () => ({ ch: " ", cls: "" })),
  )
  const put = (lon: number, lat: number, ch: string, cls: string, mk = false) => {
    const x = Math.floor(((lon + 180) / 360) * MAP_W)
    const y = Math.floor(((90 - lat) / 180) * MAP_H)
    if (x < 0 || x >= MAP_W || y < 0 || y >= MAP_H) return
    grid[y][x] = { ch, cls, mk }
  }
  // 海岸线：相邻两点间插值（>1.5° 一步）；跨日期变更线的段跳过（等距投影画不下）
  for (const ring of WORLD_OUTLINES) {
    for (let i = 0; i < ring.length; i++) {
      const [lon1, lat1] = ring[i]
      const [lon2, lat2] = ring[(i + 1) % ring.length]
      if (Math.abs(lon2 - lon1) > 180) continue
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(lon2 - lon1), Math.abs(lat2 - lat1)) / 1.5))
      for (let s = 0; s <= steps; s++) {
        put(lon1 + ((lon2 - lon1) * s) / steps, lat1 + ((lat2 - lat1) * s) / steps, ".", "text-dim")
      }
    }
  }
  let plotted = 0
  for (const n of nodes) {
    const ll = llOf(n)
    if (!ll) continue
    plotted++
    put(ll[0], ll[1], n.online ? "●" : "○", n.online ? "text-phos" : "text-red", true)
  }
  return { grid, plotted }
}

export function MapOutput({ ctx }: { ctx: Ctx }) {
  // 只按「节点集合 + 在线状态」重建（推送每几秒一次，别把 2600 格重建在每次推送里）。
  const sig = useMemo(() => ctx.nodes.map((n) => `${n.id}${n.online ? "1" : "0"}`).join(""), [ctx.nodes])
  const { grid, plotted } = useMemo(() => buildMapCells(ctx.nodes), [sig]) // eslint-disable-line react-hooks/exhaustive-deps
  const up = ctx.nodes.filter((n) => n.online).length
  return (
    <div>
      <div className="text-dim">{"# map — " + ctx.nodes.length + " 台 · " + up + " 在线 · " + plotted + " 台落图"}</div>
      <div className="art mt-1 text-[11px] leading-[1.2]">
        {grid.map((row, y) => {
          const runs: { text: string; cls: string; mk: boolean }[] = []
          for (const c of row) {
            const last = runs[runs.length - 1]
            if (last && last.cls === c.cls && !c.mk) last.text += c.ch
            else runs.push({ text: c.ch, cls: c.cls, mk: !!c.mk })
          }
          return (
            <div key={y}>
              {runs.map((r, i) =>
                r.mk ? (
                  <span key={i} className={"mk " + r.cls}>{r.text}</span>
                ) : r.cls ? (
                  <span key={i} className={r.cls}>{r.text}</span>
                ) : (
                  <span key={i}>{r.text}</span>
                ),
              )}
            </div>
          )
        })}
      </div>
      <div className="text-dim">
        {"● 在线 · "}<span className="text-red">○ 离线</span>{" · . 海岸线"}
      </div>
    </div>
  )
}

/* ─────────────────────────── status / help / history ─────────────────────────── */

export function StatusOutput({ ctx }: { ctx: Ctx }) {
  const up = ctx.nodes.filter((n) => n.online).length
  const stream = ctx.closed ? (
    <span className="text-red">× 已关闭（站点转私有？）</span>
  ) : ctx.error ? (
    <span className="text-amber">○ 轮询中（ws 未连：{ctx.error}）</span>
  ) : (
    <span className="text-phos">● live（websocket）</span>
  )
  return (
    <div>
      <div className="text-dim">{"# 会话与站点信息"}</div>
      <div className="mt-1">
        <KV label="site">{ctx.me?.site_name || <span className="text-dim">（未设置）</span>}</KV>
        <KV label="theme"><span className="text-phos">{THEME}</span><span className="text-dim"> v{THEME_VERSION} — 一场 ssh 会话</span></KV>
        <KV label="nodes"><span className="text-amber">{ctx.nodes.length}</span><span className="text-dim"> 台 · {up} up · {ctx.nodes.length - up} down</span></KV>
        <KV label="stream">{stream}</KV>
        <KV label="hub"><span className="text-dim">history_days </span><span className="text-amber">{ctx.me?.history_days ?? 7}</span></KV>
        <KV label="visitor">{ctx.me?.authed ? "已登录（能看到私有备注）" : "匿名访客"}</KV>
      </div>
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
  // 例子用**第一台机器的真名**：站点里节点叫什么就点得动什么（写死 tokyo-01 的话，
  // 中文名的站点点了只会回「没有这台机器」）。
  const first = ctx.nodes[0]?.name ?? "node-01"
  return (
    <div>
      <div className="text-dim">{"# 可用命令 —— 带下划线的词点一下就直接执行"}</div>
      <div className="mt-1">
        <KV label="ls [筛选]">列出节点（例：<Example cmd={`ls ${first}`} run={run}>ls {first}</Example>）</KV>
        <KV label="cat <节点>">查看一台机器的详情（例：<Example cmd={`cat ${first}`} run={run}>cat {first}</Example>）</KV>
        <KV label="top">机群概览（实时刷新）</KV>
        <KV label="ping <节点>">三网延迟 + 24h 火花线</KV>
        <KV label="charts <节点>">资源走势（CPU / 内存 / 网络）</KV>
        <KV label="grep <词>">在名字 / 国家 / 系统里搜（例：<Example cmd={`grep ${first}`} run={run}>grep {first}</Example>）</KV>
        <KV label="map">世界地图（字符画）</KV>
        <KV label="status">会话与站点信息</KV>
        <KV label="history">命令历史</KV>
        <KV label="clear">清屏（Ctrl+L 也行）</KV>
      </div>
      <div className="text-dim">{"# 键盘：↑↓ 翻历史 · Tab 补全（命令与节点名） · Ctrl+C 中断"}</div>
    </div>
  )
}

export function HistoryOutput({ ctx }: { ctx: Ctx }) {
  const list = [...ctx.history].reverse()
  if (!list.length) return <div className="text-dim">{"# 还没有历史"}</div>
  return (
    <div>
      {list.map((h, i) => (
        <div key={i} className="whitespace-pre">
          <span className="text-dim">{String(i + 1).padStart(4)}  </span>
          <span>{h}</span>
        </div>
      ))}
    </div>
  )
}

/* ─────────────────────────── 总入口 ─────────────────────────── */

export function CommandOutput({ parsed, ctx }: { parsed: Parsed; ctx: Ctx }) {
  switch (parsed.name) {
    case "ls":
      return <LsOutput ctx={ctx} filter={parsed.args.join(" ") || undefined} />
    case "grep":
      return parsed.args.length ? (
        <LsOutput ctx={ctx} filter={parsed.args.join(" ")} grep />
      ) : (
        <Usage text="grep: 缺少要搜的词" hint="用法: grep <词>（例: grep 东京）" />
      )
    case "cat":
      return parsed.args.length ? (
        <CatOutput ctx={ctx} name={parsed.args.join(" ")} />
      ) : (
        <Usage text="cat: 缺少节点名" hint="用法: cat <节点>（Tab 可以补全）" />
      )
    case "top":
      return <TopOutput ctx={ctx} />
    case "ping":
      return parsed.args.length ? (
        <PingOutput ctx={ctx} name={parsed.args.join(" ")} />
      ) : (
        <Usage text="ping: 缺少节点名" hint="用法: ping <节点>" />
      )
    case "charts":
      return parsed.args.length ? (
        <ChartsOutput ctx={ctx} name={parsed.args.join(" ")} />
      ) : (
        <Usage text="charts: 缺少节点名" hint="用法: charts <节点>" />
      )
    case "map":
      return <MapOutput ctx={ctx} />
    case "status":
      return <StatusOutput ctx={ctx} />
    case "help":
      return <HelpOutput ctx={ctx} />
    case "history":
      return <HistoryOutput ctx={ctx} />
    default:
      return (
        <div>
          <span className="text-red">tty: {parsed.raw}: command not found</span>
          <div className="text-dim">{"# 输入 help 看可用命令"}</div>
        </div>
      )
  }
}
