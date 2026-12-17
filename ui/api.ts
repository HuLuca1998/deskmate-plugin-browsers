/**
 * 菜单页和插件命令说话的唯一入口（Deskmate 插件接口 3.0：页面 ctx.call 跑 src/main.ts 里的命令）。
 * 界面代码只用这里导出的函数和类型。命令回来的东西当 unknown，逐项检查后才交给界面（Deskmate 硬规矩 4）。
 */

export interface Tab {
  id: string;
  title: string;
  url: string;
  active: boolean;
}

export type Origin =
  | { kind: "agent-browser"; session: string; launchedBy?: string }
  | { kind: "capture"; batch: string }
  | { kind: "orphan" };

export interface BrowserRow {
  id: string;
  label: string;
  origin: Origin;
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
  /** 调试口能不能用：不能用时没有标签页、截不了图 */
  debug: boolean;
  tabs?: Tab[];
  tabsError?: string;
  userDataDir?: string;
  args?: string;
}

export interface Summary {
  total: number;
  headed: number;
  capture: number;
  orphan: number;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined =>
  typeof v === "string" ? v : undefined;
const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

function readOrigin(v: unknown): Origin | undefined {
  if (!isObj(v)) return undefined;
  if (v.kind === "agent-browser") {
    const session = str(v.session);
    if (!session) return undefined;
    const launchedBy = str(v.launchedBy);
    return launchedBy
      ? { kind: "agent-browser", session, launchedBy }
      : { kind: "agent-browser", session };
  }
  if (v.kind === "capture") {
    const batch = str(v.batch);
    return batch ? { kind: "capture", batch } : undefined;
  }
  return v.kind === "orphan" ? { kind: "orphan" } : undefined;
}

function readTab(v: unknown): Tab | undefined {
  if (!isObj(v)) return undefined;
  const id = str(v.id);
  const url = str(v.url);
  if (!id || url === undefined) return undefined;
  return { id, url, title: str(v.title) ?? "", active: v.active === true };
}

export function readRow(v: unknown): BrowserRow | undefined {
  if (!isObj(v)) return undefined;
  const id = str(v.id);
  const origin = readOrigin(v.origin);
  if (!id || !origin || (v.mode !== "headless" && v.mode !== "headed"))
    return undefined;
  const row: BrowserRow = {
    id,
    label: str(v.label) ?? id,
    origin,
    mode: v.mode,
    memoryMb: Math.max(0, Math.round(num(v.memoryMb) ?? 0)),
    debug: v.debug === true,
  };
  const pid = num(v.pid);
  if (pid !== undefined) row.pid = pid;
  const startedAt = num(v.startedAt);
  if (startedAt !== undefined) row.startedAt = startedAt;
  if (isObj(v.proxy)) {
    const server = str(v.proxy.server);
    if (server) {
      const upstream = str(v.proxy.upstream);
      const exitIp = str(v.proxy.exitIp);
      const checkedAt = num(v.proxy.checkedAt);
      row.proxy = { server };
      if (upstream) row.proxy.upstream = upstream;
      if (exitIp) row.proxy.exitIp = exitIp;
      if (checkedAt !== undefined) row.proxy.checkedAt = checkedAt;
    }
  }
  if (isObj(v.capture)) {
    const dir = str(v.capture.dir);
    if (dir) {
      row.capture = {
        dir,
        bytes: num(v.capture.bytes) ?? 0,
        growing: v.capture.growing === true,
      };
    }
  }
  if (Array.isArray(v.tabs))
    row.tabs = v.tabs.map(readTab).filter((t): t is Tab => t !== undefined);
  const tabsError = str(v.tabsError);
  if (tabsError) row.tabsError = tabsError;
  const udd = str(v.userDataDir);
  if (udd) row.userDataDir = udd;
  const args = str(v.args);
  if (args) row.args = args;
  return row;
}

export function readSummary(v: unknown): Summary | undefined {
  if (!isObj(v)) return undefined;
  const n = (x: unknown) =>
    typeof x === "number" && Number.isInteger(x) && x >= 0 ? x : undefined;
  const total = n(v.total);
  const headed = n(v.headed);
  const capture = n(v.capture);
  const orphan = n(v.orphan);
  if (
    total === undefined ||
    headed === undefined ||
    capture === undefined ||
    orphan === undefined
  )
    return undefined;
  return { total, headed, capture, orphan };
}

/** 给主人看的错误：命令抛的英文码 → 中文 */
export class BrowsersError extends Error {}

const MESSAGES: Record<string, string> = {
  gone: "这个浏览器已经关了",
  "no proxy": "这个浏览器没走代理",
  "exit-ip-unknown": "出口 IP 查不到：代理可能不通",
  "no capture dir": "这个浏览器没有抓包目录",
  "no debug port": "这个浏览器没开调试口",
  "no tab": "这个浏览器没有能截的页",
  "headless browsers have no window": "无头浏览器没有窗口",
  "only agent-browser sessions": "只有 agent-browser 会话能这样做",
};

/** 命令自己抛的错（宿主的 pluginCallFailed）：message 就是命令抛的那句 */
const CALL_FAILED = 50214;

export function errorText(raw: string): string {
  if (MESSAGES[raw]) return MESSAGES[raw];
  if (raw.includes("restarted the browser"))
    return "agent-browser 把它重启了，页面状态没了";
  if (/ECONNREFUSED|timeout|timed out|unreachable/i.test(raw))
    return "连不上这个浏览器的调试口";
  return raw;
}

type Caller = <T = unknown>(method: string, params?: unknown) => Promise<T>;
let caller: Caller | undefined;

/** 接上宿主：app.ts 在 connect() 之后把 ctx.call 交进来 */
export function setCaller(fn: Caller | undefined): void {
  caller = fn;
}

async function call<T = unknown>(method: string, params?: unknown): Promise<T> {
  if (!caller)
    throw new BrowsersError("没接上 Deskmate：这个页面要在 Deskmate 里打开");
  try {
    return await caller<T>(method, params);
  } catch (e) {
    const err = e as { code?: unknown; message?: unknown } | null;
    const msg = typeof err?.message === "string" ? err.message : String(e);
    // 不是命令自己抛的（宿主等超时了、插件进程起不来）：说清楚是哪一步
    throw new BrowsersError(
      err?.code === CALL_FAILED || err?.code === undefined
        ? errorText(msg)
        : `浏览器管家没答上来（${msg}）`,
    );
  }
}

const bad = () => new BrowsersError("浏览器管家回的数据不对");

export async function listBrowsers(): Promise<{
  rows: BrowserRow[];
  summary: Summary;
}> {
  const body: unknown = await call("list");
  if (!isObj(body) || !Array.isArray(body.rows)) throw bad();
  const rows = body.rows
    .map(readRow)
    .filter((r): r is BrowserRow => r !== undefined);
  return {
    rows,
    summary: readSummary(body.summary) ?? {
      total: rows.length,
      headed: 0,
      capture: 0,
      orphan: 0,
    },
  };
}

export interface Shot {
  /** blob: 地址，换下一张前 URL.revokeObjectURL 掉旧的 */
  url: string;
  at: number;
  tabId: string;
}

/** base64 的 JPEG → blob: 地址 */
export function jpegUrl(base64: string): string {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
}

/** 截一张：tab 不给就截当前标签页。约几十毫秒，不影响正在用这个浏览器的 AI */
export async function shoot(id: string, tab?: string): Promise<Shot> {
  const body: unknown = await call("shoot", tab ? { id, tab } : { id });
  const data = isObj(body) ? str(body.data) : undefined;
  if (!isObj(body) || !data) throw bad();
  return {
    url: jpegUrl(data),
    at: num(body.at) ?? Date.now(),
    tabId: str(body.tabId) ?? "",
  };
}

/** 关掉。主人在确认框点了才调 */
export async function closeBrowser(id: string): Promise<void> {
  await call("close", { id });
}

/** 有头的：清掉固定视口，页面跟着窗口大小走 */
export async function followWindow(id: string): Promise<void> {
  await call("follow", { id });
}

/** 有头的：把窗口提到前面 */
export async function bringToFront(id: string): Promise<void> {
  await call("front", { id });
}

/** 经它的代理查一次出口 IP（约 1～10 秒） */
export async function checkExitIp(id: string): Promise<string> {
  const body: unknown = await call("exitIp", { id });
  const ip = isObj(body) ? str(body.ip) : undefined;
  if (!ip) throw new BrowsersError("出口 IP 查不到");
  return ip;
}

/** 在访达里打开抓包目录 */
export async function revealCapture(id: string): Promise<void> {
  await call("reveal", { id });
}
