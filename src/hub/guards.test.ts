import assert from "node:assert/strict";
import test from "node:test";
import { launchFlags, sessionArgs } from "./actions.ts";
import { readTabs } from "./cdp.ts";
import { hostOk, originOk } from "./http.ts";
import { blocked } from "./mcp.ts";
import { parseFootprint } from "./memory.ts";
import type { Found } from "./procs.ts";
import { maskProxy } from "./scan.ts";

const found = (command: string): Found => ({
  id: "s",
  origin: { kind: "agent-browser", session: "s", daemonPid: 1 },
  chrome: { pid: 2, ppid: 1, rssKb: 0, ageS: 0, command },
  headless: command.includes("--headless"),
  rssKb: 0,
  pids: [2],
});

test("替会话发命令带上它的启动参数：有头、代理、UA；自己写了启动参数的不动", () => {
  const f = found(
    "/x/Chrome --user-data-dir=/tmp/a --proxy-server=http://127.0.0.1:9 --user-agent=Bot 1.0",
  );
  assert.deepEqual(launchFlags(f), [
    "--headed",
    "--proxy",
    "http://127.0.0.1:9",
    "--user-agent",
    "Bot 1.0",
  ]);
  assert.deepEqual(
    launchFlags(found("/x/Chrome --headless=new --user-data-dir=/tmp/a")),
    [],
  );
  assert.deepEqual(sessionArgs(f, ["get", "url"]), [
    "--headed",
    "--proxy",
    "http://127.0.0.1:9",
    "--user-agent",
    "Bot 1.0",
    "get",
    "url",
  ]);
  assert.deepEqual(sessionArgs(f, ["--headed", "get", "url"]), [
    "--headed",
    "get",
    "url",
  ]);
});

test("透传拦截：关全部、安装升级、聊天看板、存密码、自己带 --session", () => {
  assert.equal(blocked(["snapshot", "-i"]), undefined);
  assert.equal(blocked(["close"]), undefined);
  for (const bad of [
    ["close", "--all"],
    ["install"],
    ["upgrade"],
    ["dashboard", "start"],
    ["chat"],
    ["auth", "save", "x", "--password", "p"],
    ["get", "url", "--session", "other"],
    ["get", "--session=other"],
  ])
    assert.ok(blocked(bad), bad.join(" "));
});

test("只认插件页面的来源、本机的 Host", () => {
  assert.equal(originOk("deskmate-plugin://browsers"), true);
  assert.equal(originOk("deskmate-plugin://memory"), false);
  assert.equal(originOk("https://evil.example"), false);
  assert.equal(originOk(undefined), false);
  assert.equal(hostOk("127.0.0.1:47981", 47981), true);
  assert.equal(hostOk("localhost:47981", 47981), true);
  assert.equal(hostOk("evil.example:47981", 47981), false);
});

test("标签页：只要页面，藏掉新标签页和扩展，调试地址不是本机的丢掉", () => {
  const tabs = readTabs([
    {
      type: "page",
      id: "a",
      title: "A",
      url: "https://a.test/",
      webSocketDebuggerUrl: "ws://127.0.0.1:9/devtools/page/a",
    },
    {
      type: "page",
      id: "n",
      title: "新标签页",
      url: "chrome://newtab/",
      webSocketDebuggerUrl: "ws://127.0.0.1:9/devtools/page/n",
    },
    { type: "service_worker", id: "w", url: "https://a.test/sw.js" },
    {
      type: "page",
      id: "x",
      title: "X",
      url: "https://x.test/",
      webSocketDebuggerUrl: "ws://10.0.0.5:9/devtools/page/x",
    },
    "junk",
  ]);
  assert.deepEqual(
    tabs.map((t) => t.id),
    ["a"],
  );
  assert.deepEqual(readTabs({}), []);
});

test("代理地址打码；footprint 读总数", () => {
  // 密码里带 @ 也整段打掉，不漏半截
  assert.equal(
    maskProxy("socks5://user:pa@ss@h:1"),
    "socks5://user:••••••@h:1",
  );
  assert.equal(
    maskProxy("socks5://user:secret@h.test:1080"),
    "socks5://user:••••••@h.test:1080",
  );
  assert.equal(maskProxy("http://127.0.0.1:9"), "http://127.0.0.1:9");
  assert.equal(
    parseFootprint(
      "x\n    phys_footprint: 86754960 B\nSummary Footprint: 147802992 B",
    ),
    147802992,
  );
  assert.equal(parseFootprint("    phys_footprint: 1048576 B"), 1048576);
  assert.equal(parseFootprint("nothing"), undefined);
});
