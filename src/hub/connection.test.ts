import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hubToken } from "./auth.ts";
import { hubDir, hubPort, publishHubPort, readHubAccess } from "./connection.ts";
import { Hub } from "./hub.ts";

test("hub 目录优先用显式覆盖，其次用插件缓存目录，独立运行时回退", () => {
  const env = {
    DESKMATE_PLUGIN_CACHE_DIR: "/cache",
    DESKMATE_PLUGIN_DATA_DIR: "/data",
  };
  const override = { ...env, BROWSERS_HUB_DIR: "/override" };
  assert.equal(hubDir(override), "/override");
  assert.equal(hubDir(override, "/context-cache"), "/override");
  assert.equal(hubDir(env), "/cache/hub");
  assert.equal(hubDir(env, "/context-cache"), "/context-cache/hub");
  assert.equal(hubDir({ DESKMATE_PLUGIN_DATA_DIR: "/data" }),
    join(homedir(), ".deskmate", "cache", "plugins", "browsers", "hub"));
});

test("hub 端口覆盖优先，dev 和 test 默认走系统分配", () => {
  for (const mode of [undefined, "normal", "dev", "test"]) {
    const env = { DESKMATE_MODE: mode };
    assert.equal(hubPort(env), mode === "dev" || mode === "test" ? 0 : 47981);
    assert.equal(hubPort({ ...env, BROWSERS_HUB_PORT: "54321" }), 54321);
    assert.equal(hubPort({ ...env, BROWSERS_HUB_PORT: "0" }), 0);
  }
});

test("发布端口后才能读取连接信息，退出时删除本次发布的文件", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "browsers-hub-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "port");
  assert.equal(readHubAccess(dir), null);

  const clearFirst = publishHubPort(dir, 54321);
  assert.equal(readHubAccess(dir), null);
  assert.deepEqual(readdirSync(dir), ["port"]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const token = hubToken(dir);
  assert.deepEqual(readHubAccess(dir), { port: 54321, token });

  const clearSecond = publishHubPort(dir, 54322);
  clearFirst();
  assert.deepEqual(readHubAccess(dir), { port: 54322, token });
  clearSecond();
  assert.equal(readHubAccess(dir), null);
  for (const bad of ["", "0", "65536", "1e3", "123abc"]) {
    writeFileSync(file, bad);
    assert.equal(readHubAccess(dir), null, bad);
  }
});

test("hub 把发起人记录写入选定的缓存目录", (t) => {
  const cacheDir = mkdtempSync(join(tmpdir(), "browsers-hub-state-"));
  t.after(() => rmSync(cacheDir, { recursive: true, force: true }));
  const dir = hubDir({ DESKMATE_PLUGIN_CACHE_DIR: cacheDir });
  new Hub(dir).markLaunched("fixture-session", "fixture-agent");
  assert.deepEqual(JSON.parse(readFileSync(join(cacheDir, "hub", "launched.json"), "utf8")),
    { "fixture-session": "fixture-agent" });
});
