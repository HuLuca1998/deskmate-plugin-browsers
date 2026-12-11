/**
 * 右侧详情单页渲染（不分页签）：头部 + 截图卡 + 标签页 + 代理 + 抓包目录 + 折叠信息。
 */
import type { BrowserRow } from "./api.ts";
import {
  canBringToFront,
  canFollowWindow,
  esc,
  formatAgo,
  formatBytes,
  formatClock,
  formatMemory,
  originIcon,
  originLabel,
} from "./format.ts";
import { icon } from "./icons.ts";
import type { AppState } from "./state.ts";

export function renderDetailHeader(row: BrowserRow, state: AppState): string {
  const isOrphan = row.origin.kind === "orphan";
  const shotBusy = state.capturingId === row.id && !state.capturingTabId;
  const followBusy = state.followingId === row.id;
  const frontBusy = state.frontingId === row.id;
  const origLbl = originLabel(row.origin);

  const actions: string[] = [];
  if (!isOrphan) {
    const shotTitle = row.debug ? "截一张当前页" : "这个浏览器没开调试口";
    actions.push(
      `<button type="button" class="btn btn-ghost btn-icon-sm touch-target" data-action="take-shot" ` +
        `${!row.debug || shotBusy ? "disabled " : ""}${shotBusy ? 'aria-busy="true" ' : ""}` +
        `title="${shotTitle}" aria-label="${shotTitle}">${icon(shotBusy ? "refresh" : "camera", 15, shotBusy ? "spin" : "")}</button>`,
    );
    if (canFollowWindow(row)) {
      actions.push(
        `<button type="button" class="btn btn-ghost btn-icon-sm touch-target" data-action="follow-window" ` +
          `${followBusy ? 'disabled aria-busy="true" ' : ""}` +
          `title="跟随窗口（清掉固定视口，让页面随窗口缩放）" aria-label="跟随窗口">${icon(followBusy ? "refresh" : "maximize", 15, followBusy ? "spin" : "")}</button>`,
      );
    }
    if (canBringToFront(row)) {
      actions.push(
        `<button type="button" class="btn btn-ghost btn-icon-sm touch-target" data-action="bring-front" ` +
          `${frontBusy ? 'disabled aria-busy="true" ' : ""}` +
          `title="把浏览器窗口提到前面" aria-label="置前">${icon(frontBusy ? "refresh" : "front", 15, frontBusy ? "spin" : "")}</button>`,
      );
    }
    actions.push('<span class="v-sep"></span>');
  }
  actions.push(
    `<button type="button" class="btn btn-destructive btn-icon-sm touch-target" data-action="close-current" ` +
      `title="${isOrphan ? "按进程号关闭" : "关闭这个浏览器"}" aria-label="关闭">${icon("power", 15)}</button>`,
  );

  const meta: string[] = [
    row.mode === "headed" ? "有头" : "无头",
    formatMemory(row.memoryMb),
  ];
  if (row.pid !== undefined) meta.push(`PID ${row.pid}`);
  const ago = formatAgo(row.startedAt);
  if (ago) meta.push(`起于 ${ago}`);

  return (
    '<div class="detail-head-row1">' +
    '<div class="detail-title-lead">' +
    `<button type="button" class="btn btn-ghost btn-icon-sm mobile-back touch-target" data-action="mobile-back" title="返回列表" aria-label="返回列表">${icon("back", 18)}</button>` +
    `<span class="status-dot ${isOrphan ? "orphan" : "active"}"></span>` +
    `<span class="detail-name mono" title="${esc(row.label)}">${esc(row.label)}</span>` +
    "</div>" +
    `<div class="detail-actions detail-actions-desktop">${actions.join("")}</div>` +
    `<button type="button" class="btn btn-ghost btn-icon-sm mobile-more-btn touch-target" id="mobile-more-trigger" data-action="toggle-mobile-more" title="更多操作" aria-label="更多操作">${icon("more", 18)}</button>` +
    "</div>" +
    '<div class="detail-head-row2">' +
    `<span class="pill ${isOrphan ? "pill-danger" : ""}">${icon(originIcon(row.origin), 12)}<span>${esc(origLbl)}</span></span>` +
    `<span class="mono">${esc(meta.join(" · "))}</span>` +
    "</div>"
  );
}

