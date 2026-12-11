/**
 * 从进程表和会话文件认出本机所有 agent-browser 浏览器（Deskmate adr-029 §2）。纯函数，不碰文件和进程：
 * 外面读好 `ps` 的输出、`~/.agent-browser/*.pid`、抓包批次的 cap.json 交进来，这里只推导。
 */

export interface Proc {
  pid: number;
  ppid: number;
  rssKb: number;
  /** 起了多少秒 */
  ageS: number;
  command: string;
}

/** `ps -axww -o pid=,ppid=,rss=,etime=,command=` 的一行一行 */
export function parsePs(text: string): Proc[] {
  const out: Proc[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/.exec(line);
    if (!m) continue;
    const ageS = parseEtime(m[4] ?? "");
    if (ageS === undefined) continue;
    out.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      rssKb: Number(m[3]),
      ageS,
      command: m[5] ?? "",
    });
  }
  return out;
}

/** ps 的 etime：[[dd-]hh:]mm:ss */
export function parseEtime(s: string): number | undefined {
  const m = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(s);
  if (!m) return undefined;
  const [d, h, min, sec] = [m[1], m[2], m[3], m[4]].map((v) => Number(v ?? 0));
  return (((d ?? 0) * 24 + (h ?? 0)) * 60 + (min ?? 0)) * 60 + (sec ?? 0);
}

/** 命令行里某个 --开关=值；值可能带空格，到下一个 " --" 为止 */
export function flag(command: string, name: string): string | undefined {
  const i = command.indexOf(` --${name}=`);
  if (i < 0) return undefined;
  const rest = command.slice(i + name.length + 4);
  const end = rest.indexOf(" --");
  return (end < 0 ? rest : rest.slice(0, end)).trim();
}

export const hasFlag = (command: string, name: string): boolean =>
  command.includes(` --${name}`);

/** Chrome 的主进程：带用户数据目录、不是 --type= 的子进程 */
export function isChromeMain(p: Proc): boolean {
  return (
    hasFlag(p.command, "user-data-dir=") &&
    !hasFlag(p.command, "type=") &&
    /chrom/i.test(p.command.split(" --")[0] ?? "")
  );
}

export interface Session {
  name: string;
  /** 守护进程，从 <名>.pid 读的 */
  daemonPid: number;
}

/** 抓包批次的 cap.json（gosaic cap.py 写的），只取用得到的几项 */
export interface CapInfo {
  dir: string;
  chromePid?: number;
  proxyPid?: number;
  bridgePid?: number;
  upstream?: string;
  exitIp?: string;
  cdpPort?: number;
  started?: string;
}

export function readCap(raw: unknown, dir: string): CapInfo | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return undefined;
  const r = raw as Record<string, unknown>;
  const int = (v: unknown) =>
    typeof v === "number" && Number.isInteger(v) && v > 0 ? v : undefined;
  const str = (v: unknown) =>
    typeof v === "string" && v.length > 0 && v.length < 300 ? v : undefined;
  const out: CapInfo = { dir };
  const set = <K extends keyof CapInfo>(k: K, v: CapInfo[K] | undefined) => {
    if (v !== undefined) out[k] = v;
  };
  set("chromePid", int(r.chrome_pid));
  set("proxyPid", int(r.proxy_pid));
  set("bridgePid", int(r.bridge_pid));
  set("upstream", str(r.upstream));
  set("exitIp", str(r.exit_ip));
  set("cdpPort", int(r.cdp_port));
  set("started", str(r.started));
  return out;
}

export type Origin =
  | { kind: "agent-browser"; session: string; daemonPid: number }
  | { kind: "capture"; batch: string; cap: CapInfo }
  | { kind: "orphan" };

/** 一个找到的浏览器，还没问调试口（标签页另取） */
export interface Found {
  id: string;
  origin: Origin;
  /** Chrome 主进程；守护进程在、Chrome 还没起来时没有 */
  chrome?: Proc;
  headless: boolean;
  proxyServer?: string;
  userDataDir?: string;
  /** 调试端口：0 是随机挑的，要读 DevToolsActivePort */
  debugPort?: number;
  windowSize?: string;
  /** Chrome 进程树的 RSS 合计（KB）：含共享内存，偏大，只在量不到 footprint 时用 */
  rssKb: number;
  /** Chrome 进程树的全部进程号，量真实内存用 */
  pids: number[];
}

