/**
 * 关闭确认对话框（文字按钮）与截图原尺寸放大查看器。
 */
import type { BrowserRow } from "./api.ts";
import { closeConfirmCopy, esc, formatClock } from "./format.ts";
import { icon } from "./icons.ts";
import type { ShotCacheEntry } from "./state.ts";

export function renderCloseModal(row: BrowserRow, closing: boolean): string {
  return (
    '<div class="modal">' +
    '<div class="modal-head">' +
    `<strong style="font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">关掉「${esc(row.label)}」？</strong>` +
    `<button type="button" class="btn btn-ghost btn-icon-xs touch-target" data-action="close-modal" ${closing ? "disabled " : ""}title="取消 (Esc)" aria-label="取消">${icon("close", 15)}</button>` +
    "</div>" +
    `<div class="modal-body"><p style="margin:0;color:var(--muted-foreground);line-height:1.6">${esc(closeConfirmCopy(row))}</p></div>` +
    '<div class="modal-foot">' +
    `<button type="button" class="btn btn-secondary btn-md" data-action="close-modal" ${closing ? "disabled" : ""}>取消</button>` +
    `<button type="button" class="btn btn-destructive-solid btn-md" data-action="confirm-close" ${closing ? 'disabled aria-busy="true"' : ""}>${closing ? "正在关掉…" : "关掉"}</button>` +
    "</div>" +
    "</div>"
  );
}

export function renderLightboxModal(
  row: BrowserRow,
  shot: ShotCacheEntry,
): string {
  const caption = shot.tabTitle
    ? `${shot.tabTitle} · ${formatClock(shot.at)} 截的`
    : `${formatClock(shot.at)} 截的`;
  return (
    '<div class="modal modal-lightbox">' +
    '<div class="modal-head">' +
    '<div style="display:flex;align-items:center;gap:8px;min-width:0">' +
    `<strong class="mono" style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(row.label)}</strong>` +
    `<span class="card-head-meta mono">${esc(caption)}</span>` +
    "</div>" +
    `<button type="button" class="btn btn-ghost btn-icon-xs touch-target" data-action="close-modal" title="关闭 (Esc)" aria-label="关闭">${icon("close", 15)}</button>` +
    "</div>" +
    '<div class="modal-body">' +
    `<img class="lightbox-img" src="${esc(shot.url)}" alt="原尺寸截图预览" />` +
    "</div>" +
    "</div>"
  );
}
