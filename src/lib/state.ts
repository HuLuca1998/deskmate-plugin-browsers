/**
 * 跨调用要留下的几样（插件接口 3.0：每条命令都可能在一个新进程里跑，内存里的只当缓存）。
 * - 谁经本插件起的会话：数据目录 launched.json（清缓存不丢，丢了页面上就认不出是 Deskmate 起的）；
 * - 查过的出口 IP、抓包文件上次的大小、上次交给组件的样子：缓存目录 state.json（清了下次重建）。
 * 读来的当 unknown 逐项查；写先写临时文件再改名，读的一方不会读到半截。
 */
import fs from "node:fs";
import path from "node:path";
import type { Growth } from "./scan.ts";

export interface CacheState {
  exitIps: Record<string, { ip: string; at: number }>;
  bytes: Record<string, Growth>;
  /** 上次交给组件的样子（JSON），一样就不再交 */
  widget?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function readLaunchedFile(file: string): Record<string, string> | undefined {
  const raw = readJson(file);
  if (!isObj(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw))
    if (typeof v === "string" && v.length < 200) out[k] = v;
  return out;
}

/**
 * 经本插件起的会话：会话名 → 谁起的。0.3 的 hub 把它放在 `<数据目录>/hub/launched.json`，
 * 那个目录里还有 hub 的令牌和端口文件；第一次读到就搬过来，旧目录整个删掉。
 */
export function readLaunched(dataDir: string): Record<string, string> {
  const file = path.join(dataDir, "launched.json");
  const own = readLaunchedFile(file);
  if (own) return own;
  const legacyDir = path.join(dataDir, "hub");
  if (!fs.existsSync(legacyDir)) return {};
  const legacy = readLaunchedFile(path.join(legacyDir, "launched.json")) ?? {};
  try {
    writeJson(file, legacy);
    fs.rmSync(legacyDir, { recursive: true, force: true });
  } catch {}
  return legacy;
}

export function writeLaunched(
  dataDir: string,
  launched: Record<string, string>,
): void {
  writeJson(path.join(dataDir, "launched.json"), launched);
}

export function readCacheState(cacheDir: string): CacheState {
  const raw = readJson(path.join(cacheDir, "state.json"));
  const out: CacheState = { exitIps: {}, bytes: {} };
  if (!isObj(raw)) return out;
  if (isObj(raw.exitIps))
    for (const [id, v] of Object.entries(raw.exitIps))
      if (isObj(v) && typeof v.ip === "string" && num(v.at))
        out.exitIps[id] = { ip: v.ip, at: v.at };
  if (isObj(raw.bytes))
    for (const [id, v] of Object.entries(raw.bytes))
      if (isObj(v) && num(v.bytes) && num(v.changedAt))
        out.bytes[id] = { bytes: v.bytes, changedAt: v.changedAt };
  if (typeof raw.widget === "string") out.widget = raw.widget;
  return out;
}

/** 读、改、写一气呵成（全是同步的，同一个进程里几条命令并发也不会互相盖掉） */
export function updateCacheState(
  cacheDir: string,
  fn: (s: CacheState) => void,
): CacheState {
  const s = readCacheState(cacheDir);
  fn(s);
  try {
    writeJson(path.join(cacheDir, "state.json"), s);
  } catch {}
  return s;
}