/** 把用户数据目录里的 chrome-profile 的上一级当抓包批次目录 */
export function batchDirOf(userDataDir: string): string | undefined {
  const m = /^(.*)\/chrome-profile\/?$/.exec(userDataDir);
  return m?.[1];
}

/** 是不是 agent-browser 起的 Chrome（临时用户目录或它下载的浏览器） */
export function looksAgentBrowser(command: string): boolean {
  return (
    command.includes("agent-browser-chrome-") ||
    command.includes("/.agent-browser/browsers/")
  );
}

/**
 * 认出所有浏览器：
 * - 每个会话的守护进程下面那个 Chrome；
 * - 用户目录是「批次/chrome-profile」且批次里有 cap.json 的，是抓包脚本起的；
 * - 剩下像 agent-browser 起的、但父进程不是活着的守护进程的，是孤儿。
 */
export function findBrowsers(
  procs: Proc[],
  sessions: Session[],
  caps: (batchDir: string) => CapInfo | undefined,
): Found[] {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const children = new Map<number, Proc[]>();
  for (const p of procs) {
    const list = children.get(p.ppid) ?? [];
    list.push(p);
    children.set(p.ppid, list);
  }
  const tree = (root: Proc): Proc[] => {
    const out: Proc[] = [];
    const stack = [root];
    const seen = new Set<number>();
    while (stack.length) {
      const p = stack.pop() as Proc;
      if (seen.has(p.pid)) continue;
      seen.add(p.pid);
      out.push(p);
      stack.push(...(children.get(p.pid) ?? []));
    }
    return out;
  };
  const describe = (id: string, origin: Origin, chrome?: Proc): Found => {
    const c = chrome?.command ?? "";
    const port = Number(flag(c, "remote-debugging-port"));
    const all = chrome ? tree(chrome) : [];
    const found: Found = {
      id,
      origin,
      headless: chrome ? hasFlag(c, "headless") : true,
      rssKb: all.reduce((n, p) => n + p.rssKb, 0),
      pids: all.map((p) => p.pid),
    };
    if (chrome) found.chrome = chrome;
    const proxy = flag(c, "proxy-server");
    if (proxy) found.proxyServer = proxy;
    const udd = flag(c, "user-data-dir");
    if (udd) found.userDataDir = udd;
    if (
      Number.isInteger(port) &&
      port >= 0 &&
      c.includes("remote-debugging-port")
    )
      found.debugPort = port;
    const size = flag(c, "window-size");
    if (size) found.windowSize = size;
    return found;
  };

  const out: Found[] = [];
  const claimed = new Set<number>();
  const daemons = new Set<number>();
  for (const s of sessions) {
    const daemon = byPid.get(s.daemonPid);
    if (!daemon) continue; // 会话文件还在、进程没了：不显示
    daemons.add(daemon.pid);
    const chrome = (children.get(daemon.pid) ?? []).find(isChromeMain);
    if (chrome) claimed.add(chrome.pid);
    out.push(
      describe(
        s.name,
        { kind: "agent-browser", session: s.name, daemonPid: daemon.pid },
        chrome,
      ),
    );
  }
  for (const p of procs) {
    if (claimed.has(p.pid) || !isChromeMain(p)) continue;
    const udd = flag(p.command, "user-data-dir") ?? "";
    const batch = batchDirOf(udd);
    const cap = batch ? caps(batch) : undefined;
    if (batch && cap) {
      const name = batch.split("/").pop() ?? batch;
      out.push(
        describe(`cap:${name}`, { kind: "capture", batch: name, cap }, p),
      );
      continue;
    }
    if (looksAgentBrowser(p.command) && !daemons.has(p.ppid))
      out.push(describe(`orphan:${p.pid}`, { kind: "orphan" }, p));
  }
  return out;
}
