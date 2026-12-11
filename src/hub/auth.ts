import { randomBytes } from "node:crypto";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function readHubToken(dir: string): string {
  const token = readFileSync(join(dir, "http-token"), "utf8");
  if (!/^[0-9a-f]{64}$/.test(token)) throw new Error("Invalid hub token file");
  return token;
}

/** 并发启动时只发布已写完的令牌，共用先创建的那一份。 */
export function hubToken(dir: string): string {
  const file = join(dir, "http-token");
  try {
    return readHubToken(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }

  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = mkdtempSync(join(dir, ".http-token-"));
  try {
    const candidate = join(temp, "token");
    writeFileSync(candidate, randomBytes(32).toString("hex"), { mode: 0o600 });
    try {
      linkSync(candidate, file);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    return readHubToken(dir);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
