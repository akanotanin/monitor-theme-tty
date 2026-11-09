# tty v2

![首页](preview.png)

极简探针（Monitor）的第三方主题。**整站不是一个网页，而是一台开着 ssh 会话的终端**：
顶部是 tmux 窗口栏，中间是会自己生长的抄本，底部是一条真能敲的命令行和 tmux 状态栏。

v2 重写了视觉系统与页面骨架：严格按 Developer Terminal 的五色语义，桌面端收进一个真正的
终端窗口里，落地先给登录横幅（MOTD）和机群快照，`ls` 才展开完整机群。

## 预览

**`ls` —— 48 台机器，活的进度条**

![ls](preview-session.png)

**`top` —— 机群概览**

![top](preview-top.png)

**`map` —— 字符世界地图**

![map](preview-map.png)

**`neofetch` —— 站点名片**

![neofetch](preview-neofetch.png)

**移动端** —— 同一个终端窗口，缩成单列

<img src="preview-mobile.png" alt="移动端" width="320">

## 设计口径

这一版把「终端」当成一套严格的设计系统，而不是一层皮肤：

- **一个窗口**：顶部 44px 的 tmux 窗口栏（`tty` / `visitor@site` / `0:shell` `1:ls` `2:top`
  `3:map` `4:help` / `LIVE`），中间是可滚动的抄本，底部是固定命令行与 28px 状态栏；
- **五色，只做语义**：

  | 颜色 | 值 | 用途 |
  | --- | --- | --- |
  | 荧光绿 | `#4AF626` | 输出、正常、prompt 命令、成功 |
  | 青 | `#8BE9FD` | 用户名、节点名、路径、链接 |
  | 品红 | `#FF79C6` | 错误、离线、危险 |
  | 琥珀 | `#FFB86C` | 数字、读数、警告 |
  | 蓝灰 | `#6272A4` | 注释、次要信息、非活动项 |

- **命令 + 输出成对**：每条命令是一行 `prompt + 命令`，行尾挂一个 `[0] OK` / `[1] ERR`
  徽标；输出放在左侧 1px 细轨后面，像一段真实的 stdout；
- **MOTD**：登录时自动打印站点名、版本、在线台数、实时网速、预算和快捷命令，不自动 `ls`；
- **只有字符**：没有图片、渐变、玻璃拟态、投影、大圆角；进度条用 `█`/`░`，分隔用
  `────`，状态用 `●`/`○`，动效只保留光标闪烁和开机行出现；
- **字体随包**：JetBrains Mono 全量字形（400/500），字符画用到的方块、框线、箭头都在
  字体内；离线可用，不连任何字体 CDN（见 [FONTS.md](FONTS.md)）；
- **移动端**：整页缩成单列终端窗口，顶部窗口栏横向滚动，表格收成 `st / name / loc / cpu / up`，
  底部命令行与状态栏始终在拇指可达的位置。

## 能敲什么

| 命令 | 干什么 |
| --- | --- |
| `ls [筛选]` | 列出节点：CPU / 内存 / 磁盘进度条、运行时长、实时网速；带词就是筛选 |
| `cat <节点>` | 单机详情：uptime/负载、CPU、内存、swap、磁盘、网络、今日/本月流量、价格、备注 |
| `top` | 机群概览：在线数、最忙节点、总网速 + 走势、今日/累计流量、月度预算 |
| `health` | 巡检：离线、CPU/内存/磁盘高负载、即将到期、流量告警；有告警时返回 `[1] ERR` |
| `ping <节点>` | 三网延迟：每条线路一行火花线 + min/avg/max + 丢包率 |
| `charts <节点>` | 24 小时 CPU / 内存 / swap / 磁盘 / 网络走势（火花线） |
| `grep <词>` | 在名字、地区、系统、分组、公开备注里搜索，结果仍是一张 `ls` 表 |
| `map` | 96×24 字符世界地图，海岸线用 2×2 子像素方块画成细线 |
| `status` | 会话与站点体检：站点名、主题版本、节点数、实时通道状态、历史保留天数 |
| `neofetch` | 站点名片：窗口 logo + 机群合计 + 五色色板 |
| `man <命令>` | 某条命令的手册页（用法 / 说明 / 示例 / 相关命令） |
| `history` / `clear` | 本场会话的历史 / 清屏（`Ctrl+L` 也行） |
| `help` | 命令总表；带下划线的示例点一下就直接执行 |

