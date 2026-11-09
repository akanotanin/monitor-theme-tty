/**
 * tty v2 —— 整个页面是一场 ssh 会话，也是一个终端窗口。
 *
 * 结构：顶部 tmux 窗口栏 + 会生长的抄本（transcript）+ 底部固定命令行 + tmux 状态栏。
 * 开机：Last login、两条 [ OK ]、一条 [WARN ]，然后自动执行 `motd`；登录横幅之后
 * 提示符交还给访客。真实命令仍是命令：ls 是表、cat 是详情、top 是概览、health 是巡检。
 *
 * 交互细节：
 *   · ↑↓ 历史、Tab 补全（命令与节点名）、Ctrl+L 清屏、Ctrl+C 中断、Esc 清空当前行；
 *   · 抄本只在「本来就在底部」时自动跟随新数据，往上翻不会被后台刷新拽回去；
 *   · 没聚焦时直接敲可打印字符 → 自动聚焦并补上这个字符（桌面上打开就能敲）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { PromptText } from "@/components/PromptText"
import { StatusBar } from "@/components/StatusBar"
import { TopBar, type StreamState, type WindowId } from "@/components/TopBar"
import { api, useNodes } from "@/lib/api"
import { healthOf } from "@/lib/health"
import { LAST_LOGIN_KEY, TITLE_CACHE_KEY, type Me } from "@/lib/meta"
import { summarize } from "@/lib/summary"
import { readStore, writeStore } from "@/lib/storage"
import { CommandOutput, type Ctx } from "@/session/outputs"
import { COMMANDS, complete, hasUsageError, parse, type Parsed } from "@/session/parse"

type LineTone = "muted" | "ok" | "warn" | "err"

type NewEntry =
  | { kind: "line"; text: string; tone?: LineTone; tag?: string }
  | { kind: "cmd"; cmd: string; parsed: Parsed }

type Entry = NewEntry & { id: number }

const TONE_CLS: Record<LineTone, string> = {
  muted: "text-muted",
  ok: "text-green",
  warn: "text-amber",
  err: "text-magenta",
}

const TAB_OF: Record<string, WindowId> = { ls: "ls", top: "top", map: "map", help: "help" }

function EntryView({ e, ctx, host }: { e: Entry; ctx: Ctx; host: string }) {
  if (e.kind === "line") {
    return (
      <div className={`bootline ${TONE_CLS[e.tone ?? "muted"]}`}>
        {e.tag ? <span className="font-medium">[{e.tag}]</span> : null}
        {e.tag ? " " : null}
        <span>{e.text}</span>
      </div>
    )
  }
  const bad = hasUsageError(e.parsed) || (e.parsed.name === "health" && !healthOf(ctx.nodes).ok)
  return (
    <section className="cmd">
      <div className="cmd-echo">
        <PromptText host={host} />
        <span className="cmd-text">{e.cmd}</span>
        <span className={`cmd-badge ${bad ? "err" : "ok"}`}>{bad ? "[1] ERR" : "[0] OK"}</span>
      </div>
      <div className="cmd-body">
        <CommandOutput parsed={e.parsed} ctx={ctx} />
      </div>
    </section>
  )
}

export default function App() {
  const [me, setMe] = useState<Me | null>(null)
  const [meError, setMeError] = useState("")
  const { nodes, error, closed } = useNodes()
  const [entries, setEntries] = useState<Entry[]>([])
  const [input, setInput] = useState("")
  const [history, setHistory] = useState<string[]>([])
  const [histIdx, setHistIdx] = useState(-1)
  const [active, setActive] = useState<WindowId>("shell")
  const [atBottom, setAtBottom] = useState(true)
  const [caretLeft, setCaretLeft] = useState(0)
  const [focused, setFocused] = useState(false)

  const inputRef = useRef<HTMLInputElement | null>(null)
  const transcriptRef = useRef<HTMLDivElement | null>(null)
  const innerRef = useRef<HTMLDivElement | null>(null)
  const stickRef = useRef(true)
  const idRef = useRef(0)
  const booted = useRef(false)
  const timers = useRef<number[]>([])
  const measure = useRef<CanvasRenderingContext2D | null>(null)

  const host = me?.site_name || "tty"

  const push = useCallback((e: NewEntry) => {
    setEntries((prev) => [...prev.slice(-400), { ...e, id: ++idRef.current }])
  }, [])

  const scrollToBottom = useCallback(() => {
    const el = transcriptRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [])

  const followBottom = useCallback(() => {
    stickRef.current = true
    setAtBottom(true)
    requestAnimationFrame(scrollToBottom)
  }, [scrollToBottom])

  const clearTimers = useCallback(() => {
    for (const t of timers.current) window.clearTimeout(t)
    timers.current = []
  }, [])

  /**
   * 开场（首次挂载与 exit 后的重连共用）。Last login 读上一场会话的开始时间，
   * 随即把这一场的时间写回去；随后挂载机群、打印 motd。
   */
  const startSession = useCallback(
    (opts: { fresh: boolean }) => {
      clearTimers()
      const list = nodes ?? []
      const up = list.filter((n) => n.online).length
      const down = list.length - up
      const stored = Number(readStore(LAST_LOGIN_KEY))
      const last = Number.isFinite(stored) && stored > 0 ? new Date(stored).toLocaleString("zh-CN", { hour12: false }) : "首次登录"
      writeStore(LAST_LOGIN_KEY, String(Date.now()))

      if (opts.fresh) {
        setEntries([])
        setHistory([])
        setInput("")
        setHistIdx(-1)
        setActive("shell")
      }

      const seq: (() => void)[] = [
        () => push({ kind: "line", text: `Last login: ${last} on pts/0`, tone: "muted" }),
        () => push({ kind: "line", text: "hub link established — websocket · /api/ws", tone: "ok", tag: " OK " }),
        () => push({ kind: "line", text: `fleet mounted — ${list.length} nodes · ${up} online`, tone: "ok", tag: " OK " }),
        ...(down > 0
          ? [() => push({ kind: "line", text: `${down} nodes unreachable — type health`, tone: "warn", tag: "WARN" })]
          : []),
        () => {
          push({ kind: "cmd", cmd: "motd", parsed: { name: "motd", args: [], raw: "motd" } })
          followBottom()
        },
      ]
      followBottom()
      const reduce = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches
      if (reduce) {
        seq.forEach((f) => f())
        return
      }
      seq.forEach((f, i) => {
        const t = window.setTimeout(f, 120 * (i + 1))
        timers.current.push(t)
      })
    },
    [clearTimers, followBottom, nodes, push],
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
        setActive("shell")
        followBottom()
        return
      }
      push({ kind: "cmd", cmd: text, parsed: p })
      setActive(TAB_OF[p.name] ?? "shell")
      followBottom()
      if (p.name === "exit" || p.name === "logout") {
        push({ kind: "line", text: `Connection to ${host} closed.`, tone: "muted" })
        window.setTimeout(() => startSession({ fresh: true }), 800)
      }
    },
    [followBottom, host, push, startSession],
  )

  useEffect(() => {
    api<Me>("/me")
      .then((m) => {
        setMe(m)
        setMeError("")
        if (m.site_name) {
          writeStore(TITLE_CACHE_KEY, m.site_name)
          document.title = m.site_name
          ;(window as unknown as { __titleOwned?: boolean }).__titleOwned = true
        }
      })
      .catch((e: Error) => setMeError(e.message || "网络错误"))
  }, [])

  // 数据到位才开始开机；只跑一次（booted 守卫）。
  useEffect(() => {
    if (booted.current || !me || !nodes) return
    booted.current = true
    startSession({ fresh: true })
  }, [me, nodes, startSession])

  // 离开页面时把还没跑完的开场行清掉。
  useEffect(() => () => clearTimers(), [clearTimers])

  // ── 光标：真 input 里文字可见、选区可用；光标块按字符宽度自己画 ──────────
  const syncCaret = useCallback(() => {
    const el = inputRef.current
    if (!el) return
    if (!measure.current) {
      const canvas = document.createElement("canvas")
      measure.current = canvas.getContext("2d")
    }
    const ctx = measure.current
    if (!ctx) return
    const style = getComputedStyle(el)
    ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    const pos = el.selectionStart ?? el.value.length
    const width = ctx.measureText(el.value.slice(0, pos)).width
    const max = Math.max(0, el.clientWidth - 6)
    setCaretLeft(Math.max(0, Math.min(max, width - el.scrollLeft)))
    setFocused(document.activeElement === el)
  }, [])

  const doComplete = useCallback(() => {
    const names = (nodes ?? []).map((n) => n.name)
    const r = complete(input, names)
    if (r.next !== null) {
      setInput(r.next)
      requestAnimationFrame(syncCaret)
      return
    }
    if (r.candidates.length) {
      push({ kind: "line", text: r.candidates.join("  "), tone: "muted" })
      followBottom()
    }
  }, [input, nodes, push, followBottom, syncCaret])

  const submit = useCallback(() => {
    if (!input.trim()) {
      setInput("")
      return
    }
    runCommand(input)
    setInput("")
    setHistIdx(-1)
    requestAnimationFrame(syncCaret)
  }, [input, runCommand, syncCaret])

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
      } else if (e.key === "Escape") {
        e.preventDefault()
        setInput("")
        setHistIdx(-1)
      } else if ((e.key === "l" || e.key === "L") && e.ctrlKey) {
        e.preventDefault()
        setEntries([])
        setActive("shell")
      } else if ((e.key === "c" || e.key === "C") && e.ctrlKey) {
        e.preventDefault()
        if (input) push({ kind: "line", text: input + "^C", tone: "muted" })
        setInput("")
        setHistIdx(-1)
        followBottom()
      } else if ((e.key === "u" || e.key === "U") && e.ctrlKey) {
        e.preventDefault()
        setInput("")
      }
    },
    [submit, history, histIdx, doComplete, input, push, followBottom],
  )

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    const ro = new ResizeObserver(() => syncCaret())
    ro.observe(el)
    return () => ro.disconnect()
  }, [syncCaret])

  useEffect(() => {
    syncCaret()
  }, [input, syncCaret])

  // tail -f：只有本来就在底部才跟随；往上翻时绝不被数据刷新拽回去。
  useEffect(() => {
    if (stickRef.current) requestAnimationFrame(scrollToBottom)
  }, [entries, scrollToBottom])

  useEffect(() => {
    const inner = innerRef.current
    if (!inner) return
    const ro = new ResizeObserver(() => {
      if (stickRef.current) scrollToBottom()
    })
    ro.observe(inner)
    return () => ro.disconnect()
  }, [scrollToBottom])

  const onScroll = useCallback(() => {
    const el = transcriptRef.current
    if (!el) return
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 56
    stickRef.current = near
    setAtBottom(near)
  }, [])

  // 直接开打：没聚焦时敲可打印字符 → 聚焦并补进去。
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement | null
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable || t.closest("button, a"))) return
      if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.key.length !== 1) return
      ev.preventDefault()
      inputRef.current?.focus()
      setInput((v) => v + ev.key)
      followBottom()
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [followBottom])

  const ctx: Ctx = useMemo(
    () => ({ nodes: nodes ?? [], me, run: runCommand, error, closed, history }),
    [nodes, me, runCommand, error, closed, history],
  )

  const fleet = useMemo(() => summarize(nodes ?? []), [nodes])
  const stream: StreamState = closed ? "closed" : error ? "poll" : "live"
  const parsedInput = parse(input)
  const info = COMMANDS.find((c) => c.name === parsedInput.name)
  const hint = !input.trim()
    ? "ls · top · health · map · help"
    : info
      ? info.summary
      : "command not found — try help"

  const onWindow = useCallback(
    (id: WindowId, cmd?: string) => {
      if (id === "shell") {
        setActive("shell")
        inputRef.current?.focus()
        followBottom()
        return
      }
      if (cmd) runCommand(cmd)
    },
    [followBottom, runCommand],
  )

  return (
    <div className="app">
      <div className="window" data-slot="session">
        <TopBar host={host} active={active} stream={stream} onWindow={onWindow} />
        <div className="transcript-wrap">
          <main
            className="transcript"
            ref={transcriptRef}
            role="log"
            aria-label="终端会话输出"
            onScroll={onScroll}
            onClick={(e) => {
              const el = e.target as HTMLElement
              if (el.closest("a,button,input,select,textarea")) return
              if (window.getSelection()?.toString()) return
              inputRef.current?.focus()
            }}
          >
            <div className="session" ref={innerRef}>
              {entries.map((e) => (
                <EntryView key={e.id} e={e} ctx={ctx} host={host} />
              ))}
              {!me && !meError && <div className="bootline text-muted"># connecting to hub…</div>}
              {me && !nodes && <div className="bootline text-muted"># waiting for the node stream…</div>}
              {meError && !me && (
                <div className="cmd">
                  <div className="cmd-echo">
                    <PromptText host={host} />
                    <span className="cmd-text">ssh visitor@{host}</span>
                    <span className="cmd-badge err">[1] ERR</span>
                  </div>
                  <div className="cmd-body">
                    <div className="text-magenta">ssh: connect to host {host}: {meError}</div>
                    <div className="text-muted">{"# 刷新页面重试，或检查 hub 是否在运行。"}</div>
                    <button className="btn mt-2" onClick={() => location.reload()}>retry</button>
                  </div>
                </div>
              )}
            </div>
          </main>
          {!atBottom && (
            <button className="jump" onClick={followBottom} aria-label="跳到最新输出">
              ↓ follow
            </button>
          )}
        </div>
        <div className="promptdock" data-slot="prompt">
          <div className="promptline">
            <PromptText host={host} />
            <div className="prompt-main">
              <input
                ref={inputRef}
                className="prompt-input"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={onKeyDown}
                onKeyUp={syncCaret}
                onClick={syncCaret}
                onSelect={syncCaret}
                onFocus={syncCaret}
                onBlur={syncCaret}
                spellCheck={false}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                enterKeyHint="go"
                aria-label="命令输入（输入 help 查看命令）"
              />
              <span className="block-caret" style={{ left: caretLeft }} data-idle={!focused} aria-hidden="true" />
            </div>
            <span className="prompt-hint">{hint}</span>
            <span className="prompt-keys">
              <span className="kbd">TAB</span> complete
              <span className="kbd">↑↓</span> history
            </span>
          </div>
        </div>
        <StatusBar
          host={host}
          activeLabel={active === "shell" ? "0:shell" : active === "ls" ? "1:ls" : active === "top" ? "2:top" : active === "map" ? "3:map" : "4:help"}
          online={fleet.online}
          total={(nodes ?? []).length}
          netRx={fleet.netRx}
          netTx={fleet.netTx}
        />
      </div>
    </div>
  )
}
