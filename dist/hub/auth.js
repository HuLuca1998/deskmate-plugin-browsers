import { randomBytes } from "node:crypto";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
export function readHubToken(dir) {
    const token = readFileSync(join(dir, "http-token"), "utf8");
    if (!/^[0-9a-f]{64}$/.test(token)) throw new Error("Invalid hub token file");
    return token;
}
export function hubToken(dir) {
    const file = join(dir, "http-token");
    try {
        return readHubToken(dir);
    } catch (err) {
        if (err.code !== "ENOENT") throw err;
    }
    mkdirSync(dir, {
        recursive: true,
        mode: 0o700
    });
    const temp = mkdtempSync(join(dir, ".http-token-"));
    try {
        const candidate = join(temp, "token");
        writeFileSync(candidate, randomBytes(32).toString("hex"), {
            mode: 0o600
        });
        try {
            linkSync(candidate, file);
        } catch (err) {
            if (err.code !== "EEXIST") throw err;
        }
        return readHubToken(dir);
    } finally{
        rmSync(temp, {
            recursive: true,
            force: true
        });
    }
}
