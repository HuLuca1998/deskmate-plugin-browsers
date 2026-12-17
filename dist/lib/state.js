import fs from "node:fs";
import path from "node:path";
const isObj = (v)=>typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v)=>typeof v === "number" && Number.isFinite(v) && v >= 0;
function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch  {
        return undefined;
    }
}
function writeJson(file, value) {
    fs.mkdirSync(path.dirname(file), {
        recursive: true
    });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value), {
        mode: 0o600
    });
    fs.renameSync(tmp, file);
}
function readLaunchedFile(file) {
    const raw = readJson(file);
    if (!isObj(raw)) return undefined;
    const out = {};
    for (const [k, v] of Object.entries(raw))if (typeof v === "string" && v.length < 200) out[k] = v;
    return out;
}
export function readLaunched(dataDir) {
    const file = path.join(dataDir, "launched.json");
    const own = readLaunchedFile(file);
    if (own) return own;
    const legacyDir = path.join(dataDir, "hub");
    if (!fs.existsSync(legacyDir)) return {};
    const legacy = readLaunchedFile(path.join(legacyDir, "launched.json")) ?? {};
    try {
        writeJson(file, legacy);
        fs.rmSync(legacyDir, {
            recursive: true,
            force: true
        });
    } catch  {}
    return legacy;
}
export function writeLaunched(dataDir, launched) {
    writeJson(path.join(dataDir, "launched.json"), launched);
}
export function readCacheState(cacheDir) {
    const raw = readJson(path.join(cacheDir, "state.json"));
    const out = {
        exitIps: {},
        bytes: {}
    };
    if (!isObj(raw)) return out;
    if (isObj(raw.exitIps)) {
        for (const [id, v] of Object.entries(raw.exitIps))if (isObj(v) && typeof v.ip === "string" && num(v.at)) out.exitIps[id] = {
            ip: v.ip,
            at: v.at
        };
    }
    if (isObj(raw.bytes)) {
        for (const [id, v] of Object.entries(raw.bytes))if (isObj(v) && num(v.bytes) && num(v.changedAt)) out.bytes[id] = {
            bytes: v.bytes,
            changedAt: v.changedAt
        };
    }
    if (typeof raw.widget === "string") out.widget = raw.widget;
    return out;
}
export function updateCacheState(cacheDir, fn) {
    const s = readCacheState(cacheDir);
    fn(s);
    try {
        writeJson(path.join(cacheDir, "state.json"), s);
    } catch  {}
    return s;
}
