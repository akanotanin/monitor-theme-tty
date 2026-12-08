/**
 * 主题自己的身份位：缓存键、仓库地址、站点信息的类型。
 *
 * 站名缓存键在**三处**共用一个值（index.html 的内联脚本、public/title-probe.js、
 * 这里），check-config 会逐处比对 —— 改的时候三处一起改。
 */

export const THEME = "tty"

/** 版本号（status 命令里显示；check-config 会与 theme.json 对拍）。 */
export const THEME_VERSION = "1.1.1"

/** 标签页标题的站名缓存键。 */
export const TITLE_CACHE_KEY = "tty:site_name"

/** 会话记忆：上一场会话开始时的时间戳（epoch ms 的字符串）。开机第一行读它。 */
export const LAST_LOGIN_KEY = "tty:last_login"

/**
 * 页脚署名（tmux 状态栏右端那枚「Theme: tty」）指向的源码仓库 —— 与 theme.json 的
 * `url` 是同一个地址。仓库还没建时是空串，状态栏那截退回纯文本。
 */
export const REPO_URL = "https://github.com/akanotanin/monitor-theme-tty"

export type Me = {
  authed: boolean
  github: boolean
  site_name: string
  public_page: boolean
  /** hub 的历史保留天数（1~365，1.3.2 起默认 30）。老 hub 不给：按 7 天算。 */
  history_days?: number
}