function renderShotCard(row: BrowserRow, state: AppState): string {
  if (row.origin.kind === "orphan") return "";
  if (!row.debug) {
    return (
      '<div class="shot-disabled-bar">' +
      `${icon("camera", 15)}<span>这个浏览器没开调试口，截不了图</span>` +
      "</div>"
    );
  }

  const shot = state.shots.get(row.id);
  const err = state.shotErrors.get(row.id);
  const busy = state.capturingId === row.id;

  const errBar = err
    ? '<div class="notice-bar notice-warn">' +
      `<span>这次没截到：${esc(err)}</span>` +
      `<button type="button" class="btn btn-secondary btn-xs" data-action="take-shot" ${busy ? "disabled" : ""}>再试</button>` +
      "</div>"
    : "";

  if (!shot) {
    return (
      '<section class="card-box">' +
      `<div class="card-head"><span class="card-title-row">${icon("camera", 15)}<span>截图</span></span></div>` +
      errBar +
      '<div class="shot-empty">' +
      icon("camera", 24) +
      '<strong style="color:var(--foreground);font-size:13px">还没截过</strong>' +
      '<span style="font-size:12px">点了才经调试口截当前页一帧，不自动截、不占后台性能。</span>' +
      `<button type="button" class="btn btn-primary btn-sm" data-action="take-shot" ${busy ? 'disabled aria-busy="true"' : ""}>` +
      `${icon(busy ? "refresh" : "camera", 14, busy ? "spin" : "")}<span>${busy ? "正在截…" : "截一张"}</span>` +
      "</button>" +
      "</div>" +
      "</section>"
    );
  }

  const fade = state.justShotId === row.id ? " shot-fade" : "";
  const timeText = `${formatClock(shot.at)} 截的 · ${formatAgo(shot.at)}`;
  return (
    '<section class="card-box">' +
    '<div class="card-head">' +
    '<span class="card-title-row">' +
    `${icon("camera", 15)}<span>最近截图</span>` +
    `<span class="card-head-meta mono">${esc(timeText)}</span>` +
    "</span>" +
    '<span class="card-head-meta">点图放大</span>' +
    "</div>" +
    errBar +
    '<div class="shot-frame">' +
    `<img class="shot-img${fade}" src="${esc(shot.url)}" alt="浏览器截图（点击放大）" data-action="open-lightbox" title="点击放大查看原尺寸" />` +
    "</div>" +
    "</section>"
  );
}

function renderTabsCard(row: BrowserRow, state: AppState): string {
  if (!row.debug && !row.tabsError && row.tabs === undefined) {
    if (row.origin.kind === "orphan") return "";
    return (
      '<section class="card-box">' +
      '<div class="card-head">' +
      `<span class="card-title-row">${icon("globe", 15)}<span>标签页</span></span>` +
      '<span class="card-head-meta">未开调试口，读取不到标签页</span>' +
      "</div>" +
      "</section>"
    );
  }

  const errBar = row.tabsError
    ? `<div class="notice-bar notice-warn"><span>读取标签页失败：${esc(row.tabsError)}</span></div>`
    : "";

  let body = "";
  if (row.tabs === undefined) {
    body = row.tabsError ? "" : '<p class="muted-note">正在读标签页…</p>';
  } else if (row.tabs.length === 0) {
    body = '<p class="muted-note">没有打开的页面</p>';
  } else {
    const items = row.tabs
      .map((t) => {
        const title = t.title.trim() || t.url || "(空白页)";
        const tabBusy =
          state.capturingId === row.id && state.capturingTabId === t.id;
        return (
          '<div class="tab-item">' +
          '<div class="tab-info">' +
          '<div class="tab-title">' +
          `<span class="tab-title-text" title="${esc(title)}">${esc(title)}</span>` +
          (t.active ? '<span class="pill pill-primary">当前页</span>' : "") +
          "</div>" +
          `<button type="button" class="tab-url-btn mono" data-copy="${esc(t.url)}" title="${esc(t.url)}">${esc(t.url)}</button>` +
          "</div>" +
          '<div class="tab-actions">' +
          `<button type="button" class="btn btn-ghost btn-icon-xs touch-target" data-copy="${esc(t.url)}" title="复制网址" aria-label="复制网址">${icon("copy", 14)}</button>` +
          (row.debug
            ? `<button type="button" class="btn btn-ghost btn-icon-xs touch-target" data-shot-tab="${esc(t.id)}" ${tabBusy ? 'disabled aria-busy="true" ' : ""}title="截这一页" aria-label="截这一页">${icon(tabBusy ? "refresh" : "camera", 14, tabBusy ? "spin" : "")}</button>`
            : "") +
          "</div>" +
          "</div>"
        );
      })
      .join("");
    body = `<div class="tab-list">${items}</div>`;
  }

  const countMeta =
    row.tabs !== undefined
      ? `<span class="card-head-meta mono">${row.tabs.length} 页</span>`
      : "";
  return (
    '<section class="card-box">' +
    `<div class="card-head"><span class="card-title-row">${icon("globe", 15)}<span>标签页</span>${countMeta}</span></div>` +
    errBar +
    body +
    "</section>"
  );
}

