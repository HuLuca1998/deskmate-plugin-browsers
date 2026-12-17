# Deskmate 浏览器管家插件

看本机所有用 agent-browser 起的浏览器，不管是谁起的（Deskmate 里的对话、终端里的 Claude / Codex、抓包脚本）。设计见 Deskmate 仓库 `docs/adr-029-浏览器管家插件.md`。

- **菜单页**：开着几个、谁起的、有头无头、在哪些页、走什么代理和出口 IP、抓包存在哪；点「截一张」看一帧；有头的能跟随窗口、提到前面；能手动关。
- **组件**：开着几个、有头几个、抓包几个，有孤儿时标红；数字变了才更新。
- **给 agent 的工具**（清单 `tools`）：`browser_list`、`browser_screenshot`、`browser_launch`、`browser_cli`（透传 agent-browser 全部命令）、`browser_close`、`capture_query`（查抓包内容，不打码）。
- **不浪费性能**：没有常驻进程，不传画面、不记操作、不定时扫进程。有人调才起：菜单页看得见时每 4 秒取一次，组件露着时 `~/.agent-browser` 有变化才扫，agent 调工具时现扫；都没有时插件不占进程。

需要 Deskmate 插件接口 3.0（`engines.deskmate: ^3.0`）。0.3.x 是 2.x 接口（常驻 hub + 本机 47981 端口），0.4.0 起不再开端口。菜单页在 sandbox iframe 中运行。

## 结构

插件接口 3.0 下插件是一组命令（`src/main.ts` 导出 `commands`），宿主有调用时才起进程，跑完闲 30 秒就退。每条命令都现扫一遍，放在全新的进程里也跑得对。

| 部分 | 在哪 | 干什么 |
| --- | --- | --- |
| 命令 | `src/main.ts` → `dist/main.js` | 页面的按钮、组件的触发器、agent 的工具各对应一条命令 |
| 扫描与动作 | `src/lib/` | 认浏览器（`procs.ts`、`scan.ts`）、调试口（`cdp.ts`）、关 / 跟随 / 置前 / 出口 IP（`actions.ts`）、工具（`tools.ts`）、查抓包（`capture.ts` + `capture.py`）、跨调用的状态（`state.ts`） |
| 菜单页 | `ui/` | 只经 `ui/api.ts` 调命令（`ctx.call`） |

| 命令 | 谁调 | 做什么 |
| --- | --- | --- |
| `list` | 菜单页，看得见时每 4 秒；别处开关了浏览器时马上 | 全部浏览器，带标签页和真实内存，回 `{ rows, summary }`（类型见 `ui/api.ts`） |
| `widget` | 清单触发器：组件露出来时、露着且 `~/.agent-browser` 有变化时 | 现扫一遍，把开着 / 有头 / 抓包 / 孤儿交给组件 |
| `shoot` | 菜单页「截一张」 | 截一帧，JPEG 用 base64 交回页面 |
| `close` · `follow` · `front` · `exitIp` · `reveal` | 菜单页按钮 | 关掉 · 跟随窗口 · 提到前面 · 查出口 IP（回 `{ ip }`）· 访达里打开抓包目录 |
| `browser_*`、`capture_query` | agent 调工具 | 同名工具；回 MCP 结果，出错回 `isError` |

- 按钮命令出错 throw 英文码（`gone`、`no proxy`、`exit-ip-unknown`…），页面收到宿主的 50214 错误，`ui/api.ts` 转成中文。
- 开了、关了浏览器的命令 `ctx.emit("changed")`，开着的菜单页马上重取；组件顺带更新（数字没变不交）。
- 页面和组件都收起来时什么都不跑；没有要在没人看时做的事（不会自动关浏览器），所以没有不带 `visible` 的定时触发。

**跨调用的状态**：经本插件起的会话记在数据目录 `launched.json`（会话没了就去掉）；查过的出口 IP、抓包文件上次的大小、上次交给组件的样子在缓存目录 `state.json`，清缓存后下次重建。0.3 的 hub 留在数据目录 `hub/` 下的令牌、端口文件，第一次运行时把里面的 `launched.json` 搬出来后整个删掉。量内存（`footprint`）每个浏览器 30 秒最多一次，缓存在进程里，进程保温时连着几次调用省得重量。

## 怎么认浏览器

一次 `ps` 拿全部进程，再按三种来源认：

1. **agent-browser 会话**：`~/.agent-browser/<名>.pid` 是守护进程，它下面的 Chrome 主进程就是这个会话的浏览器。
2. **抓包批次**：Chrome 的 `--user-data-dir` 是 `<批次>/chrome-profile`，批次目录里有 `cap.json`（gosaic 抓包脚本写的）。
3. **孤儿**：像 agent-browser 起的（用户数据目录在 `agent-browser-chrome-*` 或用的是 agent-browser 下载的 Chrome），但守护进程没了。

主人自己的 Chrome 不认。调试端口从 `<用户数据目录>/DevToolsActivePort` 读（agent-browser 用 `--remote-debugging-port=0` 起）。内存用 macOS 的 `footprint` 量（`ps` 的 RSS 把共享内存算了好几遍，偏大好几倍），每个浏览器 30 秒最多量一次。

## 坑：别让 agent-browser 把浏览器重启了

实测 agent-browser 0.27.1：对一个开着的会话发命令时，**不带它起的时候的启动参数**（`--headed`、`--proxy` 等），它会按默认参数把浏览器重启——有头变无头、代理丢掉、页面全没。所以替谁发命令都从 Chrome 命令行倒推这几样带上（`launchFlags`），发完核对 Chrome 换没换进程号。关浏览器不走 CLI，按进程号关守护进程（它会带着 Chrome 一起退、清掉会话文件），关前都核对进程还是那一个，从不 `pkill`。

## 查抓包（`capture_query`）

`batch` 给 `browser_list` 里抓包浏览器的 id（`cap:<批次名>`，正在录的），或批次目录路径（录完的）。命令调 `capture.py` 读批次里的 `traffic.mitm`：`hosts` 各域名次数 · `api` 非静态请求按方法+地址归并 · `timeline` 逐条 · `show` 请求响应的头和体全文 · `grep` 在地址和体里搜 · `ws` WebSocket 消息。录制中的文件也能读，尾部不完整就读到哪算哪。

不打码：用户 2026-12-11 定了「抓包的所有内容都可以给ai」（Deskmate product.md 第 133 条）。体默认截到 2 万字，整段回复截到 10 万字。

读 `.mitm` 要 mitmproxy 的 Python 库，插件不带：默认 `uvx --from mitmproxy` 借一份（第一次要联网下载，之后走 uv 缓存）；设了 `BROWSERS_CAPTURE_PYTHON` 就直接用那个装好 mitmproxy 的 Python。

## 开发

```bash
npm test               # 单测
npm run build          # 编进 dist/（产物提交进仓库），并把 src/lib/tools.ts 的 TOOL_SPECS 写进清单的 tools
```

在 Deskmate 仓库根目录跑 `node scripts/plugin-check.mjs <本仓库>`：无头把菜单页、组件开一遍，再看没人用时插件进程有没有退掉。可用 `AGENT_BROWSER_BIN` 指定 agent-browser 可执行文件，`AGENT_BROWSER_HOME` 换会话目录（组件的触发器只听 `~/.agent-browser`）。

## 还没做

- 抓包：起抓包浏览器（`browser_launch` 的 `capture`）、设置页的出口登记和保存期限（adr-029 §9 第 3 期）。`capture_query` 已做。
