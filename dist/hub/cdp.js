import fs from "node:fs";
import path from "node:path";
export function debugPortOf(flagPort, userDataDir) {
    if (flagPort && flagPort > 0) return flagPort;
    if (flagPort !== 0 || !userDataDir) return undefined;
    try {
        const first = fs.readFileSync(path.join(userDataDir, "DevToolsActivePort"), "utf8").split("\n")[0];
        const port = Number(first);
        return Number.isInteger(port) && port > 0 && port < 65536 ? port : undefined;
    } catch  {
        return undefined;
    }
}
const HIDDEN = /^(chrome:\/\/newtab|chrome-extension:|devtools:)/;
export function readTabs(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const t of raw){
        if (typeof t !== "object" || t === null) continue;
        const r = t;
        if (r.type !== "page" || typeof r.id !== "string") continue;
        const url = typeof r.url === "string" ? r.url : "";
        if (HIDDEN.test(url)) continue;
        const ws = typeof r.webSocketDebuggerUrl === "string" ? r.webSocketDebuggerUrl : "";
        if (ws && !/^ws:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(ws)) continue;
        out.push({
            id: r.id,
            title: typeof r.title === "string" ? r.title.slice(0, 300) : "",
            url: url.slice(0, 2000),
            ws
        });
    }
    return out;
}
export async function listTabs(port, timeoutMs = 2000) {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(timeoutMs)
    });
    return readTabs(await res.json());
}
export function callPage(ws, method, params = {}, timeoutMs = 5000) {
    return new Promise((resolve, reject)=>{
        const sock = new WebSocket(ws);
        const timer = setTimeout(()=>{
            sock.close();
            reject(new Error("timeout"));
        }, timeoutMs);
        const done = (fn)=>{
            clearTimeout(timer);
            sock.close();
            fn();
        };
        sock.onopen = ()=>sock.send(JSON.stringify({
                id: 1,
                method,
                params
            }));
        sock.onerror = ()=>done(()=>reject(new Error("debug port unreachable")));
        sock.onmessage = (e)=>{
            let msg;
            try {
                msg = JSON.parse(String(e.data));
            } catch  {
                return;
            }
            if (msg.id !== 1) return;
            const err = msg.error;
            if (err) return done(()=>reject(new Error(err.message ?? "cdp error")));
            done(()=>resolve(msg.result ?? {}));
        };
    });
}
export async function screenshot(ws) {
    const r = await callPage(ws, "Page.captureScreenshot", {
        format: "jpeg",
        quality: 70
    });
    if (typeof r.data !== "string") throw new Error("no image");
    return Buffer.from(r.data, "base64");
}
export async function bringToFront(ws) {
    await callPage(ws, "Page.bringToFront");
}