function renderProxyCard(row: BrowserRow, state: AppState): string {
  if (row.origin.kind === "orphan") return "";
  if (!row.proxy) {
    return (
      '<section class="card-box">' +
      '<div class="card-head">' +
      `<span class="card-title-row">${icon("shield", 15)}<span>代理</span></span>` +
      '<span class="card-head-meta">没走代理</span>' +
      "</div>" +
      "</section>"
    );
  }

  const p = row.proxy;
  const addr = p.upstream ?? p.server;
  const checking = state.checkingProxyId === row.id;
  const err = state.proxyErrors.get(row.id);

  let ipBlock = "";
  if (p.exitIp) {
    const checked =
      p.checkedAt !== undefined ? `${formatAgo(p.checkedAt)}查的` : "";
    ipBlock =
      '<div class="proxy-ip-row">' +
      '<div class="proxy-ip-main">' +
      '<div class="proxy-ip-lbl">出口 IP</div>' +
      `<div class="proxy-ip-big mono">${esc(p.exitIp)}</div>` +
      "</div>" +
      (checked
        ? `<span class="card-head-meta mono">${esc(checked)}</span>`
        : "") +
      "</div>";
  } else if (err) {
    ipBlock =
      '<div class="notice-bar notice-warn">' +
      `<span>${esc(err.startsWith("出口 IP") ? err : `出口 IP 查不到：${err}`)}</span>` +
      `<button type="button" class="btn btn-secondary btn-xs" data-action="check-exit-ip" ${checking ? "disabled" : ""}>重查</button>` +
      "</div>";
  } else {
    ipBlock =
      '<div class="proxy-ip-row">' +
      '<div class="proxy-ip-main">' +
      '<div class="proxy-ip-lbl">出口 IP</div>' +
      '<div class="proxy-ip-big muted">尚未查询</div>' +
      "</div>" +
      `<button type="button" class="btn btn-secondary btn-sm" data-action="check-exit-ip" ${checking ? 'disabled aria-busy="true"' : ""}>` +
      `${icon("refresh", 14, checking ? "spin" : "")}<span>${checking ? "查询中…" : "查出口 IP"}</span>` +
      "</button>" +
      "</div>";
  }

  const recheckErrBar =
    p.exitIp && err
      ? `<div class="notice-bar notice-warn"><span>这次重查失败：${esc(err)}</span></div>`
      : "";

  return (
    '<section class="card-box">' +
    '<div class="card-head">' +
    '<span class="card-title-row">' +
    `${icon(err ? "shieldAlert" : "shield", 15)}<span>代理</span>` +
    (p.exitIp && !err ? '<span class="pill pill-ok">正常</span>' : "") +
    (err ? '<span class="pill pill-warn">出口 IP 查不到</span>' : "") +
    "</span>" +
    (p.exitIp || err
      ? `<button type="button" class="btn btn-secondary btn-icon-sm touch-target" data-action="check-exit-ip" ${checking ? 'disabled aria-busy="true" ' : ""}title="重查出口 IP" aria-label="重查出口 IP">${icon("refresh", 14, checking ? "spin" : "")}</button>`
      : "") +
    "</div>" +
    recheckErrBar +
    ipBlock +
    '<div class="kv-grid">' +
    `<div class="kv-k">${p.upstream ? "上游代理" : "代理地址"}</div>` +
    `<div class="kv-v mono">${esc(addr)}</div>` +
    "</div>" +
    "</section>"
  );
}

