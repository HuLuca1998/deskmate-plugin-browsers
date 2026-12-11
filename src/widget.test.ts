import { activate, readWidgetEvents } from "./main.ts";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { hubToken } from "./hub/auth.ts";
import { publishHubPort } from "./hub/connection.ts";
import { readSummary, widgetView } from "./widget.ts";

test("汇总：四个数都得是非负整数，不然当没收到", () => {
  assert.deepEqual(
    readSummary({ total: 5, headed: 2, capture: 1, orphan: 0 }),
    { total: 5, headed: 2, capture: 1, orphan: 0 },
  );
  assert.equal(
    readSummary({ total: -1, headed: 0, capture: 0, orphan: 0 }),
    undefined,
  );
  assert.equal(readSummary({ total: 1 }), undefined);
  assert.equal(readSummary("x"), undefined);
});

test("组件：有孤儿才多一项、用危险色；连不上 hub 时说清楚", () => {
  const v = widgetView({ total: 5, headed: 2, capture: 1, orphan: 1 }) as {
    items: { label: string; tone?: string }[];
  };
  assert.deepEqual(
    v.items.map((i) => i.label),
    ["开着", "有头", "抓包", "孤儿"],
  );
  assert.equal(v.items[3]?.tone, "danger");
  const none = widgetView({ total: 0, headed: 0, capture: 0, orphan: 0 }) as {
    items: unknown[];
  };
  assert.equal(none.items.length, 3);
  assert.equal(
    (widgetView(undefined) as { subtitle: string }).subtitle,
    "后台服务没连上",
  );
});

test("Node 后台拆分 SSE 分块，忽略无效汇总并更新组件", async () => {
  const views: Record<string, unknown>[] = [];
  const summary = { total: 3, headed: 2, capture: 1, orphan: 0 };
  const chunks = [
    "retry: 3000\n\n: ping\n\ndata: {bad\n\nevent: changed\nda",
    `ta: ${JSON.stringify(summary)}\n\n`,
  ];
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  await readWidgetEvents(body, (view) => views.push(view));
  assert.deepEqual(views, [widgetView(summary)]);
});

test("后台在 hub 监听前显示离线并等端口，页面调用每次重新读取", async (t) => {
  const cacheDir = mkdtempSync(join(tmpdir(), "browsers-widget-"));
  const dir = join(cacheDir, "hub");
  t.after(() => rmSync(cacheDir, { recursive: true, force: true }));
  const fetchMock = t.mock.method(globalThis, "fetch", () => { throw new Error("Unexpected fetch"); });
  const originalOverride = process.env.BROWSERS_HUB_DIR;
  delete process.env.BROWSERS_HUB_DIR;
  t.after(() => {
    if (originalOverride !== undefined) process.env.BROWSERS_HUB_DIR = originalOverride;
  });
  let access: ((params: unknown) => unknown) | undefined;
  const views: Record<string, unknown>[] = [];
  await activate({
    cacheDir,
    handle(method, fn) {
      assert.equal(method, "browsers.hubAccess");
      access = fn;
      return () => true;
    },
    onDispose(fn) {
      t.after(fn);
      return () => {};
    },
    widgets: {
      async update(_widget, view) {
        if (view) views.push(view);
      },
    },
  });
  assert.ok(access);
  assert.equal(access(null), null);
  assert.deepEqual(views, [widgetView(undefined)]);
  assert.equal(existsSync(dir), false);
  assert.equal(fetchMock.mock.callCount(), 0);
  const token = hubToken(dir);
  const clear = publishHubPort(dir, 54321);
  assert.deepEqual(access(null), { port: 54321, token });
  clear();
  assert.equal(access(null), null);
});
