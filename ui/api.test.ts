import assert from "node:assert/strict";
import test from "node:test";
import {
  closeBrowser,
  jpegUrl,
  listBrowsers,
  readRow,
  readSummary,
  setCaller,
  shoot,
} from "./api.ts";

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

test("页面经 ctx.call 跑命令：没接上宿主时说清楚；回来的行逐项查", async () => {
  setCaller(undefined);
  await assert.rejects(listBrowsers(), /没接上 Deskmate/);
  const calls: [string, unknown][] = [];
  setCaller(async <T,>(method: string, params?: unknown) => {
    calls.push([method, params]);
    return {
      rows: [{ id: "a", origin: { kind: "orphan" }, mode: "headless" }, { id: 1 }],
      summary: { total: 1, headed: 0, capture: 0, orphan: 1 },
    } as T;
  });
  const r = await listBrowsers();
  assert.deepEqual(calls, [["list", undefined]]);
  assert.deepEqual(r.rows.map((x) => x.id), ["a"]);
  assert.equal(r.summary.orphan, 1);
});

class FakeApiError extends Error {
  code: number;
  constructor(code: number, msg: string) {
    super(msg);
    this.code = code;
  }
}

test("命令抛的英文码翻成中文；宿主自己的错（超时、进程起不来）说是没答上来", async () => {
  setCaller(async () => {
    throw new FakeApiError(50214, "gone");
  });
  await assert.rejects(closeBrowser("a"), { message: "这个浏览器已经关了" });
  setCaller(async () => {
    throw new FakeApiError(50214, "agent-browser restarted the browser (unknown launch args)");
  });
  await assert.rejects(closeBrowser("a"), /重启/);
  setCaller(async () => {
    throw new FakeApiError(50003, "timeout");
  });
  await assert.rejects(closeBrowser("a"), /浏览器管家没答上来/);
});

test("截图：命令回 base64，页面换成 blob: 地址", async (t) => {
  const made: Blob[] = [];
  t.mock.method(URL, "createObjectURL", (b: Blob) => {
    made.push(b);
    return "blob:fake";
  });
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x7f]);
  let params: unknown;
  setCaller(async <T,>(_m: string, p?: unknown) => {
    params = p;
    return { at: 9, tabId: "t1", data: jpeg.toString("base64") } as T;
  });
  assert.deepEqual(await shoot("a", "t1"), { url: "blob:fake", at: 9, tabId: "t1" });
  assert.deepEqual(params, { id: "a", tab: "t1" });
  assert.deepEqual(new Uint8Array(await made[0]!.arrayBuffer()), new Uint8Array(jpeg));
  assert.equal(made[0]?.type, "image/jpeg");
  assert.equal(jpegUrl(""), "blob:fake");
  setCaller(async <T,>() => ({ at: 1 }) as T);
  await assert.rejects(shoot("a"), /回的数据不对/);
});
