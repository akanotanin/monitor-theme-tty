/**
 * 命令行解析与补全。**命令表只有这一份**：help 的行、man 的正文、Tab 补全的候选
 * 都从 `COMMANDS` 长出来 —— 加一条命令只改这里（再加一个 CommandOutput 分支）。
 *
 * `hidden` 是彩蛋命令：Tab 补全里有、help 表里不列（谁猜得到算谁的）。
 */

export type Parsed = { name: string; args: string[]; raw: string }

export type CommandInfo = {
  name: string
  /** help 表左侧的用法字样（也是最短的签名）——man 页面的「用法」行同用。 */
  usage: string
  /** help 表右侧的一句话。 */
  summary: string
  /** 彩蛋命令：Tab 补全里有、help 表里不列。 */
  hidden?: boolean
  /** man 页面正文：一段一段的纯文本。 */
  man: string[]
  /** 示例命令（拿站里第一台机器的真名现场拼；点一下就执行）。用不上就忽略入参。 */
  example?: (first: string) => string
}

export const COMMANDS: CommandInfo[] = [
  {
    name: "ls",
    usage: "ls [筛选]",
    summary: "列出节点（cpu / 内存 / 磁盘进度条 + 运行时长 + 网速）",
    example: (first) => `ls ${first}`,
    man: [
      "把机群列成一张表：st 状态、name 名字、cc 国家、cpu / mem / disk 三根进度条、up 运行时长、net 实时网速。",
      "带上词就是筛选（与 grep 同一套）：ls 东京 只看名字、地区或系统里带「东京」的机器。",
      "列表是活的 —— 推送每几秒一次，进度条与读数自己走，不用重跑命令。点名字 = cat 这台机器。",
    ],
  },
  {
    name: "cat",
    usage: "cat <节点>",
    summary: "查看一台机器的详情",
    example: (first) => `cat ${first}`,
    man: [
      "打印一台机器的活视图：uptime 与负载、CPU、内存、swap、磁盘、实时网速、今日流量、价格与备注。",
      "节点名支持模糊匹配（名字、地区、系统都能对上）；Tab 补全，或直接点列表里的名字。",
      "离线机器会多一行 last：离最后一次上报过去了多久 —— 时长按 hub 的时钟算，访客电脑时钟不准也不影响。",
    ],
  },
  {
    name: "health",
    usage: "health",
    summary: "巡检：离线、高负载、即将到期与流量告警",
    example: () => "health",
    man: [
      "把机群里需要人管的事收成一张巡检单：离线机器、CPU / 内存 / 磁盘高负载、14 天内到期、流量用掉九成。",
      "有告警时命令返回 [1] ERR，全部正常返回 [0] OK —— 和真的巡检脚本一样可以拿来做判断。",
      "离线时长按 hub 的时钟算；高负载只看在线且有实时指标的机器。",
    ],
  },
  {
    name: "top",
    usage: "top",
    summary: "机群概览（在线数、最忙的一台、总网速 + 走势）",
    man: [
      "一行一台的机群汇总：在线台数、CPU 最忙的那台、合计网速与它自己攒的走势线、今日 / 累计流量、月度预算。",
      "走势线画的是你打开页面之后攒下的采样（每次推送一个点）——刚进来时是空的，那是正常的。",
    ],
  },
  {
    name: "ping",
    usage: "ping <节点>",
    summary: "三网延迟（每条线路一行火花线 + min/avg/max）",
    example: (first) => `ping ${first}`,
    man: [
      "取最近 24 小时的探测样本，按线路画火花线，行尾给 min / avg / max 与丢包率。",
      "火花线是缩略图：纵轴按这条线路自己的 min~max 拉伸，只回答「稳不稳」。没配探测任务的机器会明说。",
    ],
  },
  {
    name: "charts",
    usage: "charts <节点>",
    summary: "资源走势（CPU / 内存 / 网络，24 小时）",
    example: (first) => `charts ${first}`,
    man: [
      "最近 24 小时的 CPU、内存、网络收发走势（火花线），行尾是此刻的读数。",
      "开了 swap 的机器会多画一行 swap —— 老 hub 的历史里没有 swap，就只画四行。",
    ],
  },
  {
    name: "grep",
    usage: "grep <词>",
    summary: "在名字 / 地区 / 系统里搜",
    example: (first) => `grep ${first}`,
    man: [
      "全字段搜索：名字、国家 / 地区、系统、分组、公开备注都能命中，结果就是一张 ls 表。",
      "与 ls <词> 是同一个筛选：grep 说得明白一点，ls 顺手一点。",
    ],
  },
  {
    name: "map",
    usage: "map",
    summary: "世界地图（字符画）",
    man: [
      "96×24 的字符世界地图：海岸线用方块字符画成细线，每台机器按国家（或城市）落一枚点。",
      "● 在线、○ 离线；同一格里的多台机器画在一起 —— 地图只回答「在哪」，台数看图头那行。",
    ],
  },
  {
    name: "status",
    usage: "status",
    summary: "会话与站点信息",
    man: [
      "这场会话的体检：站点名、主题版本、节点台数、实时通道状态（websocket / 轮询）、hub 的历史保留天数、访客身份。",
      "画面看着没在动时先跑一下它 —— stream 那行会告诉你数据是走着还是断了。",
    ],
  },
  {
    name: "neofetch",
    usage: "neofetch",
    summary: "站点名片（字符 logo + 机群合计）",
    man: [
      "把站点压成一张名片：窗口 logo + 机群合计（台数、内存、swap、磁盘、网速、最久在线的机器、预算）。",
      "合计只统计此刻在线的机器 —— 离线机器的读数没有上报，算进去会失真。",
    ],
  },
  {
    name: "man",
    usage: "man <命令>",
    summary: "查某条命令的手册页",
    example: () => "man cat",
    man: [
      "用法同 Unix 的 man：man cat 看 cat 的说明、示例与相关命令。",
      "参数可以 Tab 补全；不写参数就提醒你补一个 —— 万物皆可 man，连 man 自己也可以。",
    ],
  },
  {
    name: "history",
    usage: "history",
    summary: "这场会话敲过的命令",
    man: [
      "按时间顺序列出这场会话里执行过的命令（最近的在最下面），带编号。",
      "历史只活在本次会话里：刷新页面就是一场新会话。↑↓ 翻的也是同一份。",
    ],
  },
  {
    name: "clear",
    usage: "clear",
    summary: "清屏（Ctrl+L 也行）",
    man: [
      "把抄本清空，只留提示行。快捷键：Ctrl+L。",
      "清掉的内容不会回来，但会话本身不受影响 —— 连接、历史、输入框都还在。",
    ],
  },
  {
    name: "help",
    usage: "help",
    summary: "这张表",
    man: [
      "列出所有命令与一句话说明，带下划线的示例点一下就直接执行。",
      "想看细节就 man <命令>；另外还藏着几条没列在这里的 —— 路过的老 Unix 用户应该猜得到。",
    ],
  },
  {
    name: "motd",
    usage: "motd",
    summary: "重新打印登录横幅",
    hidden: true,
    man: ["登录时自动执行一次：站点名、版本、机群概况、网速与快捷命令。清屏以后想再看一遍就敲它。"],
  },
  {
    name: "whoami",
    usage: "whoami",
    summary: "你是谁",
    hidden: true,
    man: ["回答你是谁：公开页上永远是 visitor —— 就算站长登录着看，这里也只看公开接口。"],
  },
  {
    name: "pwd",
    usage: "pwd",
    summary: "当前目录",
    hidden: true,
    man: ["打印当前目录。访客永远在 /home/visitor。"],
  },
  {
    name: "uname",
    usage: "uname [-a]",
    summary: "会话所在的主机",
    hidden: true,
    man: ["打印本站“主机”的内核信息 —— 其实是主题自己编的，不必太当真。"],
  },
  {
    name: "date",
    usage: "date",
    summary: "本地时间",
    hidden: true,
    man: ["打印访客浏览器的本地时间（不是 hub 的时间）。"],
  },
  {
    name: "echo",
    usage: "echo <文本>",
    summary: "把参数原样打出来",
    hidden: true,
    man: ["终端里最老实的一条命令：把参数原样打印出来。"],
  },
  {
    name: "ssh",
    usage: "ssh <地址>",
    summary: "重新连本站（已经连着）",
    hidden: true,
    man: ["你已经在这场 ssh 会话里了 —— 再 ssh 一次只会得到一句提醒。"],
  },
  {
    name: "sudo",
    usage: "sudo <命令>",
    summary: "以 root 跑一条命令（试试看）",
    hidden: true,
    man: ["以 root 跑一条命令 —— 本站对访客是只读的，所以结果永远是那句经典的拒绝。"],
  },
  {
    name: "exit",
    usage: "exit",
    summary: "结束会话（片刻后自动重新登录）",
    hidden: true,
    man: [
      "断开这场会话（与 ssh 里一样），片刻之后自动重新登录：新的 Last login、重新挂载机群、重新打印 motd。",
      "别名：logout。",
    ],
  },
  {
    name: "logout",
    usage: "logout",
    summary: "exit 的别名",
    hidden: true,
    man: ["同 exit。"],
  },
]

