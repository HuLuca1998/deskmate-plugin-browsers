import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { captureArgv, trafficFile } from "./capture.ts";
import { callTool } from "./mcp.ts";

test("captureArgv 拼命令行、夹住数字、拒绝缺参", () => {
  assert.deepEqual(captureArgv({ cmd: "api", host: "x\\.com" }), ["api", "--host", "x\\.com"]);
  assert.deepEqual(captureArgv({ cmd: "timeline", n: 9999, max: 5 }), ["timeline", "--n", "500", "--max", "100"]);
  assert.deepEqual(captureArgv({ cmd: "hosts", n: 1.5 }), ["hosts"]);
  assert.match(String(captureArgv({ cmd: "show" })), /show needs path/);
  assert.match(String(captureArgv({ cmd: "grep" })), /grep needs grep/);
  assert.match(String(captureArgv({ cmd: "js" as never })), /cmd must be one of/);
});

test("trafficFile 只认批次目录里的 traffic.mitm", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cap-"));
  assert.equal(trafficFile(dir), undefined);
  fs.mkdirSync(path.join(dir, "traffic.mitm"));
  assert.equal(trafficFile(dir), undefined, "同名目录不算");
  fs.rmdirSync(path.join(dir, "traffic.mitm"));
  fs.writeFileSync(path.join(dir, "traffic.mitm"), "");
  assert.equal(trafficFile(dir), path.join(dir, "traffic.mitm"));
  fs.rmSync(dir, { recursive: true });
});

const say = (r: Awaited<ReturnType<typeof callTool>>) => {
  const c = r.content[0];
  return c && c.type === "text" ? c.text : "";
};

test("capture_query 按浏览器 id 找批次目录，找不到给明白的错", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cap-"));
  const rows = [
    { id: "cap:a", capture: { dir, bytes: 0, growing: false } },
    { id: "dm-x", capture: undefined },
  ];
  const hub = { refresh: async () => {}, row: (id: string) => rows.find((r) => r.id === id) } as never;
  const r1 = await callTool(hub, "capture_query", { batch: "dm-x", cmd: "hosts" });
  assert.equal(r1.isError, true);
  assert.match(say(r1), /No capture browser dm-x/);
  const r2 = await callTool(hub, "capture_query", { batch: "cap:a", cmd: "hosts" });
  assert.match(say(r2), /No traffic.mitm in /);
  assert.ok(say(r2).includes(dir));
  const r3 = await callTool(hub, "capture_query", { cmd: "hosts" });
  assert.match(say(r3), /batch is required/);
  fs.rmSync(dir, { recursive: true });
});
