import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readHubToken } from "./auth.js";
export function hubDir(env = process.env, cacheDir = env.DESKMATE_PLUGIN_CACHE_DIR) {
    return env.BROWSERS_HUB_DIR ?? (cacheDir === undefined ? join(homedir(), ".deskmate", "cache", "plugins", "browsers", "hub") : join(cacheDir, "hub"));
}
export function hubPort(env = process.env) {
    if (env.BROWSERS_HUB_PORT !== undefined) return Number(env.BROWSERS_HUB_PORT);
    return env.DESKMATE_MODE === "dev" || env.DESKMATE_MODE === "test" ? 0 : 47981;
}
export function publishHubPort(dir, port) {
    mkdirSync(dir, {
        recursive: true,
        mode: 0o700
    });
    const temp = mkdtempSync(join(dir, ".port-"));
    const candidate = join(temp, "port");
    const file = join(dir, "port");
    try {
        writeFileSync(candidate, String(port), {
            mode: 0o600
        });
        const { dev, ino } = statSync(candidate, {
            bigint: true
        });
        renameSync(candidate, file);
        return ()=>{
            const current = statSync(file, {
                bigint: true,
                throwIfNoEntry: false
            });
            if (current?.dev === dev && current.ino === ino) rmSync(file, {
                force: true
            });
        };
    } finally{
        rmSync(temp, {
            recursive: true,
            force: true
        });
    }
}
export function readHubAccess(dir) {
    try {
        const raw = readFileSync(join(dir, "port"), "utf8").trim();
        if (!/^[0-9]+$/.test(raw)) return null;
        const port = Number(raw);
        if (port < 1 || port > 65535) return null;
        return {
            port,
            token: readHubToken(dir)
        };
    } catch  {
        return null;
    }
}
