import { useEffect, useState } from "react"

import { REPO_URL } from "@/lib/meta"

/**
 * 底部状态栏（tmux 的状态行）：会话名 / 窗口 / 在线数 / 署名 / 本地时钟。
 *
 * 时钟每秒一跳 —— 它只活在这一个小 span 里，页面其余部分不受影响。
 * 「Theme: tty」就是页脚署名（口径与其他主题一致），仓库建好后由 REPO_URL 变成链接。
 */
export function StatusBar({ host, online, total }: { host: string; online: number; total: number }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])
  const pad = (n: number) => String(n).padStart(2, "0")
  const clock = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
  return (
    <div className="statusbar" role="status" aria-label="会话状态">
      <span className="text-phos">[tty]</span>
      <span className="text-dim">0:shell*</span>
      <span className="text-dim hidden sm:inline">{host}</span>
      <span className="ml-auto flex items-center gap-3">
        {total > 0 && (
          <span className="tnum" title={`在线 ${online} / 共 ${total} 台`}>
            ↑ <b className="font-medium text-phos">{online}</b>
            <span className="text-dim">/{total}</span>
          </span>
        )}
        <span className="text-dim">
          {REPO_URL ? (
            <a className="linkish" href={REPO_URL} target="_blank" rel="noreferrer">
              Theme: tty
            </a>
          ) : (
            "Theme: tty"
          )}
        </span>
        <span className="text-dim tnum">{clock}</span>
      </span>
    </div>
  )
}
