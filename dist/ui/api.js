const isObj = (v)=>typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v)=>typeof v === "string" ? v : undefined;
const num = (v)=>typeof v === "number" && Number.isFinite(v) ? v : undefined;
function readOrigin(v) {
    if (!isObj(v)) return undefined;
    if (v.kind === "agent-browser") {
        const session = str(v.session);
        if (!session) return undefined;
        const launchedBy = str(v.launchedBy);
        return launchedBy ? {
            kind: "agent-browser",
            session,
            launchedBy
        } : {
            kind: "agent-browser",
            session
        };
    }
    if (v.kind === "capture") {
        const batch = str(v.batch);
        return batch ? {
            kind: "capture",
            batch
        } : undefined;
    }
    return v.kind === "orphan" ? {
        kind: "orphan"
    } : undefined;
}
function readTab(v) {
    if (!isObj(v)) return undefined;
    const id = str(v.id);
    const url = str(v.url);
    if (!id || url === undefined) return undefined;
    return {
        id,
        url,
        title: str(v.title) ?? "",
        active: v.active === true
    };
}
export function readRow(v) {
    if (!isObj(v)) return undefined;
    const id = str(v.id);
    const origin = readOrigin(v.origin);
    if (!id || !origin || v.mode !== "headless" && v.mode !== "headed") return undefined;
    const row = {
        id,
        label: str(v.label) ?? id,
        origin,
        mode: v.mode,
        memoryMb: Math.max(0, Math.round(num(v.memoryMb) ?? 0)),
        debug: v.debug === true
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
            row.proxy = {
                server
            };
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
                growing: v.capture.growing === true
            };
        }
    }
    if (Array.isArray(v.tabs)) row.tabs = v.tabs.map(readTab).filter((t)=>t !== undefined);
    const tabsError = str(v.tabsError);
    if (tabsError) row.tabsError = tabsError;
    const udd = str(v.userDataDir);
    if (udd) row.userDataDir = udd;
    const args = str(v.args);
    if (args) row.args = args;
    return row;
}
export function readSummary(v) {
    if (!isObj(v)) return undefined;
    const n = (x)=>typeof x === "number" && Number.isInteger(x) && x >= 0 ? x : undefined;
    const total = n(v.total);
    const headed = n(v.headed);
    const capture = n(v.capture);
    const orphan = n(v.orphan);
    if (total === undefined || headed === undefined || capture === undefined || orphan === undefined) return undefined;
    return {
        total,
        headed,
        capture,
        orphan
    };
}
export class BrowsersError extends Error {
}
const MESSAGES = {
    gone: "这个浏览器已经关了",
    "no proxy": "这个浏览器没走代理",
    "exit-ip-unknown": "出口 IP 查不到：代理可能不通",
    "no capture dir": "这个浏览器没有抓包目录",
    "no debug port": "这个浏览器没开调试口",
    "no tab": "这个浏览器没有能截的页",
    "headless browsers have no window": "无头浏览器没有窗口",
    "only agent-browser sessions": "只有 agent-browser 会话能这样做"
};
const CALL_FAILED = 50214;
export function errorText(raw) {
    if (MESSAGES[raw]) return MESSAGES[raw];
    if (raw.includes("restarted the browser")) return "agent-browser 把它重启了，页面状态没了";
    if (/ECONNREFUSED|timeout|timed out|unreachable/i.test(raw)) return "连不上这个浏览器的调试口";
    return raw;
}
let caller;
export function setCaller(fn) {
    caller = fn;
}
async function call(method, params) {
    if (!caller) throw new BrowsersError("没接上 Deskmate：这个页面要在 Deskmate 里打开");
    try {
        return await caller(method, params);
    } catch (e) {
        const err = e;
        const msg = typeof err?.message === "string" ? err.message : String(e);
        throw new BrowsersError(err?.code === CALL_FAILED || err?.code === undefined ? errorText(msg) : `浏览器管家没答上来（${msg}）`);
    }
}
const bad = ()=>new BrowsersError("浏览器管家回的数据不对");
export async function listBrowsers() {
    const body = await call("list");
    if (!isObj(body) || !Array.isArray(body.rows)) throw bad();
    const rows = body.rows.map(readRow).filter((r)=>r !== undefined);
    return {
        rows,
        summary: readSummary(body.summary) ?? {
            total: rows.length,
            headed: 0,
            capture: 0,
            orphan: 0
        }
    };
}
export function jpegUrl(base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for(let i = 0; i < bin.length; i++)bytes[i] = bin.charCodeAt(i);
    return URL.createObjectURL(new Blob([
        bytes
    ], {
        type: "image/jpeg"
    }));
}
export async function shoot(id, tab) {
    const body = await call("shoot", tab ? {
        id,
        tab
    } : {
        id
    });
    const data = isObj(body) ? str(body.data) : undefined;
    if (!isObj(body) || !data) throw bad();
    return {
        url: jpegUrl(data),
        at: num(body.at) ?? Date.now(),
        tabId: str(body.tabId) ?? ""
    };
}
export async function closeBrowser(id) {
    await call("close", {
        id
    });
}
export async function followWindow(id) {
    await call("follow", {
        id
    });
}
export async function bringToFront(id) {
    await call("front", {
        id
    });
}
export async function checkExitIp(id) {
    const body = await call("exitIp", {
        id
    });
    const ip = isObj(body) ? str(body.ip) : undefined;
    if (!ip) throw new BrowsersError("出口 IP 查不到");
    return ip;
}
export async function revealCapture(id) {
    await call("reveal", {
        id
    });
}
