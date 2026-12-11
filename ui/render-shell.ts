/**
 * 壳层、顶栏汇总、断线提示条、浏览器列表、空态/断线态与窄屏动作菜单渲染。
 */
import type { BrowserRow } from "./api.ts";
import {
  canBringToFront,
  canFollowWindow,
  esc,
  filterMatches,
  formatAgo,
  originIcon,
  originLabel,
} from "./format.ts";
import { icon } from "./icons.ts";
import type { AppState, FilterKind } from "./state.ts";

export function renderShellMarkup(): string {
  return (
    '<header class="topbar" id="topbar"></header>' +
    '<div class="offline-banner" id="offline-banner" hidden></div>' +
    '<section class="workspace" id="workspace">' +
    '<aside class="list-pane" id="list-pane" aria-label="浏览器列表">' +
    '<div class="list-filter-bar" id="list-filter-bar"></div>' +
    '<div class="list-scroll" id="browser-list" role="listbox" aria-label="运行中的浏览器"></div>' +
    "</aside>" +
    '<section class="detail-pane" id="detail-pane" aria-label="浏览器详情">' +
    '<div class="detail-head" id="detail-head"></div>' +
    '<div class="detail-scroll" id="detail-body"></div>' +
    "</section>" +
    "</section>" +
    '<section class="state-stage" id="state-stage" hidden></section>'
  );
}

export function renderTopbar(state: AppState): string {
  const s = state.summary;
  const parts: string[] = [
    `<span>${s.total}</span>`,
    `<span class="stat-sep">·</span><span>有头 ${s.headed}</span>`,
    `<span class="stat-sep">·</span><span>抓包 ${s.capture}</span>`,
  ];
  if (s.orphan > 0) {
    parts.push(
      `<span class="stat-sep">·</span><span class="stat-danger">孤儿 ${s.orphan}</span>`,
    );
  }
  const titleText = `浏览器 ${s.total} · 有头 ${s.headed} · 抓包 ${s.capture}${s.orphan > 0 ? ` · 孤儿 ${s.orphan}` : ""}`;
  const stats = state.loadedOnce
    ? `<span class="topbar-stats mono" title="${esc(titleText)}">${parts.join("")}</span>`
    : `<span class="topbar-stats">${state.connected ? "读取中…" : "后台服务没连上"}</span>`;
  return (
    '<div class="topbar-left">' +
    `<span class="topbar-title">${icon("globe", 16)}<span>浏览器</span></span>` +
    stats +
    "</div>"
  );
}

export function renderOfflineBanner(state: AppState): string {
  return (
    `<span class="offline-banner-text">${icon("alert", 14)}` +
    `<span>后台服务没连上${state.connectError ? `：${esc(state.connectError)}` : ""}（已保留上次列表，正在自动重连）</span>` +
    "</span>" +
    `<button type="button" class="btn btn-secondary btn-icon-xs touch-target" data-action="retry-connect" title="立即重试连接" aria-label="立即重试连接">${icon("refresh", 13)}</button>`
  );
}

export function renderFilterBar(state: AppState): string {
  const filters: readonly [FilterKind, string][] = [
    ["all", "全部"],
    ["deskmate", "Deskmate"],
    ["cli", "命令行"],
    ["capture", "抓包"],
  ];
  const btns = filters
    .map(([key, label]) => {
      const cnt = state.rows.filter((r) => filterMatches(r, key)).length;
      const act = state.filter === key ? " active" : "";
      return (
        `<button type="button" class="seg-btn${act}" data-filter="${key}">` +
        `${label} <span class="mono" style="opacity:0.75">${cnt}</span>` +
        "</button>"
      );
    })
    .join("");
  return `<div class="segmented" role="tablist" aria-label="按来源筛选">${btns}</div>`;
}

