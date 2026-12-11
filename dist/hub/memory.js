import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
const TTL_MS = 30_000;
export function parseFootprint(text) {
    const sum = /Summary Footprint:\s*(\d+)\s*B/.exec(text);
    const one = /phys_footprint:\s*(\d+)\s*B/.exec(text);
    const n = Number((sum ?? one)?.[1]);
    return Number.isFinite(n) && n > 0 ? n : undefined;
}
export class MemoryMeter {
    cache = new Map();
    async mb(id, pids) {
        if (!pids.length) return undefined;
        const key = pids.join(",");
        const hit = this.cache.get(id);
        if (hit && hit.key === key && Date.now() - hit.at < TTL_MS) return hit.mb;
        try {
            const args = [
                "--noCategories",
                "-f",
                "bytes",
                ...pids.slice(0, 64).flatMap((p)=>[
                        "--pid",
                        String(p)
                    ])
            ];
            const { stdout } = await run("footprint", args, {
                timeout: 5000,
                maxBuffer: 4 * 1024 * 1024
            });
            const bytes = parseFootprint(stdout);
            if (bytes === undefined) return undefined;
            const mb = Math.round(bytes / 1024 / 1024);
            this.cache.set(id, {
                mb,
                at: Date.now(),
                key
            });
            return mb;
        } catch  {
            return undefined;
        }
    }
    forget(live) {
        for (const id of this.cache.keys())if (!live.has(id)) this.cache.delete(id);
    }
}
