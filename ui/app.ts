/**
 * 「浏览器管家」菜单页入口：接 Deskmate SDK（主题 + 可见性）、订 hub 事件流、协调渲染与交互。
 */
// @ts-expect-error 由 Deskmate 插件宿主或本地预览服务在运行时提供
import { connect } from "/__deskmate/sdk.js";
import type { ToastLevel } from "./actions.ts";
import { createActions, errMsg } from "./actions.ts";
import type { BrowserRow } from "./api.ts";
import { listBrowsers, setHubAccess, subscribe } from "./api.ts";
import { renderCloseModal, renderLightboxModal } from "./modals.ts";
import { renderDetailBody, renderDetailHeader } from "./render-detail.ts";
import {
  renderBrowserList,
  renderEmptyOrDown,
  renderFilterBar,
  renderMobileMenu,
  renderOfflineBanner,
  renderShellMarkup,
  renderTopbar,
} from "./render-shell.ts";
import type { FilterKind, HostTheme, PageContext } from "./state.ts";
import { createState, pruneRemovedBrowsers, revokeAllShots } from "./state.ts";

const appEl = document.getElementById("app") as HTMLElement;
const mobileMenuEl = document.getElementById("mobile-menu") as HTMLElement;
const modalRootEl = document.getElementById("modal-root") as HTMLElement;
const toastRootEl = document.getElementById("toast-root") as HTMLElement;

const state = createState();
const expandedInfoIds = new Set<string>();

let unsub: (() => void) | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let minuteTimer: ReturnType<typeof setInterval> | undefined;
let refreshInFlight = false;
let refreshQueued = false;

const el = (id: string): HTMLElement | null => document.getElementById(id);

function applyTheme(theme: HostTheme | undefined): void {
  if (!theme) return;
  const root = document.documentElement;
  root.dataset.scheme = theme.scheme;
  for (const [k, v] of Object.entries(theme.vars)) {
    if (k.startsWith("--")) root.style.setProperty(k, v);
  }
}

function toast(msg: string, level: ToastLevel = "info"): void {
  const item = document.createElement("div");
  item.className = `toast ${level}`;
  item.textContent = msg;
  toastRootEl.appendChild(item);
  setTimeout(() => {
    item.style.opacity = "0";
    item.style.transform = "translateY(6px)";
    item.style.transition = "opacity 140ms ease-in, transform 140ms ease-in";
    setTimeout(() => item.remove(), 160);
  }, 2600);
}

function getSelected(): BrowserRow | undefined {
  return state.rows.find((r) => r.id === state.selectedId) ?? state.rows[0];
}

function renderMobileMenuBox(): void {
  const row = getSelected();
  if (!state.mobileMenuOpen || !row) {
    mobileMenuEl.hidden = true;
    mobileMenuEl.innerHTML = "";
    return;
  }
  const trigger = el("mobile-more-trigger");
  if (trigger) {
    const r = trigger.getBoundingClientRect();
    mobileMenuEl.style.top = `${Math.round(r.bottom + 6)}px`;
    mobileMenuEl.style.right = "10px";
    mobileMenuEl.style.left = "auto";
  }
  mobileMenuEl.hidden = false;
  mobileMenuEl.innerHTML = renderMobileMenu(row);
}

function renderModalBox(): void {
  if (!state.modal) {
    modalRootEl.hidden = true;
    modalRootEl.innerHTML = "";
    return;
  }
  const row = state.rows.find((r) => r.id === state.modal?.id);
  if (!row) {
    state.modal = null;
    modalRootEl.hidden = true;
    modalRootEl.innerHTML = "";
    return;
  }
  if (state.modal.kind === "close") {
    modalRootEl.hidden = false;
    modalRootEl.innerHTML = renderCloseModal(row, state.closingId === row.id);
    return;
  }
  const shot = state.shots.get(row.id);
  if (!shot) {
    state.modal = null;
    modalRootEl.hidden = true;
    modalRootEl.innerHTML = "";
    return;
  }
  modalRootEl.hidden = false;
  modalRootEl.innerHTML = renderLightboxModal(row, shot);
}