/** 全部命令名（含彩蛋）——Tab 补全的候选池。 */
export const COMMAND_NAMES = COMMANDS.map((c) => c.name)

/** 需要「一台机器」作为参数的几个命令（补全用）。 */
export const NODE_ARG_COMMANDS = new Set(["cat", "ping", "charts"])

/** help 的分组：命令表本身仍是唯一来源，这里只决定展示顺序。 */
export const COMMAND_GROUPS: { label: string; names: string[] }[] = [
  { label: "fleet", names: ["ls", "top", "health", "map", "neofetch"] },
  { label: "inspect", names: ["cat", "ping", "charts", "grep"] },
  { label: "session", names: ["status", "man", "history", "clear", "help"] },
]

/** 缺参数 / 不认识 / sudo 这类注定失败的命令，prompt 行挂 [1] ERR。 */
export function hasUsageError(p: Parsed): boolean {
  const known = COMMANDS.some((c) => c.name === p.name)
  if (!known) return true
  if (p.name === "sudo") return true
  if (p.name === "cat" || p.name === "ping" || p.name === "charts" || p.name === "grep" || p.name === "man") {
    return p.args.length === 0
  }
  return false
}

export function parse(input: string): Parsed {
  const parts = input.trim().split(/\s+/)
  return { name: (parts[0] ?? "").toLowerCase(), args: parts.slice(1), raw: input.trim() }
}

