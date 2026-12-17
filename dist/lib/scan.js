import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { debugPortOf, listTabs } from "./cdp.js";
import { findBrowsers, parsePs, readCap } from "./procs.js";
const run = promisify(execFile);
export const SESSIONS_DIR = process.env.AGENT_BROWSER_HOME ?? path.join(os.homedir(), ".agent-browser");
function readSessions(dir = SESSIONS_DIR) {
    let names;
    try {
        names = fs.readdirSync(dir);
    } catch  {
        return [];
    }
    const out = [];
    for (const n of names){
        if (!n.endsWith(".pid")) continue;
        try {
            const pid = Number(fs.readFileSync(path.join(dir, n), "utf8").trim());
            if (Number.isInteger(pid) && pid > 1) out.push({
                name: n.slice(0, -4),
                daemonPid: pid
            });
        } catch  {}
    }
    return out;
}
function readCapFile(batchDir) {
    try {
        return readCap(JSON.parse(fs.readFileSync(path.join(batchDir, "cap.json"), "utf8")), batchDir);
    } catch  {
        return undefined;
    }
}
export function maskProxy(s) {
    const m = /^([a-z0-9+.-]+:\/\/)([^/]*)@([^/@]*)(.*)$/i.exec(s);
    if (!m) return s;
    const user = (m[2] ?? "").split(":")[0];
    return `${m[1]}${user}:••••••@${m[3]}${m[4]}`;
}
function shownArgs(command) {
    return command.replace(/(--proxy-server=)(\S+)/, (_, a, b)=>a + maskProxy(b)).slice(0, 4000);
}
export const GROWING_MS = 10_000;
export function grow(prev, bytes, now) {
    const next = prev && prev.bytes === bytes ? prev : {
        bytes,
        changedAt: now
    };
    return {
        next,
        growing: now - next.changedAt < GROWING_MS
    };
}
export async function psSnapshot() {
    const { stdout } = await run("ps", [
        "-axww",
        "-o",
        "pid=,ppid=,rss=,etime=,command="
    ], {
        maxBuffer: 32 * 1024 * 1024
    });
    return stdout;
}
export async function discover() {
    return findBrowsers(parsePs(await psSnapshot()), readSessions(), readCapFile);
}
export async function scan(extra, withTabs, found) {
    found ??= await discover();
    const now = Date.now();
    const rows = await Promise.all(found.map(async (f)=>{
        const row = toRow(f, extra, now);
        if (withTabs) {
            const mb = await extra.memory.mb(f.id, f.pids);
            if (mb !== undefined) row.memoryMb = mb;
        }
        if (withTabs && row.debug) {
            const port = debugPortOf(f.debugPort, f.userDataDir);
            if (port === undefined) row.debug = false;
            else try {
                row.tabs = (await listTabs(port)).map((t, i)=>({
                        id: t.id,
                        title: t.title,
                        url: t.url,
                        active: i === 0
                    }));
            } catch  {
                row.tabsError = "unreachable";
            }
        }
        return row;
    }));
    return {
        rows,
        found
    };
}
function toRow(f, extra, now) {
    const o = f.origin;
    const row = {
        id: f.id,
        label: o.kind === "agent-browser" ? o.session : o.kind === "capture" ? o.batch : `chrome-${f.chrome?.pid ?? "?"}`,
        origin: o.kind === "agent-browser" ? {
            kind: "agent-browser",
            session: o.session
        } : o.kind === "capture" ? {
            kind: "capture",
            batch: o.batch
        } : {
            kind: "orphan"
        },
        mode: f.headless ? "headless" : "headed",
        memoryMb: Math.round(f.rssKb / 1024),
        debug: f.debugPort !== undefined
    };
    if (o.kind === "agent-browser") {
        const by = extra.launchedBy(o.session);
        if (by) row.origin = {
            kind: "agent-browser",
            session: o.session,
            launchedBy: by
        };
    }
    if (f.chrome) {
        row.pid = f.chrome.pid;
        row.startedAt = now - f.chrome.ageS * 1000;
        row.args = shownArgs(f.chrome.command);
    }
    if (f.userDataDir) row.userDataDir = f.userDataDir;
    if (o.kind === "capture") {
        const cap = o.cap;
        const proxy = {
            server: maskProxy(f.proxyServer ?? "")
        };
        if (cap.upstream) proxy.upstream = maskProxy(cap.upstream);
        if (cap.exitIp) proxy.exitIp = cap.exitIp;
        row.proxy = proxy;
        let bytes = 0;
        try {
            bytes = fs.statSync(path.join(cap.dir, "traffic.mitm")).size;
        } catch  {}
        const g = grow(extra.bytes[f.id], bytes, now);
        extra.bytes[f.id] = g.next;
        row.capture = {
            dir: cap.dir,
            bytes,
            growing: g.growing
        };
    } else if (f.proxyServer) {
        row.proxy = {
            server: maskProxy(f.proxyServer)
        };
    }
    const checked = extra.exitIp(f.id);
    if (row.proxy && checked) {
        row.proxy.exitIp = checked.ip;
        row.proxy.checkedAt = checked.at;
    }
    return row;
}
