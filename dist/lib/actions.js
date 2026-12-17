import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { bringToFront, debugPortOf, listTabs, screenshot } from "./cdp.js";
import { flag, hasFlag, isChromeMain, looksAgentBrowser, parsePs } from "./procs.js";
import { psSnapshot } from "./scan.js";
const run = promisify(execFile);
const AGENT_BROWSER = process.env.AGENT_BROWSER_BIN ?? "agent-browser";
export async function cli(args, timeoutMs = 60_000, signal) {
    try {
        const { stdout } = await run(AGENT_BROWSER, args, {
            timeout: timeoutMs,
            maxBuffer: 16 * 1024 * 1024,
            ...signal ? {
                signal
            } : {}
        });
        return stdout;
    } catch (err) {
        const e = err;
        const tail = (e.stderr || e.stdout || e.message || "failed").trim().split("\n").slice(-4).join("\n");
        throw new Error(tail);
    }
}
function alive(procs, pid, test) {
    if (!pid) return undefined;
    const p = procs.find((x)=>x.pid === pid);
    return p && test(p) ? p : undefined;
}
function kill(pid) {
    try {
        process.kill(pid, "SIGTERM");
    } catch  {}
}
export function launchFlags(f) {
    const c = f.chrome?.command;
    if (!c) return [];
    const out = [];
    if (!hasFlag(c, "headless")) out.push("--headed");
    const proxy = flag(c, "proxy-server");
    if (proxy) out.push("--proxy", proxy);
    const bypass = flag(c, "proxy-bypass-list");
    if (bypass) out.push("--proxy-bypass", bypass);
    const ua = flag(c, "user-agent");
    if (ua) out.push("--user-agent", ua);
    return out;
}
const LAUNCH_OPTS = new Set([
    "--headed",
    "--proxy",
    "--proxy-bypass",
    "--user-agent",
    "--args",
    "--profile",
    "--executable-path",
    "--state",
    "--extension"
]);
export function sessionArgs(f, args) {
    const own = args.some((a)=>LAUNCH_OPTS.has(a.split("=")[0] ?? ""));
    return own ? args : [
        ...launchFlags(f),
        ...args
    ];
}
export async function restarted(f) {
    if (f.origin.kind !== "agent-browser" || !f.chrome) return false;
    const procs = parsePs(await psSnapshot());
    const daemonPid = f.origin.daemonPid;
    const now = procs.find((p)=>p.ppid === daemonPid && isChromeMain(p));
    return now !== undefined && now.pid !== f.chrome.pid;
}
const wait = (ms)=>new Promise((r)=>setTimeout(r, ms));
export async function closeBrowser(f) {
    const o = f.origin;
    let procs = parsePs(await psSnapshot());
    if (o.kind === "agent-browser") {
        const daemon = alive(procs, o.daemonPid, (p)=>p.command.includes("agent-browser"));
        if (daemon) kill(daemon.pid);
        for(let i = 0; i < 6 && f.chrome; i++){
            await wait(500);
            procs = parsePs(await psSnapshot());
            if (!alive(procs, f.chrome.pid, isChromeMain)) return;
        }
        const chrome = alive(procs, f.chrome?.pid, isChromeMain);
        if (chrome) kill(chrome.pid);
        return;
    }
    if (o.kind === "capture") {
        const udd = f.userDataDir ?? "\0";
        const chrome = alive(procs, f.chrome?.pid, (p)=>isChromeMain(p) && p.command.includes(udd));
        const proxy = alive(procs, o.cap.proxyPid, (p)=>/mitm(dump|proxy)/.test(p.command));
        const bridge = alive(procs, o.cap.bridgePid, (p)=>p.command.includes("bridge"));
        for (const p of [
            chrome,
            proxy,
            bridge
        ])if (p) kill(p.pid);
        return;
    }
    const chrome = alive(procs, f.chrome?.pid, (p)=>isChromeMain(p) && looksAgentBrowser(p.command));
    if (chrome) kill(chrome.pid);
}
export async function followWindow(f) {
    if (f.origin.kind !== "agent-browser") throw new Error("only agent-browser sessions");
    if (f.headless) throw new Error("headless browsers have no window");
    await cli([
        "--session",
        f.origin.session,
        ...launchFlags(f),
        "set",
        "viewport",
        "0",
        "0"
    ], 20_000);
    if (await restarted(f)) throw new Error("agent-browser restarted the browser (unknown launch args)");
}
export async function shoot(f, tabId) {
    const port = debugPortOf(f.debugPort, f.userDataDir);
    if (port === undefined) throw new Error("no debug port");
    const tabs = await listTabs(port);
    const tab = tabId ? tabs.find((t)=>t.id === tabId) : tabs[0];
    if (!tab?.ws) throw new Error("no tab");
    return {
        at: Date.now(),
        tabId: tab.id,
        jpeg: await screenshot(tab.ws)
    };
}
export async function front(f) {
    const port = debugPortOf(f.debugPort, f.userDataDir);
    if (port === undefined) throw new Error("no debug port");
    const [tab] = await listTabs(port);
    if (!tab?.ws) throw new Error("no tab");
    await bringToFront(tab.ws);
}
const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/;
const IPV6 = /^[0-9a-f:]{2,39}$/i;
export async function checkExitIp(proxyServer) {
    const proxy = /^[a-z0-9]+:\/\//i.test(proxyServer) ? proxyServer : `http://${proxyServer}`;
    const url = proxy.startsWith("socks5://") ? proxy.replace("socks5://", "socks5h://") : proxy;
    const { stdout } = await run("curl", [
        "-s",
        "-m",
        "10",
        "-x",
        url,
        "https://api.ipify.org"
    ], {
        timeout: 15_000
    });
    const ip = stdout.trim();
    if (!IPV4.test(ip) && !IPV6.test(ip)) throw new Error("exit ip unknown");
    return ip;
}
export async function reveal(dir) {
    await run("open", [
        dir
    ], {
        timeout: 10_000
    });
}
