/**
 * 全站唯一碰 Web Storage 的地方（src 里别处不许直接写 localStorage）。
 *
 * 为什么：浏览器对站点禁用数据（隐私设置、内嵌 iframe 的第三方存储策略）时，
 * 访问 `localStorage` 会抛 SecurityError —— hub 1.4.1 的 release note 里点名的
 * 「整页空白」就是这么来的：不处理时那个异常会把调用方的整段脚本打断
 * （React 里是 effect 抛错 → 整棵树被卸载）。读写各包一层，坏掉时退化成「记不住」。
 *
 * index.html 的内联脚本与 public/title-probe.js 是另外两个上下文（普通脚本，不能
 * import 这个模块），它们各自带着同一套 try/catch；check-config 会盯着这条约定。
 */

export function readStore(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writeStore(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* 隐私模式 / 存储被禁用：这次记不住，页面照常。 */
  }
}