输入 `help` 看全表。还有几条没列进 `help` 的彩蛋命令：`whoami`、`pwd`、`uname`、`date`、
`echo`、`ssh`、`motd`、`sudo`、`exit` / `logout`，Tab 补全里翻得到。

## 交互

- **命令行是真的**：真 `<input>`，手机正常唤起键盘，支持中文输入法；光标块按字符宽度自己画；
- **补全与历史**：↑↓ 翻历史、Tab 补全命令与节点名、`Ctrl+C` 中断、`Ctrl+L` 清屏、`Esc` 清空当前行；
- **点输出**：`ls` / `top` / `health` 里的节点名点一下 = 替你执行 `cat <节点>`；`cat`、`help`、`man`
  里的示例命令点一下就执行；
- **直接开打**：页面没聚焦时敲任意可打印字符，自动聚焦输入框并把这个字符补进去；
- **tail -f**：新输出出现时自动滚到底；你往上翻着看的时候，后台数据刷新不会把你拽回去，
  右下角会出现 `↓ follow`；
- **`exit` 重连**：像 ssh 一样断开，片刻后自动重新登录：新的 `Last login`、重新挂载机群、
  重新打印 MOTD；
- **窗口标签**：`1:ls`、`2:top`、`3:map`、`4:help` 是快捷命令，点一下真的执行，当前窗口带 `*`；
- **离线时长按 hub 的时钟算**：用 `last_seen_ago`，访客电脑时钟不准也不影响（老 hub 回退到
  `last_seen`）；
- **两处动效**：光标闪烁（1.06s `steps()`）与开机行逐行出现；系统开了「减弱动态效果」就静止。

## 安装

首次安装从 Releases 下载 `theme.tar.gz`，上传到探针后台的主题页；后续可在主题卡片上从
GitHub 更新。

兼容 hub 1.3.x 起。1.4.0 / 1.4.1 的能力（可选 gzip 推送帧、`last_seen_ago` 离线时长、
四份站点图标兜底、切回前台丢弃在途请求、历史指标新字段）都已跟进，老 hub 上自动回落。

## 开发

```bash
npm install
npm run dev          # 本地开发；MONITOR_HUB=https://your-hub npm run dev 可对着真 hub
npm run build        # 产出 dist/
npm test             # lib 层单测（Node 直跑，无框架）
npm run check        # 清单 / 缓存键 / 字体 / 图标一致性检查
npm run package      # 打 theme.tar.gz + sha256
```

没有 hub 也能看：仓库带了一份 48 台的演示机群，`tools/serve.mjs` 会把 `/api/*` 和
`/api/ws` 都桩出来（含 24 小时指标与三网探测样本）。

```bash
node tools/make-demo-nodes.mjs > tools/demo_nodes.json   # 可复现地重建演示数据
SITE_NAME=monitor node tools/serve.mjs 18765 '' tools/demo_nodes.json
# 打开 http://127.0.0.1:18765/
```

取景工具：`tools/shot_tty.mjs`（打开页面、逐条执行命令并截图，包含手机机位）。
`tools/verify_session.mjs` 等旧版验收脚本是 v1 时代的断言，v2 的 DOM 与启动流程已经变化，
它们只作为历史参考保留。

## 许可

代码 MIT（见 [LICENSE](LICENSE)）。随包字体为 JetBrains Mono，OFL-1.1（见
[FONTS.md](FONTS.md)）。
