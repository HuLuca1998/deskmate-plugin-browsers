/**
 * 菜单页异步操作：截图、查出口 IP、跟随窗口、置前、访达打开、关闭确认执行与剪贴板复制。
 */
import type { BrowserRow } from "./api.ts";
import {
  bringToFront,
  checkExitIp,
  closeBrowser,
  followWindow,
  HubError,
  revealCapture,
  shoot,
} from "./api.ts";
import type { AppState } from "./state.ts";
import { pruneRemovedBrowsers, setShot } from "./state.ts";

export type ToastLevel = "info" | "ok" | "warn" | "danger";

export interface ActionDeps {
  state: AppState;
  renderAll: () => void;
  renderDetailOnly: () => void;
  renderModalBox: () => void;
  scheduleRefresh: (delayMs?: number) => void;
  toast: (msg: string, level?: ToastLevel) => void;
}

export function errMsg(e: unknown): string {
  if (e instanceof HubError || e instanceof Error) return e.message;
  return String(e);
}

export function createActions(deps: ActionDeps) {
  const {
    state,
    renderAll,
    renderDetailOnly,
    renderModalBox,
    scheduleRefresh,
    toast,
  } = deps;

  async function copyText(text: string): Promise<void> {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      toast("已复制到剪贴板", "ok");
    } catch {
      toast("复制失败，请手动选中复制", "warn");
    }
  }

  async function handleShoot(row: BrowserRow, tabId?: string): Promise<void> {
    if (!row.debug || state.capturingId === row.id) return;
    state.capturingId = row.id;
    state.capturingTabId = tabId ?? null;
    state.justShotId = null;
    renderDetailOnly();
    try {
      const res = await shoot(row.id, tabId);
      const tab =
        row.tabs?.find((t) => t.id === (res.tabId || tabId)) ??
        row.tabs?.find((t) => t.active);
      setShot(state, row.id, {
        url: res.url,
        at: res.at,
        tabId: res.tabId,
        tabTitle: tab?.title.trim() || tab?.url || "",
      });
      state.justShotId = row.id;
    } catch (e) {
      state.shotErrors.set(row.id, errMsg(e));
    } finally {
      state.capturingId = null;
      state.capturingTabId = null;
      renderDetailOnly();
    }
  }

  async function handleCheckExitIp(row: BrowserRow): Promise<void> {
    if (!row.proxy || state.checkingProxyId === row.id) return;
    state.checkingProxyId = row.id;
    state.proxyErrors.delete(row.id);
    renderDetailOnly();
    try {
      const ip = await checkExitIp(row.id);
      row.proxy.exitIp = ip;
      row.proxy.checkedAt = Date.now();
      state.proxyErrors.delete(row.id);
      toast(`出口 IP：${ip}`, "ok");
    } catch (e) {
      const msg = errMsg(e);
      // 代理卡里已经有一条警告色的说明，不再弹提示
      state.proxyErrors.set(row.id, msg);
    } finally {
      state.checkingProxyId = null;
      renderAll();
    }
  }

  async function handleFollowWindow(row: BrowserRow): Promise<void> {
    if (state.followingId === row.id) return;
    state.followingId = row.id;
    renderDetailOnly();
    try {
      await followWindow(row.id);
      toast("已改为跟随窗口大小", "ok");
    } catch (e) {
      toast(errMsg(e), "warn");
    } finally {
      state.followingId = null;
      renderDetailOnly();
    }
  }

  async function handleBringToFront(row: BrowserRow): Promise<void> {
    if (state.frontingId === row.id) return;
    state.frontingId = row.id;
    renderDetailOnly();
    try {
      await bringToFront(row.id);
      toast("已把窗口提到前面", "ok");
    } catch (e) {
      toast(errMsg(e), "warn");
    } finally {
      state.frontingId = null;
      renderDetailOnly();
    }
  }

  async function handleRevealCapture(row: BrowserRow): Promise<void> {
    try {
      await revealCapture(row.id);
      toast("已在访达里打开抓包目录", "ok");
    } catch (e) {
      toast(errMsg(e), "warn");
    }
  }

  async function handleConfirmClose(row: BrowserRow): Promise<void> {
    if (state.closingId) return;
    state.closingId = row.id;
    renderModalBox();
    try {
      await closeBrowser(row.id);
      state.modal = null;
      state.closingId = null;
      state.rows = state.rows.filter((r) => r.id !== row.id);
      pruneRemovedBrowsers(state, state.rows);
      if (state.selectedId === row.id) {
        state.selectedId = state.rows[0]?.id ?? "";
        state.mobileDetail = false;
      }
      renderAll();
      toast(`已关掉「${row.label}」`, "ok");
      scheduleRefresh(120);
    } catch (e) {
      state.closingId = null;
      renderModalBox();
      toast(errMsg(e), "danger");
    }
  }

  return {
    copyText,
    handleShoot,
    handleCheckExitIp,
    handleFollowWindow,
    handleBringToFront,
    handleRevealCapture,
    handleConfirmClose,
  };
}
