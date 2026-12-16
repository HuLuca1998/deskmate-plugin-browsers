/**
 * 菜单页和 hub 说话的唯一入口（Deskmate adr-029 §3、§4）。界面代码只用这里导出的函数和类型。
 * hub 来的东西当 unknown，逐项检查后才交给界面（Deskmate 硬规矩 4）。
 *
 * 截图不能直接 <img src> 到 hub：图片请求不带 Origin，hub 会拒。用 shoot() 拿 blob: 地址。
 */

/** 无宿主的预览可以用 ?hub=<地址> 换成假的 hub。 */
function previewHubBase(): string | undefined {
  const loc = (globalThis as { location?: Location }).location;
  if (loc) {
    const q = new URLSearchParams(loc.search).get("hub");
    if (q === "self") return loc.origin;
    if (q && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(q)) return q;
  }
}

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

/** 给主人看的错误：hub 的英文错误码 → 中文 */
export class HubError extends Error {}

const MESSAGES: Record<string, string> = {
  gone: "这个浏览器已经关了",
  "no shot": "还没截过图",
  "no proxy": "这个浏览器没走代理",
  "exit-ip-unknown": "出口 IP 查不到：代理可能不通",
  "no capture dir": "这个浏览器没有抓包目录",
  "headless browsers have no window": "无头浏览器没有窗口",
  "only agent-browser sessions": "只有 agent-browser 会话能这样做",
};

function errorText(raw: string): string {
  if (MESSAGES[raw]) return MESSAGES[raw];
  if (raw.includes("restarted the browser"))
    return "agent-browser 把它重启了，页面状态没了";
  if (/ECONNREFUSED|timeout|timed out/i.test(raw))
    return "连不上这个浏览器的调试口";
  return raw;
}

let getHubAccess: (() => Promise<{ token: string; port: number } | null>) | undefined;

export function setHubAccess(provider: NonNullable<typeof getHubAccess>): void {
  getHubAccess = provider;
}

async function hubAccess() {
  if (!getHubAccess) {
    const base = previewHubBase();
    if (base) return { base };
    throw new Error("Hub unavailable");
  }
  const access = await getHubAccess();
  if (!access) throw new Error("Hub unavailable");
  const { token, port } = access;
  return { base: `http://127.0.0.1:${port}`, token };
}

async function call(path: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    const { base, token } = await hubAccess();
    const headers = new Headers(init?.headers);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    res = await fetch(`${base}${path}`, { ...init, headers, redirect: "error" });
  } catch {
    throw new HubError("后台服务没连上：插件刚装好或刚重启时等几秒");
  }
  if (res.ok) return res;
  let raw = `HTTP ${res.status}`;
  try {
    const body: unknown = await res.json();
    const err = isObj(body) ? str(body.error) : undefined;
    if (err) raw = err;
  } catch {}
  throw new HubError(errorText(raw));
}

const enc = encodeURIComponent;

export async function listBrowsers(): Promise<{
  rows: BrowserRow[];
  summary: Summary;
}> {
  const body: unknown = await (await call("/api/browsers")).json();
  if (!isObj(body) || !Array.isArray(body.rows))
    throw new HubError("后台服务回的数据不对");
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

/**
 * 订变化：hub 有变化就回调（回调里再 listBrowsers）。页面开着时 hub 才去取标签页、量内存，
 * 页面藏起来（onVisibility false）就调返回的函数断开，别让 hub 白干活。
 * connected(false) 时界面显示「后台服务没连上」；断线后隔 3 秒重取令牌并连接。
 */
export function subscribe(
  onChange: (s: Summary) => void,
  connected: (ok: boolean) => void,
): () => void {
  let stopped = false;
  let es: EventSource | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  async function connectEvents() {
    try {
      const { base, token } = await hubAccess();
      if (stopped) return;
      const query = new URLSearchParams({ who: "page" });
      if (token) query.set("token", token);
      es = new EventSource(`${base}/api/events?${query}`);
      es.addEventListener("open", () => connected(true));
      es.addEventListener("error", () => {
        es?.close();
        connected(false);
        if (!stopped) retry = setTimeout(connectEvents, 3000);
      });
      es.addEventListener("changed", (e) => {
        try {
          const s = readSummary(JSON.parse(String((e as MessageEvent).data)));
          if (s) onChange(s);
        } catch {}
      });
    } catch {
      if (stopped) return;
      connected(false);
      retry = setTimeout(connectEvents, 3000);
    }
  }
  void connectEvents();
  return () => {
    stopped = true;
    clearTimeout(retry);
    es?.close();
  };
}

export interface Shot {
  /** blob: 地址，换下一张前 URL.revokeObjectURL 掉旧的 */
  url: string;
  at: number;
  tabId: string;
}

/** 截一张：tab 不给就截当前标签页。约几十毫秒，不影响正在用这个浏览器的 AI */
export async function shoot(id: string, tab?: string): Promise<Shot> {
  const q = tab ? `?tab=${enc(tab)}` : "";
  const meta: unknown = await (
    await call(`/api/browsers/${enc(id)}/shot${q}`, { method: "POST" })
  ).json();
  if (!isObj(meta)) throw new HubError("后台服务回的数据不对");
  const blob = await (await call(`/api/browsers/${enc(id)}/shot`)).blob();
  return {
    url: URL.createObjectURL(blob),
    at: num(meta.at) ?? Date.now(),
    tabId: str(meta.tabId) ?? "",
  };
}

/** 关掉。主人在确认框点了才调 */
export async function closeBrowser(id: string): Promise<void> {
  await call(`/api/browsers/${enc(id)}/close`, { method: "POST" });
}

/** 有头的：清掉固定视口，页面跟着窗口大小走 */
export async function followWindow(id: string): Promise<void> {
  await call(`/api/browsers/${enc(id)}/follow`, { method: "POST" });
}

/** 有头的：把窗口提到前面 */
export async function bringToFront(id: string): Promise<void> {
  await call(`/api/browsers/${enc(id)}/front`, { method: "POST" });
}

/** 经它的代理查一次出口 IP（约 1～10 秒） */
export async function checkExitIp(id: string): Promise<string> {
  const body: unknown = await (
    await call(`/api/browsers/${enc(id)}/exit-ip`, { method: "POST" })
  ).json();
  const ip = isObj(body) ? str(body.ip) : undefined;
  if (!ip) throw new HubError("出口 IP 查不到");
  return ip;
}

/** 在访达里打开抓包目录 */
export async function revealCapture(id: string): Promise<void> {
  await call(`/api/browsers/${enc(id)}/reveal`, { method: "POST" });
}
