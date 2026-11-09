import { PromptText } from "@/components/PromptText"

export type WindowId = "shell" | "ls" | "top" | "map" | "help"
export type StreamState = "live" | "poll" | "closed"

const TABS: { id: WindowId; label: string; cmd?: string }[] = [
  { id: "shell", label: "0:shell" },
  { id: "ls", label: "1:ls", cmd: "ls" },
  { id: "top", label: "2:top", cmd: "top" },
  { id: "map", label: "3:map", cmd: "map" },
  { id: "help", label: "4:help", cmd: "help" },
]

/**
 * 顶部会话栏：tmux 的 window 列表。标签是快捷命令 —— 点 `1:ls` 真的执行
 * `ls`，当前窗口加 `*`。右侧只留一条连接状态，时钟留给底部状态栏。
 */
export function TopBar({
  host,
  active,
  stream,
  onWindow,
}: {
  host: string
  active: WindowId
  stream: StreamState
  onWindow: (id: WindowId, cmd?: string) => void
}) {
  const stateText = stream === "live" ? "LIVE" : stream === "poll" ? "POLL" : "CLOSED"
  const stateMark = stream === "live" ? "●" : stream === "poll" ? "○" : "×"
  return (
    <header className="titlebar" aria-label="会话窗口">
      <div className="brand" aria-label="tty 会话">
        <span className="brand-badge">tty</span>
        <span className="brand-site">{host}</span>
        <PromptText host={host} />
      </div>
      <nav className="tabs" aria-label="窗口列表">
        {TABS.map((t) => {
          const current = active === t.id
          return (
            <button
              key={t.id}
              type="button"
              className="tab"
              aria-current={current ? "page" : undefined}
              onClick={() => onWindow(t.id, t.cmd)}
            >
              {t.label}
              {current ? "*" : ""}
            </button>
          )
        })}
      </nav>
      <div className="title-meta">
        <span className="stream-pill" data-state={stream} title={`数据通道：${stateText.toLowerCase()}`}>
          <span aria-hidden="true">{stateMark}</span>
          {stateText}
        </span>
      </div>
    </header>
  )
}
