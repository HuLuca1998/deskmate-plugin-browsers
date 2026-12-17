/**
 * 主人和 agent 能做的几件事（Deskmate adr-029 §6.3）：关、跟随窗口、置前、查出口 IP、在访达里打开。
 * 关进程只按 PID，而且关之前用刚扫的进程表再核对一次是不是那个进程（绝不 pkill / killall）。
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { bringToFront, debugPortOf, listTabs, screenshot } from "./cdp.ts";
import {
  type Found,
  flag,
  hasFlag,
  isChromeMain,
  looksAgentBrowser,
  type Proc,
  parsePs,
} from "./procs.ts";
import { psSnapshot } from "./scan.ts";

const run = promisify(execFile);
const AGENT_BROWSER = process.env.AGENT_BROWSER_BIN ?? "agent-browser";

/** 调 agent-browser CLI；回 stdout，失败抛错带 stderr 最后几行。signal：宿主不等了（超时）就停 */
export async function cli(
  args: string[],
  timeoutMs = 60_000,
  signal?: AbortSignal,
): Promise<string> {
  try {
    const { stdout } = await run(AGENT_BROWSER, args, {
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      ...(signal ? { signal } : {}),
    });
    return stdout;
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const tail = (e.stderr || e.stdout || e.message || "failed")
      .trim()
      .split("\n")
      .slice(-4)
      .join("\n");
    throw new Error(tail);
  }
}

function alive(
  procs: Proc[],
  pid: number | undefined,
  test: (p: Proc) => boolean,
): Proc | undefined {
  if (!pid) return undefined;
  const p = procs.find((x) => x.pid === pid);
  return p && test(p) ? p : undefined;
}

function kill(pid: number): void {
  try {
    process.kill(pid, "SIGTERM");
  } catch {}
}

/**
 * 起这个浏览器时的启动参数，从 Chrome 的命令行倒推。实测（agent-browser 0.27.1）：对一个会话发命令时
 * 不带它起的时候的启动参数，agent-browser 会按默认参数重启浏览器——有头的变无头、代理丢掉、页面全没。
 * 所以替谁发命令都带上这几样；倒推不出来的（--args 加的别的）发完再核对 Chrome 有没有换。
 */
export function launchFlags(f: Found): string[] {
  const c = f.chrome?.command;
  if (!c) return [];
  const out: string[] = [];
  if (!hasFlag(c, "headless")) out.push("--headed");
  const proxy = flag(c, "proxy-server");
  if (proxy) out.push("--proxy", proxy);
  const bypass = flag(c, "proxy-bypass-list");
  if (bypass) out.push("--proxy-bypass", bypass);
  const ua = flag(c, "user-agent");
  if (ua) out.push("--user-agent", ua);
  return out;
}

const LAUNCH_OPTS = new Set([
  "--headed",
  "--proxy",
  "--proxy-bypass",
  "--user-agent",
  "--args",
  "--profile",
  "--executable-path",
  "--state",
  "--extension",
]);

/** 对已经开着的会话发命令：带上它的启动参数；调用的人自己写了启动参数就用他的 */
export function sessionArgs(f: Found, args: string[]): string[] {
  const own = args.some((a) => LAUNCH_OPTS.has(a.split("=")[0] ?? ""));
  return own ? args : [...launchFlags(f), ...args];
}

