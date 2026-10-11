/**
 * tty —— 整页就是一场 ssh 会话。
 *
 * 结构：一段会生长的「抄本」（transcript）+ 末尾一条真能输入的命令行 + 底部状态栏。
 *   · 开机：数据到位后按 180ms 一行打出三条系统行，然后自动执行 `ls`；
 *   · 交互：↑↓ 翻历史、Tab 补全（命令名与节点名）、Ctrl+L 清屏、Ctrl+C 中断；
 *     没聚焦时直接敲字也会自动聚焦（「直接开打」）；
 *   · 点输出里的节点名 = 执行 `cat <节点>`（抄本继续长，跟真终端一样）；
 *   · 新条目出现时滚到底；页面往上翻着看时，后台的数据刷新**不会**把你拽回去。
 *
 * 所有输出都是活组件：节点推送每几秒一次，`ls` 的进度条、`top` 的数字跟着走。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { StatusBar } from "@/components/StatusBar"
import { api, useNodes } from "@/lib/api"
import { LAST_LOGIN_KEY, TITLE_CACHE_KEY, type Me } from "@/lib/meta"
import { readStore, writeStore } from "@/lib/storage"
import { CommandOutput, PromptText, type Ctx } from "@/session/outputs"
import { complete, parse, type Parsed } from "@/session/parse"

type NewEntry =
  | { kind: "sys"; text: string }
  | { kind: "ok"; text: string }
  | { kind: "err"; text: string }
  | { kind: "echo"; cmd: string }
  | { kind: "out"; parsed: Parsed }

/** 抄本里的一条：NewEntry 再挂一个自增 id 当 React key。 */
type Entry = NewEntry & { id: number }

function EntryView({ e, ctx, host }: { e: Entry; ctx: Ctx; host: string }) {
  switch (e.kind) {
    case "sys":
      return <div className="whitespace-pre-wrap text-dim">{e.text}</div>
    case "ok":
      return (
        <div>
          <span className="text-phos">[ OK ]</span> {e.text}
        </div>
      )
    case "err":
      return <div className="whitespace-pre-wrap text-red">{e.text}</div>
    case "echo":
      return (
        <div className="whitespace-pre-wrap">
          <PromptText host={host} />
          <span>{e.cmd}</span>
        </div>
      )
    case "out":
      return <CommandOutput parsed={e.parsed} ctx={ctx} />
  }
}

