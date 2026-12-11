# Deskmate 浏览器管家插件

看本机所有用 agent-browser 起的浏览器，不管是谁起的（Deskmate 里的对话、终端里的 Claude / Codex、抓包脚本）。设计见 Deskmate 仓库 `docs/adr-029-浏览器管家插件.md`。

- **菜单页**：开着几个、谁起的、有头无头、在哪些页、走什么代理和出口 IP、抓包存在哪；点「截一张」看一帧；有头的能跟随窗口、提到前面；能手动关。
- **组件**：开着几个、有头几个、抓包几个，有孤儿时标红；数字变了才更新。
- **给 agent 的工具**（MCP）：`browser_list`、`browser_screenshot`、`browser_launch`、`browser_cli`（透传 agent-browser 全部命令）、`browser_close`、`capture_query`（查抓包内容，不打码）。
- **不浪费性能**：不传画面、不记操作、不定时扫进程。会话目录有变化才扫一次；菜单页开着时才取标签页、量内存。

需要 Deskmate 插件接口 2.0（`engines.deskmate: ^2.0`）。菜单页在 sandbox iframe 中运行，清单无需声明主机权限。

## 结构

| 部分 | 在哪 | 干什么 |
| --- | --- | --- |
| hub | `src/hub/` → `dist/hub/main.js` | Node 进程，Deskmate 按清单 `contributes.mcp` 起它（插件开着就在）。stdin/stdout 是 MCP；同时在本机回环地址给页面和组件开接口 |
| 后台 | `src/main.ts` | Node 后台，给菜单页提供 hub 连接凭据，并订阅 hub 推送来更新组件 |
| 菜单页 | `ui/` | 只经 `ui/api.ts` 和 hub 说话 |

## 怎么认浏览器

一次 `ps` 拿全部进程，再按三种来源认：

1. **agent-browser 会话**：`~/.agent-browser/<名>.pid` 是守护进程，它下面的 Chrome 主进程就是这个会话的浏览器。
2. **抓包批次**：Chrome 的 `--user-data-dir` 是 `<批次>/chrome-profile`，批次目录里有 `cap.json`（gosaic 抓包脚本写的）。
3. **孤儿**：像 agent-browser 起的（用户数据目录在 `agent-browser-chrome-*` 或用的是 agent-browser 下载的 Chrome），但守护进程没了。

主人自己的 Chrome 不认。调试端口从 `<用户数据目录>/DevToolsActivePort` 读（agent-browser 用 `--remote-debugging-port=0` 起）。内存用 macOS 的 `footprint` 量（`ps` 的 RSS 把共享内存算了好几遍，偏大好几倍），每个浏览器 30 秒最多量一次。

## 坑：别让 agent-browser 把浏览器重启了

实测 agent-browser 0.27.1：对一个开着的会话发命令时，**不带它起的时候的启动参数**（`--headed`、`--proxy` 等），它会按默认参数把浏览器重启——有头变无头、代理丢掉、页面全没。所以 hub 替谁发命令都从 Chrome 命令行倒推这几样带上（`launchFlags`），发完核对 Chrome 换没换进程号。关浏览器不走 CLI，按进程号关守护进程（它会带着 Chrome 一起退、清掉会话文件），关前都核对进程还是那一个，从不 `pkill`。

## 本机 HTTP 接口

hub 只监听 `127.0.0.1`，并校验 `Host` 以防 DNS 重绑定。CORS 接受 2.0 iframe 的 `Origin: null`、旧的 `deskmate-plugin://browsers` 和显式配置的调试来源。任何 opaque origin 都可能发出 `null`，实际读取、截图和操作请求均需令牌。预检只返回 CORS 响应。