function renderCaptureCard(row: BrowserRow): string {
  if (!row.capture) return "";
  const c = row.capture;
  const batch = row.origin.kind === "capture" ? row.origin.batch : "";
  const ago = formatAgo(row.startedAt);
  return (
    '<section class="card-box">' +
    '<div class="card-head">' +
    '<span class="card-title-row">' +
    `${icon("radar", 15)}<span>抓包</span>` +
    `<span class="pill ${c.growing ? "pill-ok" : "pill-warn"}">${c.growing ? "● 正在录" : "流量停了"}</span>` +
    "</span>" +
    `<span class="card-head-meta mono">${esc(formatBytes(c.bytes))}</span>` +
    "</div>" +
    '<div class="capture-dir-row">' +
    `<span class="capture-dir-path mono">${esc(c.dir)}</span>` +
    '<div class="card-head-actions">' +
    `<button type="button" class="btn btn-secondary btn-icon-sm touch-target" data-copy="${esc(c.dir)}" title="复制保存目录" aria-label="复制保存目录">${icon("copy", 14)}</button>` +
    `<button type="button" class="btn btn-secondary btn-icon-sm touch-target" data-action="reveal-capture" title="在访达里打开" aria-label="在访达里打开">${icon("folder", 14)}</button>` +
    "</div>" +
    "</div>" +
    '<div class="capture-meta-strip mono">' +
    (batch ? `<span>批次：${esc(batch)}</span>` : "") +
    `<span>已录 ${esc(formatBytes(c.bytes))}</span>` +
    (ago ? `<span>起于 ${esc(ago)}</span>` : "") +
    "</div>" +
    '<p class="muted-note">要看抓到了什么，让 AI 用 <span class="mono">capture_query</span> 查。</p>' +
    "</section>"
  );
}

function renderInfoCard(row: BrowserRow): string {
  const isOrphan = row.origin.kind === "orphan";
  const kv: string[] = [
    `<div class="kv-k">会话 ID</div><div class="kv-v mono">${esc(row.id)}</div>`,
  ];
  if (row.pid !== undefined) {
    kv.push(
      `<div class="kv-k">进程 PID</div><div class="kv-v mono">${row.pid}</div>`,
    );
  }
  kv.push(
    `<div class="kv-k">来源</div><div class="kv-v">${esc(originLabel(row.origin))}</div>`,
  );
  kv.push(
    `<div class="kv-k">内存占用</div><div class="kv-v mono">${esc(formatMemory(row.memoryMb))}</div>`,
  );
  if (row.args) {
    kv.push(
      `<div class="kv-k">启动参数</div><div class="kv-v mono">${esc(row.args)}</div>`,
    );
  }
  if (row.userDataDir) {
    kv.push(
      '<div class="kv-k">用户数据目录</div>' +
        `<div class="kv-v mono"><span>${esc(row.userDataDir)}</span>` +
        `<button type="button" class="btn btn-ghost btn-icon-xs touch-target" data-copy="${esc(row.userDataDir)}" title="复制路径" aria-label="复制路径">${icon("copy", 13)}</button>` +
        "</div>",
    );
  }

  return (
    `<details class="info-details"${isOrphan ? " open" : ""}>` +
    `<summary><span>信息（会话 ID、PID、启动参数、用户数据目录）</span>${icon("chevronDown", 14)}</summary>` +
    `<div class="info-details-body"><div class="kv-grid">${kv.join("")}</div></div>` +
    "</details>"
  );
}

export function renderDetailBody(row: BrowserRow, state: AppState): string {
  const orphanBar =
    row.origin.kind === "orphan"
      ? `<div class="notice-bar notice-danger"><span>守护进程已经没了，只剩 Chrome 进程${row.pid !== undefined ? `（PID ${row.pid}）` : ""}，可以手动关掉。</span></div>`
      : "";
  return (
    '<div class="detail-stack">' +
    orphanBar +
    renderShotCard(row, state) +
    renderTabsCard(row, state) +
    renderProxyCard(row, state) +
    renderCaptureCard(row) +
    renderInfoCard(row) +
    "</div>"
  );
}
