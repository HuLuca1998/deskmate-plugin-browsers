/**
 * 首页 / 灵动岛组件的数据（Deskmate adr-029 §6.5）：hub 推来的汇总 → 宿主的 metrics 样子。
 * 只交数字，画法由宿主定；孤儿用危险色，和菜单页一致。
 */
export interface Summary {
  total: number;
  headed: number;
  capture: number;
  orphan: number;
}

export function readSummary(raw: unknown): Summary | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const n = (v: unknown) =>
    typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 10_000
      ? v
      : undefined;
  const total = n(r.total);
  const headed = n(r.headed);
  const capture = n(r.capture);
  const orphan = n(r.orphan);
  if (
    total === undefined ||
    headed === undefined ||
    capture === undefined ||
    orphan === undefined
  )
    return undefined;
  return { total, headed, capture, orphan };
}

type Tone = "accent" | "ok" | "warn" | "danger" | "muted";

export function widgetView(s: Summary | undefined): Record<string, unknown> {
  if (!s)
    return {
      shape: "metrics",
      title: "浏览器",
      subtitle: "后台服务没连上",
      items: [{ label: "浏览器", value: "—", tone: "muted" as Tone }],
    };
  const items: { label: string; value: string; tone?: Tone }[] = [
    { label: "开着", value: String(s.total), tone: "accent" },
    { label: "有头", value: String(s.headed) },
    { label: "抓包", value: String(s.capture) },
  ];
  if (s.orphan > 0)
    items.push({ label: "孤儿", value: String(s.orphan), tone: "danger" });
  return {
    shape: "metrics",
    title: "浏览器",
    subtitle: `开着 ${s.total} 个`,
    items,
  };
}
