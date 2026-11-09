import { useEffect, useState } from "react"

import { REPO_URL } from "@/lib/meta"
import { rate } from "@/lib/format"

/**
 * 底部 tmux 状态栏：会话名 / 当前窗口 / 在线台数 / 合计网速 / 署名 / 本地时钟。
 * 只让时钟每秒重渲染这一小块。
 */
export function StatusBar({
  host,
  activeLabel,
  online,
  total,
  netRx,
  netTx,
}: {
  host: string
  activeLabel: string
  online: number
  total: number
  netRx: number
  netTx: number
}) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])
  const pad = (n: number) => String(n).padStart(2, "0")
  const clock = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
  return (
    <footer className="statusbar" role="status" aria-label="会话状态">
      <span className="status-badge">tty</span>
      <span className="status-window">{activeLabel}*</span>
      <span className="status-host">{host}</span>
      <span className="status-sep" aria-hidden="true">│</span>
      <span className="status-host hide-xs">visitor@pts0</span>
      <div className="status-right">
        {total > 0 && (
          <span className="tnum" title={`在线 ${online} / 共 ${total} 台`}>
            <span className="status-arrow">↑</span> <span className="value">{online}</span>
            <span>/{total}</span>
          </span>
        )}
        <span className="tnum hide-xs" title="全部在线节点的合计实时网速">
          <span className="text-muted">net</span> <span className="status-arrow">↓</span> <span className="amber">{rate(netRx)}</span>
          {" "}<span className="status-arrow">↑</span> <span className="amber">{rate(netTx)}</span>
        </span>
        <span className="hide-xs">
          {REPO_URL ? (
            <a className="linkish" href={REPO_URL} target="_blank" rel="noreferrer">
              Theme: tty
            </a>
          ) : (
            "Theme: tty"
          )}
        </span>
        <span className="tnum">{clock}</span>
      </div>
    </footer>
  )
}
