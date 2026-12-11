/**
 * 浏览器真实占了多少内存：macOS 的 footprint（实测一个空白页 Chrome 进程树 RSS 合计 1.5 GB，
 * footprint 才一两百 MB——RSS 把共享内存算了好多遍）。一次 40 毫秒左右，所以每个浏览器 30 秒最多量一次。
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const TTL_MS = 30_000;

/** footprint 的输出 → 字节数：多个进程看 Summary，单个看 phys_footprint */
export function parseFootprint(text: string): number | undefined {
  const sum = /Summary Footprint:\s*(\d+)\s*B/.exec(text);
  const one = /phys_footprint:\s*(\d+)\s*B/.exec(text);
  const n = Number((sum ?? one)?.[1]);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export class MemoryMeter {
  private readonly cache = new Map<
    string,
    { mb: number; at: number; key: string }
  >();

  /** 量不到（不是 macOS、进程刚没了）回 undefined，外面退回 RSS */
  async mb(id: string, pids: number[]): Promise<number | undefined> {
    if (!pids.length) return undefined;
    const key = pids.join(",");
    const hit = this.cache.get(id);
    if (hit && hit.key === key && Date.now() - hit.at < TTL_MS) return hit.mb;
    try {
      const args = [
        "--noCategories",
        "-f",
        "bytes",
        ...pids.slice(0, 64).flatMap((p) => ["--pid", String(p)]),
      ];
      const { stdout } = await run("footprint", args, {
        timeout: 5000,
        maxBuffer: 4 * 1024 * 1024,
      });
      const bytes = parseFootprint(stdout);
      if (bytes === undefined) return undefined;
      const mb = Math.round(bytes / 1024 / 1024);
      this.cache.set(id, { mb, at: Date.now(), key });
      return mb;
    } catch {
      return undefined;
    }
  }

  forget(live: Set<string>): void {
    for (const id of this.cache.keys())
      if (!live.has(id)) this.cache.delete(id);
  }
}
