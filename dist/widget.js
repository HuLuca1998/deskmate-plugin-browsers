export function readSummary(raw) {
    if (typeof raw !== "object" || raw === null) return undefined;
    const r = raw;
    const n = (v)=>typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 10_000 ? v : undefined;
    const total = n(r.total);
    const headed = n(r.headed);
    const capture = n(r.capture);
    const orphan = n(r.orphan);
    if (total === undefined || headed === undefined || capture === undefined || orphan === undefined) return undefined;
    return {
        total,
        headed,
        capture,
        orphan
    };
}
export function widgetView(s) {
    if (!s) return {
        shape: "metrics",
        title: "浏览器",
        subtitle: "后台服务没连上",
        items: [
            {
                label: "浏览器",
                value: "—",
                tone: "muted"
            }
        ]
    };
    const items = [
        {
            label: "开着",
            value: String(s.total),
            tone: "accent"
        },
        {
            label: "有头",
            value: String(s.headed)
        },
        {
            label: "抓包",
            value: String(s.capture)
        }
    ];
    if (s.orphan > 0) items.push({
        label: "孤儿",
        value: String(s.orphan),
        tone: "danger"
    });
    return {
        shape: "metrics",
        title: "浏览器",
        subtitle: `开着 ${s.total} 个`,
        items
    };
}
