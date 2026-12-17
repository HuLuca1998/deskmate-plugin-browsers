import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { TOOL_SPECS } from "./lib/tools.ts";
import { type Ctx, commands, showWidget } from "./main.ts";
import { widgetView } from "./widget.ts";

const manifest = JSON.parse(
  fs.readFileSync(
    path.join(import.meta.dirname, "..", "deskmate-plugin.json"),
    "utf8",
  ),
) as Record<string, unknown>;

test("组件：有孤儿才多一项、用危险色；读不到时说清楚", () => {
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
    "读不到浏览器列表",
  );
});

function fakeCtx(t: { after(fn: () => void): void }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "browsers-cmd-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const views: unknown[] = [];
  const emitted: string[] = [];
  const ctx: Ctx = {
    dataDir: path.join(root, "data"),
    cacheDir: path.join(root, "cache"),
    emit: async (topic) => {
      emitted.push(topic);
    },
    widgets: {
      update: async (_w, view) => {
        views.push(view);
      },
    },
  };
  return { ctx, views, emitted };
}

test("组件：页面轮询时数字不变就不交；触发器照交（宿主重启过可能没存着）；清了缓存重交", async (t) => {
  const { ctx, views } = fakeCtx(t);
  const s = { total: 2, headed: 1, capture: 0, orphan: 0 };
  await showWidget(ctx, s, false);
  await showWidget(ctx, s, false);
  assert.equal(views.length, 1);
  await showWidget(ctx, { ...s, total: 3 }, false);
  assert.equal(views.length, 2);
  await showWidget(ctx, { ...s, total: 3 }, true);
  assert.equal(views.length, 3);
  fs.rmSync(ctx.cacheDir, { recursive: true });
  await showWidget(ctx, { ...s, total: 3 }, false);
  assert.equal(views.length, 4);
});

test("命令在全新的进程里也跑得对：widget 现扫一遍交给组件，list 带汇总", async (t) => {
  const { ctx, views } = fakeCtx(t);
  await commands.widget(null, ctx);
  assert.equal(views.length, 1);
  const r = await commands.list(null, ctx);
  assert.ok(Array.isArray(r.rows));
  assert.equal(r.summary.total, r.rows.length);
});

test("按钮的命令：id 不对、浏览器没了，抛给页面翻译的英文码", async (t) => {
  const { ctx } = fakeCtx(t);
  await assert.rejects(commands.close({}, ctx), /bad id/);
  await assert.rejects(commands.close({ id: 5 }, ctx), /bad id/);
  await assert.rejects(commands.follow({ id: "no-such-browser-xyz" }), {
    message: "gone",
  });
  await assert.rejects(commands.shoot({ id: "no-such-browser-xyz" }), {
    message: "gone",
  });
});

test("工具：找不到的浏览器回 isError，不抛", async (t) => {
  const { ctx } = fakeCtx(t);
  const r = (await commands.browser_close(
    { id: "no-such-browser-xyz" },
    ctx,
  )) as { isError?: boolean; content: { text: string }[] };
  assert.equal(r.isError, true);
  assert.match(r.content[0]?.text ?? "", /No browser/);
});

test("清单：插件接口 3.0，工具和源码一致，工具、触发器、超时指的命令都在", () => {
  assert.deepEqual(manifest.engines, { deskmate: "^3.0" });
  assert.deepEqual(manifest.tools, TOOL_SPECS);
  assert.deepEqual(manifest.permissions, { tools: true });
  const contributes = manifest.contributes as Record<string, unknown>;
  assert.equal(contributes.mcp, undefined, "hub 不再常驻");
  const names = new Set(Object.keys(commands));
  for (const tool of TOOL_SPECS) assert.ok(names.has(tool.name), tool.name);
  for (const on of manifest.on as { command: string; visible?: string[] }[]) {
    assert.ok(names.has(on.command), on.command);
    assert.deepEqual(on.visible, ["browsers"], "组件藏起来就不听");
  }
  for (const name of Object.keys(manifest.commands as object))
    assert.ok(names.has(name), name);
});
