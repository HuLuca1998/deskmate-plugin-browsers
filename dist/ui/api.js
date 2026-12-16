function previewHubBase() {
    const loc = globalThis.location;
    if (loc) {
        const q = new URLSearchParams(loc.search).get("hub");
        if (q === "self") return loc.origin;
        if (q && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(q)) return q;
    }
}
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
export class HubError extends Error {
}
const MESSAGES = {
    gone: "这个浏览器已经关了",
    "no shot": "还没截过图",
    "no proxy": "这个浏览器没走代理",
    "exit-ip-unknown": "出口 IP 查不到：代理可能不通",
    "no capture dir": "这个浏览器没有抓包目录",
    "headless browsers have no window": "无头浏览器没有窗口",
    "only agent-browser sessions": "只有 agent-browser 会话能这样做"
};
function errorText(raw) {
    if (MESSAGES[raw]) return MESSAGES[raw];
    if (raw.includes("restarted the browser")) return "agent-browser 把它重启了，页面状态没了";
    if (/ECONNREFUSED|timeout|timed out/i.test(raw)) return "连不上这个浏览器的调试口";
    return raw;
}
let getHubAccess;
export function setHubAccess(provider) {
    getHubAccess = provider;
}
async function hubAccess() {
    if (!getHubAccess) {
        const base = previewHubBase();
        if (base) return {
            base
        };
        throw new Error("Hub unavailable");
    }
    const access = await getHubAccess();
    if (!access) throw new Error("Hub unavailable");
    const { token, port } = access;
    return {
        base: `http://127.0.0.1:${port}`,
        token
    };
}
async function call(path, init) {
    let res;
    try {
        const { base, token } = await hubAccess();
        const headers = new Headers(init?.headers);
        if (token) headers.set("Authorization", `Bearer ${token}`);
        res = await fetch(`${base}${path}`, {
            ...init,
            headers,
            redirect: "error"
        });
    } catch  {
        throw new HubError("后台服务没连上：插件刚装好或刚重启时等几秒");
    }
    if (res.ok) return res;
    let raw = `HTTP ${res.status}`;
    try {
        const body = await res.json();
        const err = isObj(body) ? str(body.error) : undefined;
        if (err) raw = err;
    } catch  {}
    throw new HubError(errorText(raw));
}
const enc = encodeURIComponent;
export async function listBrowsers() {
    const body = await (await call("/api/browsers")).json();
    if (!isObj(body) || !Array.isArray(body.rows)) throw new HubError("后台服务回的数据不对");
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
export function subscribe(onChange, connected) {
    let stopped = false;
    let es;
    let retry;
    async function connectEvents() {
        try {
            const { base, token } = await hubAccess();
            if (stopped) return;
            const query = new URLSearchParams({
                who: "page"
            });
            if (token) query.set("token", token);
            es = new EventSource(`${base}/api/events?${query}`);
            es.addEventListener("open", ()=>connected(true));
            es.addEventListener("error", ()=>{
                es?.close();
                connected(false);
                if (!stopped) retry = setTimeout(connectEvents, 3000);
            });
            es.addEventListener("changed", (e)=>{
                try {
                    const s = readSummary(JSON.parse(String(e.data)));
                    if (s) onChange(s);
                } catch  {}
            });
        } catch  {
            if (stopped) return;
            connected(false);
            retry = setTimeout(connectEvents, 3000);
        }
    }
    void connectEvents();
    return ()=>{
        stopped = true;
        clearTimeout(retry);
        es?.close();
    };
}
export async function shoot(id, tab) {
    const q = tab ? `?tab=${enc(tab)}` : "";
    const meta = await (await call(`/api/browsers/${enc(id)}/shot${q}`, {
        method: "POST"
    })).json();
    if (!isObj(meta)) throw new HubError("后台服务回的数据不对");
    const blob = await (await call(`/api/browsers/${enc(id)}/shot`)).blob();
    return {
        url: URL.createObjectURL(blob),
        at: num(meta.at) ?? Date.now(),
        tabId: str(meta.tabId) ?? ""
    };
}
export async function closeBrowser(id) {
    await call(`/api/browsers/${enc(id)}/close`, {
        method: "POST"
    });
}
export async function followWindow(id) {
    await call(`/api/browsers/${enc(id)}/follow`, {
        method: "POST"
    });
}
export async function bringToFront(id) {
    await call(`/api/browsers/${enc(id)}/front`, {
        method: "POST"
    });
}
export async function checkExitIp(id) {
    const body = await (await call(`/api/browsers/${enc(id)}/exit-ip`, {
        method: "POST"
    })).json();
    const ip = isObj(body) ? str(body.ip) : undefined;
    if (!ip) throw new HubError("出口 IP 查不到");
    return ip;
}
export async function revealCapture(id) {
    await call(`/api/browsers/${enc(id)}/reveal`, {
        method: "POST"
    });
}
