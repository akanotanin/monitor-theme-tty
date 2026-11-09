/** 会话提示符：用户名 / 主机用青色，路径与 $ 用蓝灰 —— 颜色只做语义。 */
export function PromptText({ host }: { host: string }) {
  return (
    <span className="prompt-text">
      <span className="prompt-user">visitor@{host}</span>
      <span className="prompt-sep">:~$</span>{" "}
    </span>
  )
}
