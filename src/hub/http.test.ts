import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { createServer } from "./http.ts";
import type { Hub } from "./hub.ts";

test("hub HTTP：null 来源需正确令牌，预检不进入路由", async () => {
  const token = "a".repeat(64);
  let reads = 0;
  let subscriptions = 0;
  const summary = { total: 1, headed: 0, capture: 0, orphan: 0 };
  const hub = {
    rows: [{}],
    summary: () => { reads++; return summary; },
    onChange: () => { subscriptions++; return () => {}; },
  } as unknown as Hub;
  const port = 56321;
  const server = createServer(hub, token);
  server.address = () => ({ address: "127.0.0.1", family: "IPv4", port });
  const send = (options: {
    method?: string; origin?: string; token?: string; path?: string; host?: string;
  } = {}) => new Promise<{ status: number | undefined; origin: string | undefined }>((resolve) => {
    const req = Object.assign(new EventEmitter(), {
      method: options.method ?? "GET",
      url: options.path ?? "/api/browsers",
      headers: {
        host: options.host ?? `127.0.0.1:${port}`,
        origin: options.origin ?? "null",
        authorization: options.token ? `Bearer ${options.token}` : undefined,
      },
    });
    let status: number | undefined;
    let origin: string | undefined;
    const finish = () => resolve({ status, origin });
    const res = {
      writeHead(code: number, headers?: Record<string, string>) {
        status = code;
        origin = headers?.["Access-Control-Allow-Origin"];
        return this;
      },
      write: finish,
      end: finish,
    };
    server.emit("request", req, res);
    req.emit("close");
  });

  assert.deepEqual(await send({ method: "OPTIONS" }), { status: 204, origin: "null" });
  assert.equal((await send()).status, 401);
  assert.equal((await send({ token: "b".repeat(64) })).status, 401);
  assert.equal((await send({ method: "POST", path: "/api/browsers/example/close" })).status, 401);
  assert.equal((await send({ token, origin: "https://example.com" })).status, 403);
  assert.equal((await send({ token, host: `example.com:${port}` })).status, 403);
  assert.equal((await send({ path: `/api/browsers?token=${token}` })).status, 401);
  assert.equal((await send({ path: "/api/events?who=widget&token=wrong" })).status, 401);
  assert.equal(reads, 0);
  assert.equal(subscriptions, 0);

  assert.deepEqual(await send({ token }), { status: 200, origin: "null" });
  assert.deepEqual(await send({ token, origin: "deskmate-plugin://browsers" }), {
    status: 200, origin: "deskmate-plugin://browsers",
  });
  assert.equal((await send({ path: `/api/events?who=widget&token=${token}` })).status, 200);
  assert.equal(subscriptions, 1);
});
