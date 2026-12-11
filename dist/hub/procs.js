export function parsePs(text) {
    const out = [];
    for (const line of text.split("\n")){
        const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/.exec(line);
        if (!m) continue;
        const ageS = parseEtime(m[4] ?? "");
        if (ageS === undefined) continue;
        out.push({
            pid: Number(m[1]),
            ppid: Number(m[2]),
            rssKb: Number(m[3]),
            ageS,
            command: m[5] ?? ""
        });
    }
    return out;
}
export function parseEtime(s) {
    const m = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(s);
    if (!m) return undefined;
    const [d, h, min, sec] = [
        m[1],
        m[2],
        m[3],
        m[4]
    ].map((v)=>Number(v ?? 0));
    return (((d ?? 0) * 24 + (h ?? 0)) * 60 + (min ?? 0)) * 60 + (sec ?? 0);
}
export function flag(command, name) {
    const i = command.indexOf(` --${name}=`);
    if (i < 0) return undefined;
    const rest = command.slice(i + name.length + 4);
    const end = rest.indexOf(" --");
    return (end < 0 ? rest : rest.slice(0, end)).trim();
}
export const hasFlag = (command, name)=>command.includes(` --${name}`);
export function isChromeMain(p) {
    return hasFlag(p.command, "user-data-dir=") && !hasFlag(p.command, "type=") && /chrom/i.test(p.command.split(" --")[0] ?? "");
}
export function readCap(raw, dir) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
    const r = raw;
    const int = (v)=>typeof v === "number" && Number.isInteger(v) && v > 0 ? v : undefined;
    const str = (v)=>typeof v === "string" && v.length > 0 && v.length < 300 ? v : undefined;
    const out = {
        dir
    };
    const set = (k, v)=>{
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
export function batchDirOf(userDataDir) {
    const m = /^(.*)\/chrome-profile\/?$/.exec(userDataDir);
    return m?.[1];
}
export function looksAgentBrowser(command) {
    return command.includes("agent-browser-chrome-") || command.includes("/.agent-browser/browsers/");
}
export function findBrowsers(procs, sessions, caps) {
    const byPid = new Map(procs.map((p)=>[
            p.pid,
            p
        ]));
    const children = new Map();
    for (const p of procs){
        const list = children.get(p.ppid) ?? [];
        list.push(p);
        children.set(p.ppid, list);
    }
    const tree = (root)=>{
        const out = [];
        const stack = [
            root
        ];
        const seen = new Set();
        while(stack.length){
            const p = stack.pop();
            if (seen.has(p.pid)) continue;
            seen.add(p.pid);
            out.push(p);
            stack.push(...children.get(p.pid) ?? []);
        }
        return out;
    };
    const describe = (id, origin, chrome)=>{
        const c = chrome?.command ?? "";
        const port = Number(flag(c, "remote-debugging-port"));
        const all = chrome ? tree(chrome) : [];
        const found = {
            id,
            origin,
            headless: chrome ? hasFlag(c, "headless") : true,
            rssKb: all.reduce((n, p)=>n + p.rssKb, 0),
            pids: all.map((p)=>p.pid)
        };
        if (chrome) found.chrome = chrome;
        const proxy = flag(c, "proxy-server");
        if (proxy) found.proxyServer = proxy;
        const udd = flag(c, "user-data-dir");
        if (udd) found.userDataDir = udd;
        if (Number.isInteger(port) && port >= 0 && c.includes("remote-debugging-port")) found.debugPort = port;
        const size = flag(c, "window-size");
        if (size) found.windowSize = size;
        return found;
    };
    const out = [];
    const claimed = new Set();
    const daemons = new Set();
    for (const s of sessions){
        const daemon = byPid.get(s.daemonPid);
        if (!daemon) continue;
        daemons.add(daemon.pid);
        const chrome = (children.get(daemon.pid) ?? []).find(isChromeMain);
        if (chrome) claimed.add(chrome.pid);
        out.push(describe(s.name, {
            kind: "agent-browser",
            session: s.name,
            daemonPid: daemon.pid
        }, chrome));
    }
    for (const p of procs){
        if (claimed.has(p.pid) || !isChromeMain(p)) continue;
        const udd = flag(p.command, "user-data-dir") ?? "";
        const batch = batchDirOf(udd);
        const cap = batch ? caps(batch) : undefined;
        if (batch && cap) {
            const name = batch.split("/").pop() ?? batch;
            out.push(describe(`cap:${name}`, {
                kind: "capture",
                batch: name,
                cap
            }, p));
            continue;
        }
        if (looksAgentBrowser(p.command) && !daemons.has(p.ppid)) out.push(describe(`orphan:${p.pid}`, {
            kind: "orphan"
        }, p));
    }
    return out;
}