/** 发完核对：Chrome 换了进程号就是被 agent-browser 重启了 */
export async function restarted(f: Found): Promise<boolean> {
  if (f.origin.kind !== "agent-browser" || !f.chrome) return false;
  const procs = parsePs(await psSnapshot());
  const daemonPid = f.origin.daemonPid;
  const now = procs.find((p) => p.ppid === daemonPid && isChromeMain(p));
  return now !== undefined && now.pid !== f.chrome.pid;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 关一个浏览器，全按 PID，不经 agent-browser CLI（发命令可能先把它重启一遍）：
 * 会话关守护进程（实测它会带着 Chrome 一起退、清掉会话文件），3 秒后 Chrome 还在就关 Chrome；
 * 抓包按 cap.json 的顺序：浏览器 → 代理 → bridge；孤儿关 Chrome。
 */
export async function closeBrowser(f: Found): Promise<void> {
  const o = f.origin;
  let procs = parsePs(await psSnapshot());
  if (o.kind === "agent-browser") {
    const daemon = alive(procs, o.daemonPid, (p) =>
      p.command.includes("agent-browser"),
    );
    if (daemon) kill(daemon.pid);
    for (let i = 0; i < 6 && f.chrome; i++) {
      await wait(500);
      procs = parsePs(await psSnapshot());
      if (!alive(procs, f.chrome.pid, isChromeMain)) return;
    }
    const chrome = alive(procs, f.chrome?.pid, isChromeMain);
    if (chrome) kill(chrome.pid);
    return;
  }
  if (o.kind === "capture") {
    const udd = f.userDataDir ?? "\0";
    const chrome = alive(
      procs,
      f.chrome?.pid,
      (p) => isChromeMain(p) && p.command.includes(udd),
    );
    const proxy = alive(procs, o.cap.proxyPid, (p) =>
      /mitm(dump|proxy)/.test(p.command),
    );
    const bridge = alive(procs, o.cap.bridgePid, (p) =>
      p.command.includes("bridge"),
    );
    for (const p of [chrome, proxy, bridge]) if (p) kill(p.pid);
    return;
  }
  const chrome = alive(
    procs,
    f.chrome?.pid,
    (p) => isChromeMain(p) && looksAgentBrowser(p.command),
  );
  if (chrome) kill(chrome.pid);
}

/** 清掉固定视口，页面跟着窗口走（实测只有经 agent-browser 自己的连接清得掉）。只对有头的会话有意义 */
export async function followWindow(f: Found): Promise<void> {
  if (f.origin.kind !== "agent-browser")
    throw new Error("only agent-browser sessions");
  if (f.headless) throw new Error("headless browsers have no window");
  await cli(
    [
      "--session",
      f.origin.session,
      ...launchFlags(f),
      "set",
      "viewport",
      "0",
      "0",
    ],
    20_000,
  );
  if (await restarted(f))
    throw new Error(
      "agent-browser restarted the browser (unknown launch args)",
    );
}

export interface Shot {
  at: number;
  tabId: string;
  jpeg: Buffer;
}

/** 截一张：默认当前页，也可以指定标签页。只连一下调试口，不碰 agent-browser 的会话 */
export async function shoot(f: Found, tabId?: string): Promise<Shot> {
  const port = debugPortOf(f.debugPort, f.userDataDir);
  if (port === undefined) throw new Error("no debug port");
  const tabs = await listTabs(port);
  const tab = tabId ? tabs.find((t) => t.id === tabId) : tabs[0];
  if (!tab?.ws) throw new Error("no tab");
  return { at: Date.now(), tabId: tab.id, jpeg: await screenshot(tab.ws) };
}

/** 把当前页带到前面（有头的才有意义） */
export async function front(f: Found): Promise<void> {
  const port = debugPortOf(f.debugPort, f.userDataDir);
  if (port === undefined) throw new Error("no debug port");
  const [tab] = await listTabs(port);
  if (!tab?.ws) throw new Error("no tab");
  await bringToFront(tab.ws);
}

const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/;
const IPV6 = /^[0-9a-f:]{2,39}$/i;

/** 经这个代理查一次出口 IP（只在主人点了、或 agent 要时查） */
export async function checkExitIp(proxyServer: string): Promise<string> {
  // Chrome 的 --proxy-server 可能写成 host:port（默认 http）
  const proxy = /^[a-z0-9]+:\/\//i.test(proxyServer)
    ? proxyServer
    : `http://${proxyServer}`;
  const url = proxy.startsWith("socks5://")
    ? proxy.replace("socks5://", "socks5h://")
    : proxy;
  const { stdout } = await run(
    "curl",
    ["-s", "-m", "10", "-x", url, "https://api.ipify.org"],
    {
      timeout: 15_000,
    },
  );
  const ip = stdout.trim();
  if (!IPV4.test(ip) && !IPV6.test(ip)) throw new Error("exit ip unknown");
  return ip;
}

/** 在访达里打开（只给扫出来的抓包目录，不收外面传的任意路径） */
export async function reveal(dir: string): Promise<void> {
  await run("open", [dir], { timeout: 10_000 });
}
