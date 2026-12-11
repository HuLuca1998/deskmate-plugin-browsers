import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { hubToken } from "./auth.ts";

test("hub 和后台共用状态目录中的私有随机令牌", (t) => {
  const dir = mkdtempSync(join(process.cwd(), ".hub-auth-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const token = hubToken(dir);
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(hubToken(dir), token);
  assert.equal(statSync(join(dir, "http-token")).mode & 0o777, 0o600);
  assert.notEqual(hubToken(join(dir, "other")), token);
});