hub 的令牌、端口和发起人记录存放在状态目录。状态目录优先用 `BROWSERS_HUB_DIR`，其次用宿主提供的 `$DESKMATE_PLUGIN_DATA_DIR/hub`（后台用 `ctx.dataDir/hub`），最后回退到 `~/.deskmate/cache/plugins/browsers/hub`。由宿主提供数据目录时，清缓存不会删除 hub 的状态文件。hub 优先监听 `BROWSERS_HUB_PORT` 指定的端口。未指定时，`DESKMATE_MODE=normal` 或未设置运行模式用 `47981`，`dev` 和 `test` 用 `0` 让系统分配端口。

hub 监听成功后原子写入实际端口到 `port` 文件，正常退出时删除它。`port` 和随机令牌文件 `http-token` 的权限均为 `0600`。后台每次连接或重连 SSE 时读取这两个文件，尚未就绪时每 3 秒重试。菜单页用 `ctx.call("browsers.hubAccess")` 从自己的后台取得端口和令牌，通过 `Authorization: Bearer <token>` 发送。原生 EventSource 无法设置请求头，因此仅 `GET /api/events` 也接受 `token` 查询参数。

| 方法 | 路径 | 回 |
| --- | --- | --- |
| GET | `/api/browsers` | `{ rows: BrowserRow[], summary }`（类型见 `ui/api.ts`） |
| GET | `/api/events?who=page\|widget` | SSE，有变化推 `changed`（带 summary）。`who=page` 连着时 hub 每 4 秒取一次标签页 |
| POST | `/api/browsers/:id/shot?tab=` | 截一张，回 `{ at, tabId, bytes }` |
| GET | `/api/browsers/:id/shot` | 最近一张 JPEG |
| POST | `/api/browsers/:id/close` · `follow` · `front` · `exit-ip` · `reveal` | 关掉 · 跟随窗口 · 提到前面 · 查出口 IP（回 `{ ip }`）· 访达里打开抓包目录 |

错误回 `{ error: "<英文码>" }`，`ui/api.ts` 转成中文。

## 查抓包（`capture_query`）

`batch` 给 `browser_list` 里抓包浏览器的 id（`cap:<批次名>`，正在录的），或批次目录路径（录完的）。hub 调 `capture.py` 读批次里的 `traffic.mitm`：`hosts` 各域名次数 · `api` 非静态请求按方法+地址归并 · `timeline` 逐条 · `show` 请求响应的头和体全文 · `grep` 在地址和体里搜 · `ws` WebSocket 消息。录制中的文件也能读，尾部不完整就读到哪算哪。

不打码：用户 2026-12-11 定了「抓包的所有内容都可以给ai」（Deskmate product.md 第 133 条）。体默认截到 2 万字，整段回复截到 10 万字。

读 `.mitm` 要 mitmproxy 的 Python 库，插件不带：默认 `uvx --from mitmproxy` 借一份（第一次要联网下载，之后走 uv 缓存）；设了 `BROWSERS_CAPTURE_PYTHON` 就直接用那个装好 mitmproxy 的 Python。

## 开发

```bash
npm test               # 单测
npm run build          # 编进 dist/（产物提交进仓库）
```

独立调试时可以用临时目录，并让系统分配端口（stdin 关了 hub 就退）：

```bash
scratch=$(mktemp -d)
mkdir -p "$scratch/sessions"
DESKMATE_MODE=dev BROWSERS_HUB_DIR="$scratch/hub" BROWSERS_HUB_PORT=0 \
  AGENT_BROWSER_HOME="$scratch/sessions" \
  BROWSERS_ALLOW_ORIGIN=http://localhost:5173 node src/hub/main.ts
```

直接请求调试 hub 时，从 `$scratch/hub` 读取端口和令牌，并在请求中发送令牌。可用 `AGENT_BROWSER_BIN` 指定 agent-browser 可执行文件。

## 还没做

- 抓包：起抓包浏览器（`browser_launch` 的 `capture`）、设置页的出口登记和保存期限（adr-029 §9 第 3 期）。`capture_query` 已做。
