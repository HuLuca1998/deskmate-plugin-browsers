import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GROWING_MS, grow } from "./scan.ts";
import {
  readCacheState,
  readLaunched,
  updateCacheState,
  writeLaunched,
} from "./state.ts";

const tmp = (t: { after(fn: () => void): void }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "browsers-state-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("谁起的会话：存在数据目录，换个进程也读得到；坏的项丢掉", (t) => {
  const dir = tmp(t);
  assert.deepEqual(readLaunched(dir), {});
  writeLaunched(dir, { "dm-a-1": "Deskmate" });
  assert.deepEqual(readLaunched(dir), { "dm-a-1": "Deskmate" });
  fs.writeFileSync(
    path.join(dir, "launched.json"),
    JSON.stringify({ ok: "x", bad: 3 }),
  );
  assert.deepEqual(readLaunched(dir), { ok: "x" });
});

test("0.3 hub 留下的 hub/ 目录：登记搬过来，令牌和端口文件一起删掉", (t) => {
  const dir = tmp(t);
  const legacy = path.join(dir, "hub");
  fs.mkdirSync(legacy);
  fs.writeFileSync(
    path.join(legacy, "launched.json"),
    JSON.stringify({ "dm-x-1": "Deskmate" }),
  );
  fs.writeFileSync(path.join(legacy, "http-token"), "a".repeat(64));
  fs.writeFileSync(path.join(legacy, "port"), "47981");
  assert.deepEqual(readLaunched(dir), { "dm-x-1": "Deskmate" });
  assert.equal(fs.existsSync(legacy), false);
  assert.deepEqual(readLaunched(dir), { "dm-x-1": "Deskmate" });
});

test("缓存状态：逐项查，读改写不丢别的字段", (t) => {
  const dir = tmp(t);
  assert.deepEqual(readCacheState(dir), { exitIps: {}, bytes: {} });
  updateCacheState(dir, (s) => {
    s.exitIps.a = { ip: "1.2.3.4", at: 5 };
  });
  updateCacheState(dir, (s) => {
    s.bytes.a = { bytes: 10, changedAt: 6 };
    s.widget = "{}";
  });
  assert.deepEqual(readCacheState(dir), {
    exitIps: { a: { ip: "1.2.3.4", at: 5 } },
    bytes: { a: { bytes: 10, changedAt: 6 } },
    widget: "{}",
  });
  fs.writeFileSync(
    path.join(dir, "state.json"),
    JSON.stringify({
      exitIps: { a: { ip: 1, at: 1 }, b: { ip: "x", at: 2 } },
      bytes: { a: { bytes: -1, changedAt: 0 } },
      widget: 3,
    }),
  );
  assert.deepEqual(readCacheState(dir), {
    exitIps: { b: { ip: "x", at: 2 } },
    bytes: {},
  });
});

test("抓包还在不在录：第一次见算在录，大小不变超过一会儿就不算", () => {
  const first = grow(undefined, 100, 1000);
  assert.equal(first.growing, true);
  const same = grow(first.next, 100, 1000 + GROWING_MS + 1);
  assert.equal(same.growing, false);
  assert.equal(same.next, first.next);
  const more = grow(same.next, 200, 1000 + GROWING_MS + 2);
  assert.equal(more.growing, true);
  assert.equal(more.next.changedAt, 1000 + GROWING_MS + 2);
});
