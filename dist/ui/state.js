export function createState() {
    return {
        rows: [],
        summary: {
            total: 0,
            headed: 0,
            capture: 0,
            orphan: 0
        },
        loadedOnce: false,
        connected: true,
        connectError: "",
        filter: "all",
        selectedId: "",
        mobileDetail: false,
        mobileMenuOpen: false,
        modal: null,
        closingId: null,
        capturingId: null,
        capturingTabId: null,
        justShotId: null,
        checkingProxyId: null,
        followingId: null,
        frontingId: null,
        shots: new Map(),
        shotErrors: new Map(),
        proxyErrors: new Map()
    };
}
export function setShot(state, id, entry) {
    const prev = state.shots.get(id);
    if (prev) URL.revokeObjectURL(prev.url);
    state.shots.set(id, entry);
    state.shotErrors.delete(id);
}
export function pruneRemovedBrowsers(state, rows) {
    const live = new Set(rows.map((r)=>r.id));
    for (const [id, entry] of state.shots.entries()){
        if (!live.has(id)) {
            URL.revokeObjectURL(entry.url);
            state.shots.delete(id);
        }
    }
    for (const id of state.shotErrors.keys()){
        if (!live.has(id)) state.shotErrors.delete(id);
    }
    for (const id of state.proxyErrors.keys()){
        if (!live.has(id)) state.proxyErrors.delete(id);
    }
}
export function revokeAllShots(state) {
    for (const entry of state.shots.values()){
        URL.revokeObjectURL(entry.url);
    }
    state.shots.clear();
}
