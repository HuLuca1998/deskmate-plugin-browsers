export function widgetView(s) {
    if (!s) return {
        shape: "metrics",
        title: "浏览器",
        subtitle: "读不到浏览器列表",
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
