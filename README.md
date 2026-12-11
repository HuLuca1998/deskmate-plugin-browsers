# Deskmate 浏览器管家插件

看本机所有用 agent-browser 起的浏览器，不管是谁起的（Deskmate 里的对话、终端里的 Claude / Codex、抓包脚本）。设计见 Deskmate 仓库 `docs/adr-029-浏览器管家插件.md`。

- **菜单页**：开着几个、谁起的、有头无头、在哪些页、走什么代理和出口 IP、抓包存在哪；点「截一张」看一帧；有头的能跟随窗口、提到前面；能手动关。
- **组件**：开着几个、有头几个、抓包几个，有孤儿时标红；数字变了才更新。
- **给 agent 的工具**（MCP）：`browser_list`、`browser_screenshot`、`browser_launch`、`browser_cli`（透传 agent-browser 全部命令）、`browser_close`。
- **不浪费性能**：不传画面、不记操作、不定时扫进程。会话目录有变化才扫一次；菜单页开着时才取标签页、量内存。

需要 Deskmate 插件接口 1.12（`engines.deskmate: ^1.12`：清单里 `${plugin}` 和 `keepAlive`）。

## 结构

| 部分 | 在哪 | 干什么 |
| --- | --- | --- |
| hub | `src/hub/` → `dist/hub/main.js` | Node 进程，Deskmate 按清单 `contributes.mcp` 起它（插件开着就在）。stdin/stdout 是 MCP；同时在 `127.0.0.1:47981` 给页面和组件开接口 |
| 后台 | `src/main.ts` | 沙箱里，只订 hub 的推送，更新组件 |
| 菜单页 | `ui/` | 只经 `ui/api.ts` 和 hub 说话 |

## 怎么认浏览器

一次 `ps` 拿全部进程，再按三种来源认：

1. **agent-browser 会话**：`~/.agent-browser/<名>.pid` 是守护进程，它下面的 Chrome 主进程就是这个会话的浏览器。
2. **抓包批次**：Chrome 的 `--user-data-dir` 是 `<批次>/chrome-profile`，批次目录里有 `cap.json`（gosaic 抓包脚本写的）。
3. **孤儿**：像 agent-browser 起的（用户数据目录在 `agent-browser-chrome-*` 或用的是 agent-browser 下载的 Chrome），但守护进程没了。

主人自己的 Chrome 不认。调试端口从 `<用户数据目录>/DevToolsActivePort` 读（agent-browser 用 `--remote-debugging-port=0` 起）。内存用 macOS 的 `footprint` 量（`ps` 的 RSS 把共享内存算了好几遍，偏大好几倍），每个浏览器 30 秒最多量一次。

## 坑：别让 agent-browser 把浏览器重启了

实测 agent-browser 0.27.1：对一个开着的会话发命令时，**不带它起的时候的启动参数**（`--headed`、`--proxy` 等），它会按默认参数把浏览器重启——有头变无头、代理丢掉、页面全没。所以 hub 替谁发命令都从 Chrome 命令行倒推这几样带上（`launchFlags`），发完核对 Chrome 换没换进程号。关浏览器不走 CLI，按进程号关守护进程（它会带着 Chrome 一起退、清掉会话文件），关前都核对进程还是那一个，从不 `pkill`。

## 接口（只认 `Origin: deskmate-plugin://browsers`）

| 方法 | 路径 | 回 |
| --- | --- | --- |
| GET | `/api/browsers` | `{ rows: BrowserRow[], summary }`（类型见 `ui/api.ts`） |
| GET | `/api/events?who=page\|widget` | SSE，有变化推 `changed`（带 summary）。`who=page` 连着时 hub 每 4 秒取一次标签页 |
| POST | `/api/browsers/:id/shot?tab=` | 截一张，回 `{ at, tabId, bytes }` |
| GET | `/api/browsers/:id/shot` | 最近一张 JPEG |
| POST | `/api/browsers/:id/close` · `follow` · `front` · `exit-ip` · `reveal` | 关掉 · 跟随窗口 · 提到前面 · 查出口 IP（回 `{ ip }`）· 访达里打开抓包目录 |

错误回 `{ error: "<英文码>" }`，`ui/api.ts` 转成中文。

## 开发

```bash
npm test               # 单测
npm run build          # 编进 dist/（产物提交进仓库）
```

本机调试 hub：`BROWSERS_HUB_PORT=47989 BROWSERS_ALLOW_ORIGIN=http://localhost:5173 node src/hub/main.ts`（stdin 关了它就退）。别的环境变量：`AGENT_BROWSER_HOME`（会话目录）、`AGENT_BROWSER_BIN`、`BROWSERS_HUB_DIR`（hub 自己的状态）。

## 还没做

- 抓包：`capture_query`（查抓包内容）、起抓包浏览器、设置页的出口登记和保存期限（adr-029 §9 第 3 期）。