export default function App() {
  const [me, setMe] = useState<Me | null>(null)
  const [meError, setMeError] = useState("")
  const { nodes, error, closed } = useNodes()
  const [entries, setEntries] = useState<Entry[]>([])
  const [input, setInput] = useState("")
  const [history, setHistory] = useState<string[]>([])
  const [histIdx, setHistIdx] = useState(-1)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const promptRef = useRef<HTMLDivElement | null>(null)
  const idRef = useRef(0)
  const booted = useRef(false)

  const host = me?.site_name || "tty"

  const push = useCallback((e: NewEntry) => {
    setEntries((prev) => [...prev.slice(-400), { ...e, id: ++idRef.current }])
  }, [])

  const scrollBottom = useCallback(() => {
    requestAnimationFrame(() => promptRef.current?.scrollIntoView({ block: "nearest" }))
  }, [])

  /**
   * 开场（首次挂载与 `exit` 之后的重连共用）。Last login 读上一场会话记下的时间戳，
   * 随即把这一场的时间写回去 —— 下次进来看到的就是「上一次」。存储被禁用时读回 null，
   * 退化成「首次登录」，其余照常（读写都走 storage.ts 的安全包装，不抛异常）。
   */
  const startSession = useCallback(
    (opts: { fresh: boolean }) => {
      const list = nodes ?? []
      const up = list.filter((n) => n.online).length
      const stored = Number(readStore(LAST_LOGIN_KEY))
      const last = Number.isFinite(stored) && stored > 0 ? new Date(stored).toLocaleString("zh-CN", { hour12: false }) : "首次登录"
      writeStore(LAST_LOGIN_KEY, String(Date.now()))
      const seq: (() => void)[] = [
        () => push({ kind: "sys", text: `Last login: ${last} on pts/0` }),
        () => push({ kind: "ok", text: "hub 连接已建立" }),
        () => push({ kind: "ok", text: `机群已挂载 — ${list.length} 台 · ${up} 在线` }),
        () => {
          push({ kind: "echo", cmd: "ls" })
          push({ kind: "out", parsed: { name: "ls", args: [], raw: "ls" } })
          scrollBottom()
        },
      ]
      if (opts.fresh) setEntries([])
      const reduce = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches
      if (reduce) {
        seq.forEach((f) => f())
        return
      }
      seq.forEach((f, i) => window.setTimeout(f, 180 * (i + 1)))
    },
    [nodes, push, scrollBottom],
  )

  const runCommand = useCallback(
    (raw: string) => {
      const text = raw.trim()
      if (!text) return
      setHistory((h) => (h[0] === text ? h : [text, ...h].slice(0, 200)))
      setHistIdx(-1)
      const p = parse(text)
      if (p.name === "clear") {
        setEntries([])
        return
      }
      push({ kind: "echo", cmd: text })
      // exit / logout：跟 ssh 一样断开，片刻后自己重连 —— 新的 Last login、重挂机群、重跑 ls。
      if (p.name === "exit" || p.name === "logout") {
        push({ kind: "sys", text: `Connection to ${host} closed.` })
        scrollBottom()
        window.setTimeout(() => startSession({ fresh: true }), 900)
        return
      }
      push({ kind: "out", parsed: p })
      scrollBottom()
    },
    [push, scrollBottom, startSession, host],
  )

  useEffect(() => {
    api<Me>("/me")
      .then((m) => {
        setMe(m)
        setMeError("")
        if (m.site_name) {
          // 存储被禁用时不抛异常、只是记不住（下次冷启动由 index.html 的内联脚本再问一次）。
          writeStore(TITLE_CACHE_KEY, m.site_name)
          document.title = m.site_name
          ;(window as unknown as { __titleOwned?: boolean }).__titleOwned = true
        }
      })
      .catch((e: Error) => setMeError(e.message || "网络错误"))
  }, [])

  // 开机序列：数据到位才开始；只跑一次（booted 守卫）。
  useEffect(() => {
    if (booted.current || !me || !nodes) return
    booted.current = true
    startSession({ fresh: true })
  }, [me, nodes, startSession])

  const doComplete = useCallback(() => {
    const names = (nodes ?? []).map((n) => n.name)
    const r = complete(input, names)
    if (r.next !== null) {
      setInput(r.next)
      return
    }
    if (r.candidates.length) {
      push({ kind: "echo", cmd: input })
      push({ kind: "sys", text: r.candidates.join("  ") })
      scrollBottom()
    }
  }, [input, nodes, push, scrollBottom])

  const submit = useCallback(() => {
    if (!input.trim()) {
      push({ kind: "echo", cmd: "" })
      setInput("")
      scrollBottom()
      return
    }
    runCommand(input)
    setInput("")
  }, [input, runCommand, push, scrollBottom])

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") {
        e.preventDefault()
        submit()
      } else if (e.key === "ArrowUp") {
        e.preventDefault()
        if (history.length) {
          const i = Math.min(history.length - 1, histIdx + 1)
          setHistIdx(i)
          setInput(history[i])
        }
      } else if (e.key === "ArrowDown") {
        e.preventDefault()
        const i = histIdx - 1
        if (i < 0) {
          setHistIdx(-1)
          setInput("")
        } else {
          setHistIdx(i)
          setInput(history[i])
        }
      } else if (e.key === "Tab") {
        e.preventDefault()
        doComplete()
      } else if ((e.key === "l" || e.key === "L") && e.ctrlKey) {
        e.preventDefault()
        setEntries([])
      } else if ((e.key === "c" || e.key === "C") && e.ctrlKey) {
        e.preventDefault()
        if (input) push({ kind: "echo", cmd: input + "^C" })
        setInput("")
        setHistIdx(-1)
        scrollBottom()
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        // 光标画在行尾（不追字符位置），左右键别让隐形光标偷偷跑掉
        e.preventDefault()
      }
    },
    [submit, history, histIdx, doComplete, input, push, scrollBottom],
  )

  // tail -f 行为：抄本变长（新条目、ping/charts 的数据迟到、ls 实时刷新）时，
  // 只有你**本来就在底部**才跟着滚；往上翻着看的时候，后台的刷新绝不把你拽回去。
  useEffect(() => {
    const term = document.querySelector(".term")
    if (!term) return
    const observer = new ResizeObserver(() => {
      const el = document.documentElement
      const nearBottom = el.scrollHeight - (window.scrollY + window.innerHeight) < 80
      if (nearBottom) scrollBottom()
    })
    observer.observe(term)
    return () => observer.disconnect()
  }, [scrollBottom])

  // 「直接开打」：没聚焦时敲可打印字符 → 聚焦并把这个字符补进去。
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement | null
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return
      if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.key.length !== 1) return
      ev.preventDefault()
      inputRef.current?.focus()
      setInput((v) => v + ev.key)
      scrollBottom()
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [scrollBottom])

  const ctx: Ctx = useMemo(
    () => ({ nodes: nodes ?? [], me, run: runCommand, error, closed, history }),
    [nodes, me, runCommand, error, closed, history],
  )

  return (
    <div className="min-h-svh" data-slot="session">
      <div
        className="term"
        onClick={(e) => {
          const el = e.target as HTMLElement
          if (el.closest("a,button,input,select,textarea")) return
          inputRef.current?.focus()
        }}
      >
        {entries.map((e) => (
          <EntryView key={e.id} e={e} ctx={ctx} host={host} />
        ))}
        {!me && !meError && <div className="text-dim">{"# 正在连接 hub…"}</div>}
        {meError && !me ? (
          <div>
            <span className="text-red">tty: hub 不可达 — {meError}</span>
            <div className="text-dim">{"# 刷新页面重试"}</div>
          </div>
        ) : (
          <div className="promptline" ref={promptRef} data-slot="prompt">
            <PromptText host={host} />
            <span className="whitespace-pre-wrap break-all">{input}</span>
            <span className="cursor" aria-hidden="true" />
            <input
              ref={inputRef}
              className="ghost-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              onFocus={scrollBottom}
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              enterKeyHint="go"
              aria-label="命令输入（help 查看命令）"
            />
          </div>
        )}
      </div>
      <StatusBar
        host={host}
        online={(nodes ?? []).filter((n) => n.online).length}
        total={(nodes ?? []).length}
      />
    </div>
  )
}
