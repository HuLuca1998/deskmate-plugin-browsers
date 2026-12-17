import assert from "node:assert/strict";
import test from "node:test";
import {
  batchDirOf,
  findBrowsers,
  flag,
  type Proc,
  parseEtime,
  parsePs,
  readCap,
} from "./procs.ts";

const CFT =
  "/Users/u/.agent-browser/browsers/chrome-149/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";
const helper = (pid: number, ppid: number): Proc => ({
  pid,
  ppid,
  rssKb: 1000,
  ageS: 10,
  command: `${CFT} Helper --type=renderer`,
});

test("ps 的行：带空格的命令照收；etime 的四种写法", () => {
  const ps = parsePs(
    `  101     1  2048 01-02:03:04 /bin/agent-browser daemon\n  102   101  4096    05:06 ${CFT} --user-data-dir=/tmp/a b --headless=new\nbad line`,
  );
  assert.equal(ps.length, 2);
  assert.equal(ps[0]?.ageS, ((1 * 24 + 2) * 60 + 3) * 60 + 4);
  assert.equal(ps[1]?.ageS, 306);
  assert.equal(parseEtime("12"), undefined);
  assert.equal(parseEtime("1:02:03"), 3723);
});

test("开关的值可能带空格，到下一个 -- 为止", () => {
  const c = `${CFT} --user-data-dir=/Volumes/data/a b/chrome-profile --proxy-server=http://127.0.0.1:18890 --headless=new`;
  assert.equal(flag(c, "user-data-dir"), "/Volumes/data/a b/chrome-profile");
  assert.equal(flag(c, "proxy-server"), "http://127.0.0.1:18890");
  assert.equal(flag(c, "window-size"), undefined);
  assert.equal(
    batchDirOf("/Volumes/data/x/261211-acme/chrome-profile"),
    "/Volumes/data/x/261211-acme",
  );
  assert.equal(batchDirOf("/tmp/agent-browser-chrome-1"), undefined);
});

test("认出三种来源：会话下面的 Chrome、抓包批次、守护进程没了的孤儿；不认主人自己的 Chrome", () => {
  const procs: Proc[] = [
    {
      pid: 10,
      ppid: 1,
      rssKb: 100,
      ageS: 60,
      command: "/opt/agent-browser --daemon",
    },
    {
      pid: 11,
      ppid: 10,
      rssKb: 2000,
      ageS: 59,
      command: `${CFT} --headless=new --remote-debugging-port=0 --user-data-dir=/tmp/agent-browser-chrome-x --window-size=1280,720`,
    },
    helper(12, 11),
    // 重启中途守护进程下面一时有两个 Chrome：第二个不是孤儿
    {
      pid: 13,
      ppid: 10,
      rssKb: 10,
      ageS: 1,
      command: `${CFT} --headless=new --user-data-dir=/tmp/agent-browser-chrome-z`,
    },
    {
      pid: 20,
      ppid: 1,
      rssKb: 3000,
      ageS: 30,
      command: `${CFT} --remote-debugging-port=0 --user-data-dir=/tmp/agent-browser-chrome-y`,
    },
    {
      pid: 30,
      ppid: 1,
      rssKb: 3000,
      ageS: 30,
      command: `${CFT} --user-data-dir=/Volumes/data/up/261211-acme/chrome-profile --proxy-server=http://127.0.0.1:18890`,
    },
    {
      pid: 40,
      ppid: 1,
      rssKb: 9000,
      ageS: 99,
      command:
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --user-data-dir=/Users/u/Library/Chrome",
    },
  ];
  const found = findBrowsers(
    procs,
    [
      { name: "e2e", daemonPid: 10 },
      { name: "gone", daemonPid: 999 },
    ],
    (dir) =>
      dir.endsWith("261211-acme") ? { dir, exitIp: "1.2.3.4" } : undefined,
  );
  assert.deepEqual(found.map((f) => f.id).sort(), [
    "cap:261211-acme",
    "e2e",
    "orphan:20",
  ]);
  const byId = (id: string) => found.find((f) => f.id === id);
  const e2e = byId("e2e");
  assert.equal(e2e?.headless, true);
  assert.equal(e2e?.debugPort, 0);
  assert.deepEqual(e2e?.pids.sort(), [11, 12]);
  assert.equal(e2e?.rssKb, 3000);
  const cap = byId("cap:261211-acme");
  assert.equal(cap?.headless, false);
  assert.equal(cap?.debugPort, undefined);
  assert.equal(cap?.proxyServer, "http://127.0.0.1:18890");
});

test("cap.json：只收认得的几项，类型不对的丢掉", () => {
  assert.deepEqual(
    readCap(
      { chrome_pid: 5, exit_ip: "1.2.3.4", cdp_port: 0, proxy_pid: "x" },
      "/d",
    ),
    {
      dir: "/d",
      chromePid: 5,
      exitIp: "1.2.3.4",
    },
  );
  assert.equal(readCap([], "/d"), undefined);
});
