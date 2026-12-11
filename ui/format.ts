/**
 * 文案格式化、来源判定与筛选逻辑（全部对齐 ui/api.ts 的真实数据结构）。
 */
import type { BrowserRow, Origin } from "./api.ts";
import type { IconName } from "./icons.ts";
import type { FilterKind } from "./state.ts";

export function esc(s: string | number | undefined | null): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function formatAgo(ts: number | undefined, now = Date.now()): string {
  if (ts === undefined) return "";
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  return `${days} 天前`;
}

export function formatClock(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const kb = 1024;
  const mb = kb * 1024;
  const gb = mb * 1024;
  if (bytes >= gb) return `${(bytes / gb).toFixed(2)} GB`;
  if (bytes >= mb) return `${(bytes / mb).toFixed(1)} MB`;
  if (bytes >= kb) return `${Math.round(bytes / kb)} KB`;
  return `${Math.round(bytes)} B`;
}

export function formatMemory(mb: number): string {
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${mb} MB`;
}

export function originLabel(origin: Origin): string {
  if (origin.kind === "agent-browser") {
    return origin.launchedBy ? `${origin.launchedBy} 起的` : "命令行";
  }
  if (origin.kind === "capture") return `抓包脚本 · ${origin.batch}`;
  return "孤儿（守护进程没了）";
}

export function originIcon(origin: Origin): IconName {
  if (origin.kind === "agent-browser") {
    return origin.launchedBy ? "chat" : "terminal";
  }
  if (origin.kind === "capture") return "radar";
  return "alert";
}

export function filterMatches(row: BrowserRow, filter: FilterKind): boolean {
  if (filter === "all") return true;
  if (filter === "deskmate") {
    return (
      row.origin.kind === "agent-browser" && Boolean(row.origin.launchedBy)
    );
  }
  if (filter === "cli") {
    return row.origin.kind === "agent-browser" && !row.origin.launchedBy;
  }
  if (filter === "capture") {
    return row.origin.kind === "capture" || Boolean(row.capture);
  }
  return true;
}

export function canFollowWindow(row: BrowserRow): boolean {
  return row.origin.kind === "agent-browser" && row.mode === "headed";
}

export function canBringToFront(row: BrowserRow): boolean {
  // 置前经调试口发 Page.bringToFront，没开调试口的（抓包脚本起的）做不了
  return row.mode === "headed" && row.origin.kind !== "orphan" && row.debug;
}

export function closeConfirmCopy(row: BrowserRow): string {
  if (row.origin.kind === "orphan") {
    return "它的守护进程已经没了，没人在用。";
  }
  if (row.origin.kind === "capture") {
    return "会一起停掉抓包代理，已经抓到的留在目录里。";
  }
  if (row.origin.launchedBy) {
    return "Deskmate 里的 AI 起的，它之后再用会报错。";
  }
  return "命令行里的 AI 可能正在用它，它不会收到通知。";
}
