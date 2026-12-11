import assert from "node:assert/strict";
import test from "node:test";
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
