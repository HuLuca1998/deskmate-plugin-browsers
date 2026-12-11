/**
 * 扫一遍本机的浏览器（Deskmate adr-029 §2、§4）：读会话文件、跑一次 ps、读抓包批次的 cap.json，
 * 拼成给页面和 agent 的 BrowserRow。只在有变化时、页面要时、agent 问时跑，不定时扫。
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { debugPortOf, listTabs, type Tab } from "./cdp.ts";
import type { MemoryMeter } from "./memory.ts";
import {
  type CapInfo,
  type Found,
  findBrowsers,
  parsePs,
  readCap,
  type Session,
} from "./procs.ts";

const run = promisify(execFile);

export const SESSIONS_DIR =
  process.env.AGENT_BROWSER_HOME ?? path.join(os.homedir(), ".agent-browser");

export interface BrowserRow {
  id: string;
  label: string;
  origin:
    | { kind: "agent-browser"; session: string; launchedBy?: string }
    | { kind: "capture"; batch: string }
    | { kind: "orphan" };
  mode: "headless" | "headed";
  pid?: number;
  memoryMb: number;
  startedAt?: number;
  proxy?: {
    server: string;
    upstream?: string;
    exitIp?: string;
    checkedAt?: number;
  };
  capture?: { dir: string; bytes: number; growing: boolean };
  /** 调试口能不能用：抓包脚本没开、孤儿可能连不上 */
  debug: boolean;
  tabs?: { id: string; title: string; url: string; active: boolean }[];
  tabsError?: string;
  userDataDir?: string;
  args?: string;
}

/** 列会话：<名>.pid 里是守护进程号 */
export function readSessions(dir = SESSIONS_DIR): Session[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out: Session[] = [];
  for (const n of names) {
    if (!n.endsWith(".pid")) continue;
    try {
      const pid = Number(fs.readFileSync(path.join(dir, n), "utf8").trim());
      if (Number.isInteger(pid) && pid > 1)
        out.push({ name: n.slice(0, -4), daemonPid: pid });
    } catch {}
  }
  return out;
}

function readCapFile(batchDir: string): CapInfo | undefined {
  try {
    return readCap(
      JSON.parse(fs.readFileSync(path.join(batchDir, "cap.json"), "utf8")),
      batchDir,
    );
  } catch {
    return undefined;
  }
}

/** 代理地址里的账号密码打码：socks5://user:pass@h:p → socks5://user:••••••@h:p */
export function maskProxy(s: string): string {
  // 账号密码段到主机前最后一个 @ 为止（密码里可能也有 @）
  const m = /^([a-z0-9+.-]+:\/\/)([^/]*)@([^/@]*)(.*)$/i.exec(s);
  if (!m) return s;
  const user = (m[2] ?? "").split(":")[0];
  return `${m[1]}${user}:••••••@${m[3]}${m[4]}`;
}

/** 命令行给人看：代理地址打码，太长截断 */
function shownArgs(command: string): string {
  return maskProxy(command)
    .replace(/(--proxy-server=)(\S+)/, (_, a, b) => a + maskProxy(b))
    .slice(0, 4000);
}

export interface Extra {
  /** 经本插件起的：会话名 → 谁起的（给人看的一行） */
  launchedBy(session: string): string | undefined;
  /** 查过的出口 IP */
  exitIp(id: string): { ip: string; at: number } | undefined;
  /** 上次看到的抓包文件大小，判断还在不在涨 */
  lastBytes: Map<string, number>;
  memory: MemoryMeter;
}

export async function psSnapshot(): Promise<string> {
  const { stdout } = await run(
    "ps",
    ["-axww", "-o", "pid=,ppid=,rss=,etime=,command="],
    {
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  return stdout;
}

export async function scan(
  extra: Extra,
  withTabs: boolean,
): Promise<{ rows: BrowserRow[]; found: Found[] }> {
  const found = findBrowsers(
    parsePs(await psSnapshot()),
    readSessions(),
    readCapFile,
  );
  const now = Date.now();
  const rows = await Promise.all(
    found.map(async (f) => {
      const row = toRow(f, extra, now);
      // 真实内存只在菜单页开着时量（footprint 一次几十毫秒）
      if (withTabs) {
        const mb = await extra.memory.mb(f.id, f.pids);
        if (mb !== undefined) row.memoryMb = mb;
      }
      if (withTabs && row.debug) {
        const port = debugPortOf(f.debugPort, f.userDataDir);
        if (port === undefined) row.debug = false;
        else
          try {
            row.tabs = (await listTabs(port)).map((t: Tab, i) => ({
              id: t.id,
              title: t.title,
              url: t.url,
              active: i === 0,
            }));
          } catch {
            row.tabsError = "unreachable";
          }
      }
      return row;
    }),
  );
  return { rows, found };
}

function toRow(f: Found, extra: Extra, now: number): BrowserRow {
  const o = f.origin;
  const row: BrowserRow = {
    id: f.id,
    label:
      o.kind === "agent-browser"
        ? o.session
        : o.kind === "capture"
          ? o.batch
          : `chrome-${f.chrome?.pid ?? "?"}`,
    origin:
      o.kind === "agent-browser"
        ? { kind: "agent-browser", session: o.session }
        : o.kind === "capture"
          ? { kind: "capture", batch: o.batch }
          : { kind: "orphan" },
    mode: f.headless ? "headless" : "headed",
    memoryMb: Math.round(f.rssKb / 1024),
    // 抓包脚本没给 --cdp 时 Chrome 不开调试口
    debug: f.debugPort !== undefined,
  };
  if (o.kind === "agent-browser") {
    const by = extra.launchedBy(o.session);
    if (by)
      row.origin = {
        kind: "agent-browser",
        session: o.session,
        launchedBy: by,
      };
  }
  if (f.chrome) {
    row.pid = f.chrome.pid;
    row.startedAt = now - f.chrome.ageS * 1000;
    row.args = shownArgs(f.chrome.command);
  }
  if (f.userDataDir) row.userDataDir = f.userDataDir;
  if (o.kind === "capture") {
    const cap = o.cap;
    const proxy: NonNullable<BrowserRow["proxy"]> = {
      server: maskProxy(f.proxyServer ?? ""),
    };
    if (cap.upstream) proxy.upstream = maskProxy(cap.upstream);
    if (cap.exitIp) proxy.exitIp = cap.exitIp;
    row.proxy = proxy;
    let bytes = 0;
    try {
      bytes = fs.statSync(path.join(cap.dir, "traffic.mitm")).size;
    } catch {}
    const last = extra.lastBytes.get(f.id);
    extra.lastBytes.set(f.id, bytes);
    row.capture = {
      dir: cap.dir,
      bytes,
      growing: last === undefined || bytes > last,
    };
  } else if (f.proxyServer) {
    row.proxy = { server: maskProxy(f.proxyServer) };
  }
  const checked = extra.exitIp(f.id);
  if (row.proxy && checked) {
    row.proxy.exitIp = checked.ip;
    row.proxy.checkedAt = checked.at;
  }
  return row;
}