function renderDetailOnly(): void {
  const row = getSelected();
  const head = el("detail-head");
  const body = el("detail-body");
  if (!row || !head || !body) return;
  const prevScroll = body.scrollTop;
  head.innerHTML = renderDetailHeader(row, state);
  body.innerHTML = renderDetailBody(row, state);
  const details = body.querySelector(
    "details.info-details",
  ) as HTMLDetailsElement | null;
  if (details && expandedInfoIds.has(row.id)) details.open = true;
  if (details) {
    details.addEventListener("toggle", () => {
      if (details.open) expandedInfoIds.add(row.id);
      else expandedInfoIds.delete(row.id);
    });
  }
  body.scrollTop = prevScroll;
  renderMobileMenuBox();
}

function renderAll(): void {
  const topbar = el("topbar");
  const banner = el("offline-banner");
  const ws = el("workspace");
  const stage = el("state-stage");
  if (!topbar || !banner || !ws || !stage) return;

  topbar.innerHTML = renderTopbar(state);

  const showOfflineBanner = !state.connected && state.rows.length > 0;
  banner.hidden = !showOfflineBanner;
  banner.innerHTML = showOfflineBanner ? renderOfflineBanner(state) : "";

  if (state.rows.length > 0) {
    ws.hidden = false;
    stage.hidden = true;
    ws.classList.toggle("mobile-detail", state.mobileDetail);

    const filterBar = el("list-filter-bar");
    const listBox = el("browser-list");
    if (filterBar) filterBar.innerHTML = renderFilterBar(state);
    if (listBox) {
      const prevTop = listBox.scrollTop;
      listBox.innerHTML = renderBrowserList(state);
      listBox.scrollTop = prevTop;
    }
    renderDetailOnly();
  } else {
    ws.hidden = true;
    stage.hidden = false;
    stage.innerHTML = renderEmptyOrDown(state);
    mobileMenuEl.hidden = true;
  }
  renderModalBox();
}

async function fetchList(): Promise<void> {
  if (refreshInFlight) {
    refreshQueued = true;
    return;
  }
  refreshInFlight = true;
  try {
    const res = await listBrowsers();
    state.rows = res.rows;
    state.summary = res.summary;
    state.loadedOnce = true;
    state.connected = true;
    state.connectError = "";
    pruneRemovedBrowsers(state, res.rows);
    if (!res.rows.some((r) => r.id === state.selectedId)) {
      state.selectedId = res.rows[0]?.id ?? "";
      if (!state.selectedId) state.mobileDetail = false;
    }
  } catch (e) {
    state.connected = false;
    state.connectError = errMsg(e);
  } finally {
    refreshInFlight = false;
    renderAll();
    if (refreshQueued) {
      refreshQueued = false;
      scheduleRefresh(80);
    }
  }
}

function scheduleRefresh(delayMs = 90): void {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    void fetchList();
  }, delayMs);
}

const actions = createActions({
  state,
  renderAll,
  renderDetailOnly,
  renderModalBox,
  scheduleRefresh,
  toast,
});

function startSubscription(): void {
  if (unsub) return;
  unsub = subscribe(
    (summary) => {
      state.summary = summary;
      state.connected = true;
      scheduleRefresh(90);
    },
    (ok) => {
      const changed = state.connected !== ok;
      state.connected = ok;
      if (ok) {
        state.connectError = "";
        scheduleRefresh(40);
      } else if (changed) {
        renderAll();
      }
    },
  );
  scheduleRefresh(0);
  if (!minuteTimer) {
    minuteTimer = setInterval(() => {
      if (state.rows.length > 0) renderAll();
    }, 60_000);
  }
}

function stopSubscription(): void {
  if (unsub) {
    unsub();
    unsub = null;
  }
  clearTimeout(refreshTimer);
  refreshTimer = undefined;
  if (minuteTimer) {
    clearInterval(minuteTimer);
    minuteTimer = undefined;
  }
}

function selectBrowser(id: string): void {
  if (!id) return;
  state.selectedId = id;
  state.justShotId = null;
  state.mobileDetail = true;
  renderAll();
}

