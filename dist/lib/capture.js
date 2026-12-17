import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
export const CAPTURE_CMDS = [
    "hosts",
    "api",
    "timeline",
    "show",
    "grep",
    "ws"
];
const SCRIPT = path.join(import.meta.dirname, "capture.py");
const OUTPUT_MAX = 100_000;
const TIMEOUT_MS = 180_000;
export function trafficFile(dir) {
    const file = path.join(path.resolve(dir), "traffic.mitm");
    try {
        return fs.statSync(file).isFile() ? file : undefined;
    } catch  {
        return undefined;
    }
}
export function captureArgv(a) {
    if (!CAPTURE_CMDS.includes(a.cmd)) return `cmd must be one of ${CAPTURE_CMDS.join(", ")}`;
    if (a.cmd === "show" && !a.path) return "show needs path (a regex on the request path)";
    if (a.cmd === "grep" && !a.grep) return "grep needs grep (a regex)";
    const out = [
        a.cmd
    ];
    if (a.host) out.push("--host", a.host);
    if (a.path) out.push("--path", a.path);
    if (a.grep) out.push("--grep", a.grep);
    const int = (v, lo, hi)=>v !== undefined && Number.isInteger(v) ? Math.min(hi, Math.max(lo, v)) : undefined;
    const n = int(a.n, 1, 500);
    if (n !== undefined) out.push("--n", String(n));
    const max = int(a.max, 100, 200_000);
    if (max !== undefined) out.push("--max", String(max));
    return out;
}
export function queryCapture(file, argv, signal) {
    const py = process.env.BROWSERS_CAPTURE_PYTHON;
    const [cmd, args] = py ? [
        py,
        [
            SCRIPT,
            file,
            ...argv
        ]
    ] : [
        "uvx",
        [
            "--from",
            "mitmproxy",
            "python",
            SCRIPT,
            file,
            ...argv
        ]
    ];
    return new Promise((resolve, reject)=>{
        execFile(cmd, args, {
            timeout: TIMEOUT_MS,
            maxBuffer: 16 * 1024 * 1024,
            ...signal ? {
                signal
            } : {},
            env: {
                ...process.env,
                PYTHONWARNINGS: "ignore",
                PYTHONIOENCODING: "utf-8"
            }
        }, (err, stdout, stderr)=>{
            if (err) {
                const why = String(stderr).trim().split("\n").slice(-3).join(" ") || err.message;
                reject(new Error(`capture query failed: ${why}`));
                return;
            }
            const text = String(stdout);
            resolve(text.length > OUTPUT_MAX ? `${text.slice(0, OUTPUT_MAX)}\n…(truncated, ${text.length} chars; narrow with host/path/n)` : text);
        });
    });
}
