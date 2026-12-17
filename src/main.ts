/**
 * 浏览器管家的命令（Deskmate 插件接口 3.0，adr-034）：没有常驻进程，有调用宿主才起，跑完闲 30 秒就退。
 * 每条命令都现扫一遍本机（ps + `~/.agent-browser` + 抓包批次），要留到下次的写数据 / 缓存目录（lib/state.ts）。
 * - 菜单页：看得见时每 4 秒 call("list")，按钮各对应一条命令；
 * - 组件：清单触发器在它露着时跑 widget（露出来一次、`~/.agent-browser` 有变化一次）；
 * - agent：清单 tools 里的 6 个工具，各是一条同名命令。
 * 页面拿到的错误就是这里 throw 的那句英文码，ui/api.ts 转成中文。
 */
import {
  checkExitIp,
  closeBrowser,
  followWindow,
  front,
  reveal,
  shoot,
} from "./lib/actions.ts";
import {
  type Dirs,
  findBrowser,
  markLaunched,
  rememberExitIp,
  type Summary,
  snapshot,
} from "./lib/browsers.ts";
import type { Found } from "./lib/procs.ts";
import { updateCacheState } from "./lib/state.ts";
import { callTool, type ToolDeps } from "./lib/tools.ts";
import { widgetView } from "./widget.ts";

/** 宿主给命令的 ctx 里用到的几样（真源 Deskmate server/src/plugins/runner.ts） */
export interface Ctx extends Dirs {
  signal?: AbortSignal;
  emit(topic: string, data?: unknown): Promise<void>;
  widgets: {
    update(widget: string, view: Record<string, unknown> | null): Promise<void>;
  };
}

const WIDGET = "browsers";

/**
 * 把汇总交给组件。force：组件刚露出来、会话目录变了（触发器）——宿主重启过可能没存着，照交；
 * 别的（页面 4 秒一次的 list）和上次交的一样就不交。
 */
export async function showWidget(
  ctx: Ctx,
  summary: Summary | undefined,
  force: boolean,
): Promise<void> {
  const view = widgetView(summary);
  const key = JSON.stringify(view);
  let same = false;
  updateCacheState(ctx.cacheDir, (s) => {
    same = s.widget === key;
    s.widget = key;
  });
  if (same && !force) return;
  await ctx.widgets.update(WIDGET, view).catch(() => {});
}

/** 开了、关了浏览器：开着的页面马上重取，组件跟着变 */
async function changed(ctx: Ctx): Promise<void> {
  const { summary } = await snapshot(ctx, false);
  await showWidget(ctx, summary, false);
  await ctx.emit("changed", summary).catch(() => {});
}

const args = (params: unknown): Record<string, unknown> =>
  params && typeof params === "object" && !Array.isArray(params)
    ? (params as Record<string, unknown>)
    : {};

function idOf(params: unknown): string {
  const id = args(params).id;
  if (typeof id !== "string" || !id || id.length > 300)
    throw new Error("bad id");
  return id;
}

async function mustFind(params: unknown): Promise<Found> {
  const f = await findBrowser(idOf(params));
  if (!f) throw new Error("gone");
  return f;
}

function toolDeps(ctx: Ctx): ToolDeps {
  return {
    list: async (withTabs) => {
      const r = await snapshot(ctx, withTabs);
      await showWidget(ctx, r.summary, false);
      return r.rows;
    },
    find: findBrowser,
    launched: (session) => markLaunched(ctx.dataDir, session, "Deskmate"),
    changed: () => changed(ctx),
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  };
}

const tool =
  (name: string) =>
  (params: unknown, ctx: Ctx): Promise<unknown> =>
    callTool(toolDeps(ctx), name, args(params));

export const commands = {
  /** 菜单页：全部浏览器，带标签页和真实内存 */
  async list(_params: unknown, ctx: Ctx) {
    const { rows, summary } = await snapshot(ctx, true);
    await showWidget(ctx, summary, false);
    return { rows, summary };
  },

  /** 触发器：组件露出来、`~/.agent-browser` 有变化 */
  async widget(_params: unknown, ctx: Ctx) {
    let summary: Summary | undefined;
    try {
      summary = (await snapshot(ctx, false)).summary;
    } catch {}
    await showWidget(ctx, summary, true);
  },

  /** 截一张（默认当前页），JPEG 用 base64 交回页面 */
  async shoot(params: unknown) {
    const tab = args(params).tab;
    const shot = await shoot(
      await mustFind(params),
      typeof tab === "string" ? tab : undefined,
    );
    return {
      at: shot.at,
      tabId: shot.tabId,
      data: shot.jpeg.toString("base64"),
    };
  },

  async close(params: unknown, ctx: Ctx) {
    await closeBrowser(await mustFind(params));
    await changed(ctx);
    return { ok: true };
  },

  /** 有头的：清掉固定视口，页面跟着窗口大小走 */
  async follow(params: unknown) {
    await followWindow(await mustFind(params));
    return { ok: true };
  },

  /** 有头的：把窗口提到前面 */
  async front(params: unknown) {
    await front(await mustFind(params));
    return { ok: true };
  },

  /** 经它的代理查一次出口 IP（抓包浏览器的代理是本机 mitm，查到的就是上游的出口） */
  async exitIp(params: unknown, ctx: Ctx) {
    const f = await mustFind(params);
    if (!f.proxyServer) throw new Error("no proxy");
    const ip = await checkExitIp(f.proxyServer).catch(() => undefined);
    if (!ip) throw new Error("exit-ip-unknown");
    rememberExitIp(ctx.cacheDir, f.id, ip);
    return { ip };
  },

  /** 在访达里打开抓包目录（只给扫出来的目录，不收外面传的路径） */
  async reveal(params: unknown) {
    const f = await mustFind(params);
    if (f.origin.kind !== "capture") throw new Error("no capture dir");
    await reveal(f.origin.cap.dir);
    return { ok: true };
  },

  browser_list: tool("browser_list"),
  browser_screenshot: tool("browser_screenshot"),
  browser_launch: tool("browser_launch"),
  browser_cli: tool("browser_cli"),
  browser_close: tool("browser_close"),
  capture_query: tool("capture_query"),
};
