import { MemoryMeter } from "./memory.js";
import { discover, scan } from "./scan.js";
import { readCacheState, readLaunched, updateCacheState, writeLaunched } from "./state.js";
const memory = new MemoryMeter();
export function summarize(rows) {
    return {
        total: rows.length,
        headed: rows.filter((r)=>r.mode === "headed").length,
        capture: rows.filter((r)=>r.origin.kind === "capture").length,
        orphan: rows.filter((r)=>r.origin.kind === "orphan").length
    };
}
export async function snapshot(dirs, withTabs, found) {
    const launched = readLaunched(dirs.dataDir);
    const cache = readCacheState(dirs.cacheDir);
    const r = await scan({
        launchedBy: (s)=>launched[s],
        exitIp: (id)=>cache.exitIps[id],
        bytes: cache.bytes,
        memory
    }, withTabs, found ?? await discover());
    const live = new Set(r.rows.map((row)=>row.id));
    memory.forget(live);
    updateCacheState(dirs.cacheDir, (s)=>{
        s.bytes = Object.fromEntries(Object.entries(cache.bytes).filter(([id])=>live.has(id)));
        for (const id of Object.keys(s.exitIps))if (!live.has(id)) delete s.exitIps[id];
    });
    pruneLaunched(dirs.dataDir, launched, r.rows);
    return {
        ...r,
        summary: summarize(r.rows)
    };
}
function pruneLaunched(dataDir, launched, rows) {
    const live = new Set(rows.flatMap((r)=>r.origin.kind === "agent-browser" ? [
            r.origin.session
        ] : []));
    const gone = Object.keys(launched).filter((s)=>!live.has(s));
    if (!gone.length) return;
    for (const s of gone)delete launched[s];
    try {
        writeLaunched(dataDir, launched);
    } catch  {}
}
export async function findBrowser(id) {
    return (await discover()).find((f)=>f.id === id);
}
export function markLaunched(dataDir, session, by) {
    const launched = readLaunched(dataDir);
    launched[session] = by;
    writeLaunched(dataDir, launched);
}
export function rememberExitIp(cacheDir, id, ip) {
    updateCacheState(cacheDir, (s)=>{
        s.exitIps[id] = {
            ip,
            at: Date.now()
        };
    });
}
