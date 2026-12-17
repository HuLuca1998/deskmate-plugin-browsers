/**
 * 页面内存状态、宿主 SDK 类型与截图 blob: URL 生命周期管理。
 */
import type { BrowserRow, Summary } from "./api.ts";

export interface HostTheme {
  scheme: "light" | "dark";
  locale: string;
  vars: Record<string, string>;
}

export interface PageContext {
  call<T = unknown>(method: string, params?: unknown): Promise<T>;
  /** 命令里 ctx.emit 推来的（别处开了、关了浏览器时推 changed） */
  onMessage(topic: string, fn: (data: unknown) => void): () => void;
  theme(): HostTheme | undefined;
  onTheme(fn: (theme: HostTheme) => void): () => void;
  ui: {
    visible(): boolean;
    onVisibility(fn: (visible: boolean) => void): () => void;
  };
}

export type FilterKind = "all" | "deskmate" | "cli" | "capture";

export interface ShotCacheEntry {
  url: string;
  at: number;
  tabId: string;
  tabTitle: string;
}

export type ModalState =
  | { kind: "close"; id: string }
  | { kind: "lightbox"; id: string };

export interface AppState {
  rows: BrowserRow[];
  summary: Summary;
  loadedOnce: boolean;
  connected: boolean;
  connectError: string;
  filter: FilterKind;
  selectedId: string;
  modal: ModalState | null;
  closingId: string | null;
  capturingId: string | null;
  capturingTabId: string | null;
  justShotId: string | null;
  checkingProxyId: string | null;
  followingId: string | null;
  frontingId: string | null;
  shots: Map<string, ShotCacheEntry>;
  shotErrors: Map<string, string>;
  proxyErrors: Map<string, string>;
}

export function createState(): AppState {
  return {
    rows: [],
    summary: { total: 0, headed: 0, capture: 0, orphan: 0 },
    loadedOnce: false,
    connected: true,
    connectError: "",
    filter: "all",
    selectedId: "",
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
    proxyErrors: new Map(),
  };
}

export function setShot(
  state: AppState,
  id: string,
  entry: ShotCacheEntry,
): void {
  const prev = state.shots.get(id);
  if (prev) URL.revokeObjectURL(prev.url);
  state.shots.set(id, entry);
  state.shotErrors.delete(id);
}

export function pruneRemovedBrowsers(
  state: AppState,
  rows: BrowserRow[],
): void {
  const live = new Set(rows.map((r) => r.id));
  for (const [id, entry] of state.shots.entries()) {
    if (!live.has(id)) {
      URL.revokeObjectURL(entry.url);
      state.shots.delete(id);
    }
  }
  for (const id of state.shotErrors.keys()) {
    if (!live.has(id)) state.shotErrors.delete(id);
  }
  for (const id of state.proxyErrors.keys()) {
    if (!live.has(id)) state.proxyErrors.delete(id);
  }
}

export function revokeAllShots(state: AppState): void {
  for (const entry of state.shots.values()) {
    URL.revokeObjectURL(entry.url);
  }
  state.shots.clear();
}
