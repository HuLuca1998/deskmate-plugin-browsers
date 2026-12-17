/**
 * 每次调用现扫一遍（插件接口 3.0，取代 0.3 常驻的 hub）：ps + 读 `~/.agent-browser` + 抓包批次，
 * 要的话再问调试口取标签页、量内存。跨调用要留的（谁起的、出口 IP、抓包大小）读写 state.ts。
 * 量内存的缓存（30 秒）放模块里：进程保温时连着几次调用能省掉，冷起就重量。
 */
import type { Summary } from "../widget.ts";
import { MemoryMeter } from "./memory.ts";
import type { Found } from "./procs.ts";
import { type BrowserRow, discover, scan } from "./scan.ts";
import {
  readCacheState,
  readLaunched,
  updateCacheState,
  writeLaunched,
} from "./state.ts";

export interface Dirs {
  dataDir: string;
  cacheDir: string;
}

export type { Summary };

const memory = new MemoryMeter();

export function summarize(rows: BrowserRow[]): Summary {
  return {
    total: rows.length,
    headed: rows.filter((r) => r.mode === "headed").length,
    capture: rows.filter((r) => r.origin.kind === "capture").length,
    orphan: rows.filter((r) => r.origin.kind === "orphan").length,
  };
}

/** 现在开着的浏览器；withTabs 时取标签页、量真实内存（页面看得见、agent 问的时候） */
export async function snapshot(
  dirs: Dirs,
  withTabs: boolean,
  found?: Found[],
): Promise<{ rows: BrowserRow[]; found: Found[]; summary: Summary }> {
  const launched = readLaunched(dirs.dataDir);
  const cache = readCacheState(dirs.cacheDir);
  const r = await scan(
    {
      launchedBy: (s) => launched[s],
      exitIp: (id) => cache.exitIps[id],
      bytes: cache.bytes,
      memory,
    },
    withTabs,
    found ?? (await discover()),
  );
  const live = new Set(r.rows.map((row) => row.id));
  memory.forget(live);
  updateCacheState(dirs.cacheDir, (s) => {
    s.bytes = Object.fromEntries(
      Object.entries(cache.bytes).filter(([id]) => live.has(id)),
    );
    for (const id of Object.keys(s.exitIps))
      if (!live.has(id)) delete s.exitIps[id];
  });
  pruneLaunched(dirs.dataDir, launched, r.rows);
  return { ...r, summary: summarize(r.rows) };
}

/** 会话没了就从登记里去掉，免得同名的新会话被认成本插件起的 */
function pruneLaunched(
  dataDir: string,
  launched: Record<string, string>,
  rows: BrowserRow[],
): void {
  const live = new Set(
    rows.flatMap((r) =>
      r.origin.kind === "agent-browser" ? [r.origin.session] : [],
    ),
  );
  const gone = Object.keys(launched).filter((s) => !live.has(s));
  if (!gone.length) return;
  for (const s of gone) delete launched[s];
  try {
    writeLaunched(dataDir, launched);
  } catch {}
}

/** 按 id 找一个开着的浏览器（不取标签页） */
export async function findBrowser(id: string): Promise<Found | undefined> {
  return (await discover()).find((f) => f.id === id);
}

/** 经本插件起的：记下是谁起的，菜单页上显示 */
export function markLaunched(dataDir: string, session: string, by: string) {
  const launched = readLaunched(dataDir);
  launched[session] = by;
  writeLaunched(dataDir, launched);
}

export function rememberExitIp(cacheDir: string, id: string, ip: string) {
  updateCacheState(cacheDir, (s) => {
    s.exitIps[id] = { ip, at: Date.now() };
  });
}
