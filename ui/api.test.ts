import assert from "node:assert/strict";
import test from "node:test";
import { readRow, readSummary } from "./api.ts";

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
