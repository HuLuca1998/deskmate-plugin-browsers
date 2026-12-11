/**
 * 浏览器管家的后台（Deskmate 沙箱宿主页面加载，调 activate）：只做一件事——
 * 订 hub 的推送（who=widget，不会让 hub 去取标签页），数字变了就更新首页 / 灵动岛组件。
 * 干活的是 hub（清单 contributes.mcp，插件开着就在），见 Deskmate adr-029 §3。
 */
import { readSummary, widgetView } from "./widget.ts";

const HUB = "http://127.0.0.1:47981";

interface HostContext {
  onDispose?(fn: () => void | Promise<void>): () => void;
  widgets: {
    update(widget: string, view: Record<string, unknown> | null): Promise<void>;
  };
}

export async function activate(ctx: HostContext): Promise<void> {
  let last = "";
  const show = (view: Record<string, unknown>) => {
    const key = JSON.stringify(view);
    if (key === last) return;
    last = key;
    void ctx.widgets.update("browsers", view).catch(() => {});
  };
  show(widgetView(undefined));
  // EventSource 断了自己隔几秒重连（hub 回 retry: 3000）
  const es = new EventSource(`${HUB}/api/events?who=widget`);
  es.addEventListener("changed", (e) => {
    try {
      show(
        widgetView(readSummary(JSON.parse((e as MessageEvent).data as string))),
      );
    } catch {}
  });
  es.onerror = () => show(widgetView(undefined));
  ctx.onDispose?.(() => es.close());
}