function bindEvents(): void {
  document.addEventListener("click", (e) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    if (
      state.mobileMenuOpen &&
      !target.closest("#mobile-menu") &&
      !target.closest("#mobile-more-trigger")
    ) {
      state.mobileMenuOpen = false;
      renderMobileMenuBox();
    }

    const rowEl = target.closest<HTMLElement>("[data-select-browser]");
    if (rowEl) {
      selectBrowser(rowEl.dataset.selectBrowser ?? "");
      return;
    }

    const filterEl = target.closest<HTMLElement>("[data-filter]");
    if (filterEl) {
      const next = filterEl.dataset.filter as FilterKind | undefined;
      if (next) {
        state.filter = next;
        const bar = el("list-filter-bar");
        const list = el("browser-list");
        if (bar) bar.innerHTML = renderFilterBar(state);
        if (list) list.innerHTML = renderBrowserList(state);
      }
      return;
    }

    const shotTabEl = target.closest<HTMLElement>("[data-shot-tab]");
    if (shotTabEl) {
      const row = getSelected();
      const tabId = shotTabEl.dataset.shotTab;
      if (row && tabId) void actions.handleShoot(row, tabId);
      return;
    }

    const copyEl = target.closest<HTMLElement>("[data-copy]");
    if (copyEl) {
      const text = copyEl.dataset.copy ?? "";
      if (text) void actions.copyText(text);
      return;
    }

    const actEl = target.closest<HTMLElement>("[data-action]");
    if (actEl) {
      const act = actEl.dataset.action;
      const row = getSelected();
      if (act !== "toggle-mobile-more" && state.mobileMenuOpen) {
        state.mobileMenuOpen = false;
        renderMobileMenuBox();
      }
      if (act === "take-shot" && row) void actions.handleShoot(row);
      else if (act === "follow-window" && row)
        void actions.handleFollowWindow(row);
      else if (act === "bring-front" && row)
        void actions.handleBringToFront(row);
      else if (act === "check-exit-ip" && row)
        void actions.handleCheckExitIp(row);
      else if (act === "reveal-capture" && row)
        void actions.handleRevealCapture(row);
      else if (act === "open-lightbox" && row && state.shots.has(row.id)) {
        state.modal = { kind: "lightbox", id: row.id };
        renderModalBox();
      } else if (act === "close-current" && row) {
        state.modal = { kind: "close", id: row.id };
        renderModalBox();
      } else if (act === "confirm-close" && state.modal?.kind === "close") {
        const closeId = state.modal.id;
        const targetRow = state.rows.find((r) => r.id === closeId);
        if (targetRow) void actions.handleConfirmClose(targetRow);
      } else if (act === "close-modal" && !state.closingId) {
        state.modal = null;
        renderModalBox();
      } else if (act === "mobile-back") {
        state.mobileDetail = false;
        renderAll();
      } else if (act === "toggle-mobile-more") {
        state.mobileMenuOpen = !state.mobileMenuOpen;
        renderMobileMenuBox();
      } else if (act === "retry-connect") {
        stopSubscription();
        startSubscription();
      }
      return;
    }

    if (target === modalRootEl && !state.closingId) {
      state.modal = null;
      renderModalBox();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (state.modal && !state.closingId) {
        state.modal = null;
        renderModalBox();
      } else if (state.mobileMenuOpen) {
        state.mobileMenuOpen = false;
        renderMobileMenuBox();
      }
    } else if (
      (e.key === "Enter" || e.key === " ") &&
      document.activeElement instanceof HTMLElement
    ) {
      const rowEl = document.activeElement.closest<HTMLElement>(
        "[data-select-browser]",
      );
      if (rowEl) {
        e.preventDefault();
        selectBrowser(rowEl.dataset.selectBrowser ?? "");
      }
    }
  });

  window.addEventListener("pagehide", () => {
    stopSubscription();
    revokeAllShots(state);
  });
}

async function boot(): Promise<void> {
  const queryScheme = new URLSearchParams(location.search).get("scheme");
  if (queryScheme === "light" || queryScheme === "dark") {
    document.documentElement.dataset.scheme = queryScheme;
  }

  appEl.innerHTML = renderShellMarkup();
  bindEvents();
  renderAll();

  let hasHostVisibility = false;
  let initialVisible = true;
  try {
    const ctx = (await connect()) as PageContext;
    applyTheme(ctx.theme());
    ctx.onTheme(applyTheme);
    setHubAccess(() => ctx.call<{ token: string; port: number } | null>("browsers.hubAccess"));
    initialVisible = ctx.ui.visible();
    hasHostVisibility = true;
    ctx.ui.onVisibility((visible) => {
      if (visible) startSubscription();
      else stopSubscription();
    });
  } catch {
    // 非宿主环境兜底继续用默认主题
  }

  if (!hasHostVisibility) {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") startSubscription();
      else stopSubscription();
    });
  }

  if (initialVisible) startSubscription();
}

void boot();