export function renderBrowserList(state: AppState): string {
  const visible = state.rows.filter((r) => filterMatches(r, state.filter));
  if (visible.length === 0) {
    return '<div style="padding:24px;text-align:center;color:var(--muted-foreground)">当前筛选下没有浏览器</div>';
  }
  const now = Date.now();
  return visible
    .map((row) => {
      const isOrphan = row.origin.kind === "orphan";
      const dotCls = isOrphan ? "orphan" : "active";
      const origLbl = originLabel(row.origin);
      const proxyErr = state.proxyErrors.get(row.id);

      const badges: string[] = [];
      if (isOrphan) {
        badges.push('<span class="pill pill-danger">孤儿</span>');
      } else {
        badges.push(
          `<span class="pill">${row.mode === "headed" ? "有头" : "无头"}</span>`,
        );
        if (row.capture) {
          badges.push(
            `<span class="pill ${row.capture.growing ? "pill-ok" : "pill-warn"}">${row.capture.growing ? "抓包" : "流量停了"}</span>`,
          );
        }
        if (row.proxy) {
          const pTitle = row.proxy.exitIp
            ? `出口 IP：${row.proxy.exitIp}`
            : proxyErr
              ? proxyErr
              : (row.proxy.upstream ?? row.proxy.server);
          badges.push(
            `<span class="pill ${proxyErr ? "pill-warn" : "pill-info"}" title="${esc(pTitle)}">${proxyErr ? "代理异常" : "代理"}</span>`,
          );
        }
      }

      let proxyLine = "";
      if (!isOrphan && row.proxy) {
        const pText = row.proxy.exitIp
          ? `代理 · ${row.proxy.exitIp}`
          : proxyErr
            ? "代理 · 出口 IP 查不到"
            : `代理 · ${row.proxy.upstream ?? row.proxy.server}`;
        proxyLine =
          `<div class="row-proxy-line mono${proxyErr ? " warn" : ""}" title="${esc(pText)}">` +
          icon(proxyErr ? "shieldAlert" : "shield", 11) +
          `<span>${esc(pText)}</span>` +
          "</div>";
      }

      const metaParts: string[] = [];
      if (row.tabs !== undefined) metaParts.push(`${row.tabs.length} 页`);
      else if (isOrphan && row.pid !== undefined)
        metaParts.push(`PID ${row.pid}`);
      const ago = formatAgo(row.startedAt, now);
      if (ago) metaParts.push(ago);

      const sel = row.id === state.selectedId;
      return (
        `<div class="list-row${sel ? " selected" : ""}" role="option" tabindex="0" aria-selected="${sel}" data-select-browser="${esc(row.id)}">` +
        '<div class="row-top">' +
        '<span class="row-name-wrap">' +
        `<span class="status-dot ${dotCls}"></span>` +
        `<span class="row-name mono" title="${esc(row.label)}">${esc(row.label)}</span>` +
        "</span>" +
        `<span class="row-badges">${badges.join("")}</span>` +
        "</div>" +
        proxyLine +
        '<div class="row-sub">' +
        `<span class="row-origin" title="${esc(origLbl)}">${icon(originIcon(row.origin), 12)}<span>${esc(origLbl)}</span></span>` +
        `<span class="row-meta mono">${esc(metaParts.join(" · "))}</span>` +
        "</div>" +
        "</div>"
      );
    })
    .join("");
}

export function renderMobileMenu(row: BrowserRow): string {
  const isOrphan = row.origin.kind === "orphan";
  const items: string[] = [];
  if (!isOrphan) {
    items.push(
      `<button type="button" class="pop-menu-item" data-action="take-shot" ${row.debug ? "" : 'disabled title="这个浏览器没开调试口"'}>` +
        `${icon("camera", 15)}<span>${row.debug ? "截一张当前页" : "截一张（没开调试口）"}</span></button>`,
    );
    if (canFollowWindow(row)) {
      items.push(
        `<button type="button" class="pop-menu-item" data-action="follow-window">${icon("maximize", 15)}<span>跟随窗口</span></button>`,
      );
    }
    if (canBringToFront(row)) {
      items.push(
        `<button type="button" class="pop-menu-item" data-action="bring-front">${icon("front", 15)}<span>把窗口置前</span></button>`,
      );
    }
    items.push('<div class="pop-sep"></div>');
  }
  items.push(
    `<button type="button" class="pop-menu-item danger" data-action="close-current">${icon("power", 15)}<span>关闭这个浏览器</span></button>`,
  );
  return items.join("");
}

export function renderEmptyOrDown(state: AppState): string {
  if (!state.connected) {
    return (
      '<div class="state-card" role="alert">' +
      `<div class="state-icon err">${icon("alert", 24)}</div>` +
      '<h2 class="state-title">后台服务没连上</h2>' +
      `<p class="state-desc">${esc(state.connectError || "插件刚装好或刚重启时等几秒，页面会自动重连。")}</p>` +
      '<div style="margin-top:4px">' +
      `<button type="button" class="btn btn-secondary btn-sm" data-action="retry-connect">${icon("refresh", 14)}<span>重试连接</span></button>` +
      "</div>" +
      "</div>"
    );
  }
  if (!state.loadedOnce) {
    return (
      '<div class="state-card">' +
      `<div class="state-icon">${icon("refresh", 22, "spin")}</div>` +
      '<h2 class="state-title">正在读取浏览器…</h2>' +
      "</div>"
    );
  }
  return (
    '<div class="state-card">' +
    `<div class="state-icon">${icon("globe", 24)}</div>` +
    '<h2 class="state-title">现在没有浏览器开着</h2>' +
    '<p class="state-desc">AI 用 agent-browser 起的浏览器会自动出现在这里。</p>' +
    "</div>"
  );
}
