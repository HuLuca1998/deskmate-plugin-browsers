/**
 * 浏览器管家的后台（Deskmate Node runner 调 activate）：
 * 订 hub 的推送（who=widget，不会让 hub 去取标签页），数字变了就更新首页 / 灵动岛组件。
 * 干活的是 hub（清单 contributes.mcp，插件开着就在），见 Deskmate adr-029 §3。
 */
import { setTimeout as delay } from "node:timers/promises";
import { hubDir, readHubAccess } from "./hub/connection.ts";
import { readSummary, widgetView } from "./widget.ts";

interface HostContext {
  cacheDir: string;
  handle(method: string, fn: (params: unknown) => unknown): () => boolean;
  onDispose(fn: () => void | Promise<void>): () => void;
  widgets: {
    update(widget: string, view: Record<string, unknown> | null): Promise<void>;
  };
}

export async function activate(ctx: HostContext): Promise<void> {
  const dir = hubDir(process.env, ctx.cacheDir);
  ctx.handle("browsers.hubAccess", () => readHubAccess(dir));
  let last = "";
  const show = (view: Record<string, unknown>) => {
    const key = JSON.stringify(view);
    if (key === last) return;
    last = key;
    void ctx.widgets.update("browsers", view).catch(() => {});
  };
  show(widgetView(undefined));
  const controller = new AbortController();
  ctx.onDispose(() => controller.abort());
  void watchWidget(dir, controller.signal, show);
}

async function watchWidget(
  dir: string,
  signal: AbortSignal,
  show: (view: Record<string, unknown>) => void,
): Promise<void> {
  while (!signal.aborted) {
    try {
      const access = readHubAccess(dir);
      if (!access) throw new Error("Hub unavailable");
      const { port, token } = access;
      const response = await fetch(`http://127.0.0.1:${port}/api/events?who=widget`, {
        headers: { Origin: "null", Authorization: `Bearer ${token}` },
        redirect: "error",
        signal,
      });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error("Hub unavailable");
      }
      await readWidgetEvents(response.body, show);
    } catch {
      // hub 可能还未启动，或者正在重启。
    }
    if (signal.aborted) return;
    show(widgetView(undefined));
    await delay(3000, undefined, { signal }).catch(() => {});
  }
}

/** hub 的 changed 帧带一行 JSON，网络分块可能落在行内或 UTF-8 字符内。 */
export async function readWidgetEvents(
  body: ReadableStream<Uint8Array>,
  show: (view: Record<string, unknown>) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        try {
          const summary = readSummary(JSON.parse(line.slice(6)));
          if (summary) show(widgetView(summary));
        } catch {}
      }
    }
  } finally {
    reader.releaseLock();
  }
}
