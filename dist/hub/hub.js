import fs from "node:fs";
import path from "node:path";
import { debugPortOf, listTabs, screenshot } from "./cdp.js";
import { hubDir } from "./connection.js";
import { MemoryMeter } from "./memory.js";
import { SESSIONS_DIR, scan } from "./scan.js";
const TAB_POLL_MS = 4000;
const DEBOUNCE_MS = 300;
export class Hub {
    rows = [];
    found = [];
    shots = new Map();
    exitIps = new Map();
    lastBytes = new Map();
    memory = new MemoryMeter();
    launched = {};
    listeners = new Set();
    pageWatchers = 0;
    pending;
    again = false;
    debounce;
    poll;
    watcher;
    stateFile;
    constructor(stateDir = hubDir()){
        this.stateFile = path.join(stateDir, "launched.json");
        try {
            const raw = JSON.parse(fs.readFileSync(this.stateFile, "utf8"));
            if (raw && typeof raw === "object" && !Array.isArray(raw)) {
                for (const [k, v] of Object.entries(raw))if (typeof v === "string") this.launched[k] = v;
            }
        } catch  {}
    }
    watch() {
        try {
            fs.mkdirSync(SESSIONS_DIR, {
                recursive: true
            });
            this.watcher = fs.watch(SESSIONS_DIR, ()=>this.schedule());
        } catch  {}
    }
    stop() {
        this.watcher?.close();
        clearTimeout(this.debounce);
        clearInterval(this.poll);
    }
    onChange(fn) {
        this.listeners.add(fn);
        return ()=>this.listeners.delete(fn);
    }
    pageOpened() {
        this.pageWatchers++;
        if (this.pageWatchers === 1) this.poll = setInterval(()=>void this.refresh(), TAB_POLL_MS);
        void this.refresh();
        let closed = false;
        return ()=>{
            if (closed) return;
            closed = true;
            this.pageWatchers--;
            if (this.pageWatchers === 0) clearInterval(this.poll);
        };
    }
    schedule() {
        clearTimeout(this.debounce);
        this.debounce = setTimeout(()=>void this.refresh(), DEBOUNCE_MS);
    }
    async refreshWithTabs() {
        while(this.pending)await this.pending;
        this.pending = this.doRefresh(true).finally(()=>{
            this.pending = undefined;
        });
        return this.pending;
    }
    refresh() {
        if (this.pending) {
            this.again = true;
            return this.pending;
        }
        this.pending = this.doRefresh(false).finally(()=>{
            this.pending = undefined;
            if (this.again) {
                this.again = false;
                void this.refresh();
            }
        });
        return this.pending;
    }
    async doRefresh(forceTabs) {
        const before = JSON.stringify(this.rows);
        const withTabs = forceTabs || this.pageWatchers > 0;
        const { rows, found } = await scan({
            launchedBy: (s)=>this.launched[s],
            exitIp: (id)=>this.exitIps.get(id),
            lastBytes: this.lastBytes,
            memory: this.memory
        }, withTabs);
        if (!withTabs) for (const r of rows){
            const old = this.rows.find((o)=>o.id === r.id);
            if (old?.tabs) r.tabs = old.tabs;
            if (old) r.memoryMb = old.memoryMb;
        }
        this.rows = rows;
        this.found = found;
        const live = new Set(rows.map((r)=>r.id));
        for (const map of [
            this.shots,
            this.exitIps,
            this.lastBytes
        ])for (const id of map.keys())if (!live.has(id)) map.delete(id);
        this.memory.forget(live);
        this.pruneLaunched(rows);
        if (JSON.stringify(rows) !== before) for (const fn of this.listeners)fn();
    }
    find(id) {
        return this.found.find((f)=>f.id === id);
    }
    row(id) {
        return this.rows.find((r)=>r.id === id);
    }
    async shoot(id, tabId) {
        const f = this.find(id);
        if (!f) throw new Error("not found");
        const port = debugPortOf(f.debugPort, f.userDataDir);
        if (port === undefined) throw new Error("no debug port");
        const tabs = await listTabs(port);
        const tab = tabId ? tabs.find((t)=>t.id === tabId) : tabs[0];
        if (!tab?.ws) throw new Error("no tab");
        const shot = {
            at: Date.now(),
            tabId: tab.id,
            jpeg: await screenshot(tab.ws)
        };
        this.shots.set(id, shot);
        for (const fn of this.listeners)fn();
        return shot;
    }
    shot(id) {
        return this.shots.get(id);
    }
    setExitIp(id, ip) {
        this.exitIps.set(id, {
            ip,
            at: Date.now()
        });
    }
    markLaunched(session, by) {
        this.launched[session] = by;
        this.saveLaunched();
    }
    pruneLaunched(rows) {
        const live = new Set(rows.flatMap((r)=>r.origin.kind === "agent-browser" ? [
                r.origin.session
            ] : []));
        const gone = Object.keys(this.launched).filter((s)=>!live.has(s));
        if (!gone.length) return;
        for (const s of gone)delete this.launched[s];
        this.saveLaunched();
    }
    saveLaunched() {
        try {
            fs.mkdirSync(path.dirname(this.stateFile), {
                recursive: true
            });
            fs.writeFileSync(this.stateFile, JSON.stringify(this.launched));
        } catch  {}
    }
    summary() {
        return {
            total: this.rows.length,
            headed: this.rows.filter((r)=>r.mode === "headed").length,
            capture: this.rows.filter((r)=>r.origin.kind === "capture").length,
            orphan: this.rows.filter((r)=>r.origin.kind === "orphan").length
        };
    }
}
