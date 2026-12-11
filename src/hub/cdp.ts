/**
 * Chrome 调试口（Deskmate adr-029 §6.2、§11 实测）：只做三件事——列标签页、截一帧、把一页带到前面。
 * 每次连一下就断，不订阅、不开录屏，AI 那边察觉不到。
 */
import fs from "node:fs";
import path from "node:path";

export interface Tab {
  id: string;
  title: string;
  url: string;
  ws: string;
}

/** 调试端口：命令行给了固定端口就用它，给的 0 就读用户目录下的 DevToolsActivePort */
export function debugPortOf(
  flagPort: number | undefined,
  userDataDir: string | undefined,
): number | undefined {
  if (flagPort && flagPort > 0) return flagPort;
  if (flagPort !== 0 || !userDataDir) return undefined;
  try {
    const first = fs
      .readFileSync(path.join(userDataDir, "DevToolsActivePort"), "utf8")
      .split("\n")[0];
    const port = Number(first);
    return Number.isInteger(port) && port > 0 && port < 65536
      ? port
      : undefined;
  } catch {
    return undefined;
  }
}

/** 不算主人开着的页：新标签页、扩展、开发者工具 */
const HIDDEN = /^(chrome:\/\/newtab|chrome-extension:|devtools:)/;

/** /json/list 的结果 → 主人看得到的页（第一个是最近激活的） */
export function readTabs(raw: unknown): Tab[] {
  if (!Array.isArray(raw)) return [];
  const out: Tab[] = [];
  for (const t of raw) {
    if (typeof t !== "object" || t === null) continue;
    const r = t as Record<string, unknown>;
    if (r.type !== "page" || typeof r.id !== "string") continue;
    const url = typeof r.url === "string" ? r.url : "";
    if (HIDDEN.test(url)) continue;
    const ws =
      typeof r.webSocketDebuggerUrl === "string" ? r.webSocketDebuggerUrl : "";
    // 只连本机：调试地址理应是 127.0.0.1 / localhost
    if (ws && !/^ws:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(ws)) continue;
    out.push({
      id: r.id,
      title: typeof r.title === "string" ? r.title.slice(0, 300) : "",
      url: url.slice(0, 2000),
      ws,
    });
  }
  return out;
}

export async function listTabs(port: number, timeoutMs = 2000): Promise<Tab[]> {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  return readTabs(await res.json());
}

/** 连一下页面的调试地址，发一条命令拿结果就断 */
export function callPage(
  ws: string,
  method: string,
  params: Record<string, unknown> = {},
  timeoutMs = 5000,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const sock = new WebSocket(ws);
    const timer = setTimeout(() => {
      sock.close();
      reject(new Error("timeout"));
    }, timeoutMs);
    const done = (fn: () => void) => {
      clearTimeout(timer);
      sock.close();
      fn();
    };
    sock.onopen = () => sock.send(JSON.stringify({ id: 1, method, params }));
    sock.onerror = () =>
      done(() => reject(new Error("debug port unreachable")));
    sock.onmessage = (e) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(e.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      if (msg.id !== 1) return;
      const err = msg.error as { message?: string } | undefined;
      if (err) return done(() => reject(new Error(err.message ?? "cdp error")));
      done(() => resolve((msg.result ?? {}) as Record<string, unknown>));
    };
  });
}

/** 截当前这一页的一帧（JPEG）。实测 17 毫秒、约 40 KB */
export async function screenshot(ws: string): Promise<Buffer> {
  const r = await callPage(ws, "Page.captureScreenshot", {
    format: "jpeg",
    quality: 70,
  });
  if (typeof r.data !== "string") throw new Error("no image");
  return Buffer.from(r.data, "base64");
}

export async function bringToFront(ws: string): Promise<void> {
  await callPage(ws, "Page.bringToFront");
}