/** 最长公共前缀（补全用）。 */
function commonPrefix(words: string[]): string {
  if (!words.length) return ""
  let prefix = words[0]
  for (const w of words) {
    while (!w.toLowerCase().startsWith(prefix.toLowerCase())) prefix = prefix.slice(0, -1)
    if (!prefix) break
  }
  return prefix
}

/**
 * Tab 补全：命令名（第一个词）、节点名（cat/ping/charts 的第二个词）、命令名（man 的参数）。
 * 唯一命中 → 补全（带尾随空格，好接着打参数）；多命中 → 补到公共前缀，前缀补不动了
 * 就把候选交还给调用方列出来（bash 的两段式行为）。
 */
export function complete(input: string, nodeNames: string[]): { next: string | null; candidates: string[] } {
  const trailingSpace = /\s$/.test(input)
  const tokens = input.trim() ? input.trim().split(/\s+/) : []

  let pool: string[] = []
  let prefix = ""
  let base = "" // 已经确定的那几段（补全后拼回去）
  if (tokens.length === 0 || (tokens.length === 1 && !trailingSpace)) {
    pool = [...COMMAND_NAMES]
    prefix = tokens[0] ?? ""
  } else if (tokens.length === 1 && trailingSpace) {
    if (tokens[0] === "man") pool = [...COMMAND_NAMES]
    else if (NODE_ARG_COMMANDS.has(tokens[0])) pool = nodeNames
    else return { next: null, candidates: [] }
    base = tokens[0]
  } else if (tokens.length === 2 && !trailingSpace && NODE_ARG_COMMANDS.has(tokens[0])) {
    pool = nodeNames
    prefix = tokens[1]
    base = tokens[0]
  } else if (tokens.length === 2 && !trailingSpace && tokens[0] === "man") {
    pool = [...COMMAND_NAMES]
    prefix = tokens[1]
    base = "man"
  } else {
    return { next: null, candidates: [] }
  }

  const hits = pool.filter((w) => w.toLowerCase().startsWith(prefix.toLowerCase()))
  if (!hits.length) return { next: null, candidates: [] }
  if (hits.length === 1) return { next: `${base ? base + " " : ""}${hits[0]} `, candidates: [] }
  const cp = commonPrefix(hits)
  if (cp.length > prefix.length) return { next: `${base ? base + " " : ""}${cp}`, candidates: [] }
  return { next: null, candidates: hits }
}
