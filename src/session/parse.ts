/**
 * 命令行解析与补全。命令表就是 help 里那一张 —— 加命令时两处一起改。
 */

export type Parsed = { name: string; args: string[]; raw: string }

export const COMMANDS = [
  "ls",
  "cat",
  "top",
  "ping",
  "charts",
  "grep",
  "map",
  "status",
  "help",
  "history",
  "clear",
] as const

/** 需要「一台机器」作为参数的几个命令（补全用）。 */
export const NODE_ARG_COMMANDS = new Set(["cat", "ping", "charts"])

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
 * Tab 补全：命令名（第一个词）与节点名（cat/ping/charts 的第二个词）。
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
    pool = [...COMMANDS]
    prefix = tokens[0] ?? ""
  } else if (tokens.length === 1 && trailingSpace) {
    if (!NODE_ARG_COMMANDS.has(tokens[0])) return { next: null, candidates: [] }
    pool = nodeNames
    base = tokens[0]
  } else if (tokens.length === 2 && !trailingSpace && NODE_ARG_COMMANDS.has(tokens[0])) {
    pool = nodeNames
    prefix = tokens[1]
    base = tokens[0]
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
