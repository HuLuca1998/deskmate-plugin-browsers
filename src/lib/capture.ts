/**
 * 查抓包（Deskmate adr-029 §5 capture_query）：调同目录的 capture.py 读批次里的 traffic.mitm。
 * 读 .mitm 要 mitmproxy 的库：默认经 uvx 借一份（第一次会下载，之后走缓存）；
 * 设了 BROWSERS_CAPTURE_PYTHON 就直接用那个装好了 mitmproxy 的 Python。
 * 不打码：用户 2026-12-11 定了「抓包的所有内容都可以给ai」。
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const CAPTURE_CMDS = ["hosts", "api", "timeline", "show", "grep", "ws"] as const;
export type CaptureCmd = (typeof CAPTURE_CMDS)[number];

export interface CaptureArgs {
  cmd: CaptureCmd;
  host?: string;
  path?: string;
  grep?: string;
  n?: number;
  max?: number;
}

const SCRIPT = path.join(import.meta.dirname, "capture.py");
const OUTPUT_MAX = 100_000;
const TIMEOUT_MS = 180_000;

/** 批次目录 → 里面的抓包文件；不是批次目录（没有 traffic.mitm）回 undefined */
export function trafficFile(dir: string): string | undefined {
  const file = path.join(path.resolve(dir), "traffic.mitm");
  try {
    return fs.statSync(file).isFile() ? file : undefined;
  } catch {
    return undefined;
  }
}

/** 工具参数 → capture.py 的命令行；不认的、缺必填的回错误说明 */
export function captureArgv(a: CaptureArgs): string[] | string {
  if (!CAPTURE_CMDS.includes(a.cmd)) return `cmd must be one of ${CAPTURE_CMDS.join(", ")}`;
  if (a.cmd === "show" && !a.path) return "show needs path (a regex on the request path)";
  if (a.cmd === "grep" && !a.grep) return "grep needs grep (a regex)";
  const out: string[] = [a.cmd];
  if (a.host) out.push("--host", a.host);
  if (a.path) out.push("--path", a.path);
  if (a.grep) out.push("--grep", a.grep);
  const int = (v: number | undefined, lo: number, hi: number) =>
    v !== undefined && Number.isInteger(v) ? Math.min(hi, Math.max(lo, v)) : undefined;
  const n = int(a.n, 1, 500);
  if (n !== undefined) out.push("--n", String(n));
  const max = int(a.max, 100, 200_000);
  if (max !== undefined) out.push("--max", String(max));
  return out;
}

/** 跑一次查询，回文字（太长截到 OUTPUT_MAX）。signal：宿主不等了就停 */
export function queryCapture(
  file: string,
  argv: string[],
  signal?: AbortSignal,
): Promise<string> {
  const py = process.env.BROWSERS_CAPTURE_PYTHON;
  const [cmd, args] = py
    ? [py, [SCRIPT, file, ...argv]]
    : ["uvx", ["--from", "mitmproxy", "python", SCRIPT, file, ...argv]];
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, ...(signal ? { signal } : {}), env: { ...process.env, PYTHONWARNINGS: "ignore", PYTHONIOENCODING: "utf-8" } },
      (err, stdout, stderr) => {
        if (err) {
          const why = String(stderr).trim().split("\n").slice(-3).join(" ") || err.message;
          reject(new Error(`capture query failed: ${why}`));
          return;
        }
        const text = String(stdout);
        resolve(text.length > OUTPUT_MAX ? `${text.slice(0, OUTPUT_MAX)}\n…(truncated, ${text.length} chars; narrow with host/path/n)` : text);
      },
    );
  });
}
