import assert from "node:assert/strict";
import test from "node:test";
import { listBrowsers, readRow, readSummary, setHubAccess, subscribe } from "./api.ts";

test("一行：必填的缺了整行丢；可选的类型不对就不要", () => {
  const row = readRow({
    id: "e2e",
    label: "e2e",
    origin: { kind: "agent-browser", session: "e2e", launchedBy: 5 },
    mode: "headed",
    memoryMb: 371.6,
    debug: true,
    pid: "x",
    proxy: { server: "http://127.0.0.1:9", exitIp: 1 },
    tabs: [
      { id: "a", title: "A", url: "https://a.test/", active: true },
      { id: "b" },
    ],
  });
  assert.deepEqual(row, {
    id: "e2e",
    label: "e2e",
    origin: { kind: "agent-browser", session: "e2e" },
    mode: "headed",
    memoryMb: 372,
    debug: true,
    proxy: { server: "http://127.0.0.1:9" },
    tabs: [{ id: "a", title: "A", url: "https://a.test/", active: true }],
  });
  assert.equal(
    readRow({ id: "x", origin: { kind: "orphan" }, mode: "both" }),
    undefined,
  );
  assert.equal(
    readRow({ id: "x", origin: { kind: "capture" }, mode: "headless" }),
    undefined,
  );
  assert.equal(readRow(null), undefined);
});

test("汇总：四个数都得在", () => {
  assert.deepEqual(
    readSummary({ total: 2, headed: 1, capture: 0, orphan: 1 }),
    { total: 2, headed: 1, capture: 0, orphan: 1 },
  );
  assert.equal(readSummary({ total: 2, headed: 1, capture: 0 }), undefined);
});

test("页面用后台给的 loopback 地址和令牌读取列表、订阅 SSE", async (t) => {
  const token = "a".repeat(64);
  let available = false;
  setHubAccess(async () => available ? { token, port: 47989 } : null);
  const summary = { total: 0, headed: 0, capture: 0, orphan: 0 };
  const get = t.mock.method(globalThis, "fetch", async () => Response.json({ rows: [], summary }));
  let eventUrl: string | undefined;
  let closed = false;
  const original = globalThis.EventSource;
  globalThis.EventSource = class extends EventTarget {
    constructor(url: string) {
      super();
      eventUrl = url;
    }
    close() {
      closed = true;
    }
  } as unknown as typeof EventSource;
  t.after(() => { globalThis.EventSource = original; });

  await assert.rejects(listBrowsers(), /后台服务没连上/);
  assert.equal(get.mock.callCount(), 0);
  const offline = new Promise<boolean>((resolve) => {
    const unsubscribe = subscribe(() => {}, (connected) => {
      resolve(connected);
      queueMicrotask(unsubscribe);
    });
  });
  assert.equal(await offline, false);
  assert.equal(eventUrl, undefined);

  available = true;
  assert.deepEqual(await listBrowsers(), { rows: [], summary });
  const args = get.mock.calls[0]?.arguments as unknown as [string, RequestInit];
  assert.equal(args[0], "http://127.0.0.1:47989/api/browsers");
  assert.equal(new Headers(args[1].headers).get("Authorization"), `Bearer ${token}`);
  assert.equal(args[1].redirect, "error");
  const stop = subscribe(() => {}, () => {});
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(eventUrl, `http://127.0.0.1:47989/api/events?who=page&token=${token}`);
  stop();
  assert.equal(closed, true);
});
