/**
 * hub 的状态（Deskmate adr-029 §3、§6.7）：最近一次扫的结果、每个浏览器最近一张截图、查过的出口 IP、
 * 经本插件起的会话登记。会话目录有变化才重扫；菜单页开着时才隔几秒取一次标签页；没人看就什么都不做。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { debugPortOf, listTabs, screenshot } from "./cdp.ts";
import { MemoryMeter } from "./memory.ts";
import type { Found } from "./procs.ts";
import { type BrowserRow, SESSIONS_DIR, scan } from "./scan.ts";

const TAB_POLL_MS = 4000;
const DEBOUNCE_MS = 300;

export interface Shot {
  at: number;
  tabId: string;
  jpeg: Buffer;
}

export class Hub {
  rows: BrowserRow[] = [];
  found: Found[] = [];
  private readonly shots = new Map<string, Shot>();
  private readonly exitIps = new Map<string, { ip: string; at: number }>();
  private readonly lastBytes = new Map<string, number>();
  private readonly memory = new MemoryMeter();
  private launched: Record<string, string> = {};
  private readonly listeners = new Set<() => void>();
  private pageWatchers = 0;
  private pending: Promise<void> | undefined;
  private again = false;
  private debounce: NodeJS.Timeout | undefined;
  private poll: NodeJS.Timeout | undefined;
  private watcher: fs.FSWatcher | undefined;
  private readonly stateFile: string;

  constructor(
    stateDir = process.env.BROWSERS_HUB_DIR ??
      path.join(
        os.homedir(),
        ".deskmate",
        "cache",
        "plugins",
        "browsers",
        "hub",
      ),
  ) {
    this.stateFile = path.join(stateDir, "launched.json");
    try {
      const raw = JSON.parse(
        fs.readFileSync(this.stateFile, "utf8"),
      ) as unknown;
      if (raw && typeof raw === "object" && !Array.isArray(raw))
        for (const [k, v] of Object.entries(raw))
          if (typeof v === "string") this.launched[k] = v;
    } catch {}
  }

  /** 盯会话目录：有变化（会话来去）才重扫 */
  watch(): void {
    try {
      fs.mkdirSync(SESSIONS_DIR, { recursive: true });
      this.watcher = fs.watch(SESSIONS_DIR, () => this.schedule());
    } catch {}
  }

  stop(): void {
    this.watcher?.close();
    clearTimeout(this.debounce);
    clearInterval(this.poll);
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** 菜单页开着：隔几秒取一次标签页；全关了就停 */
  pageOpened(): () => void {
    this.pageWatchers++;
    if (this.pageWatchers === 1)
      this.poll = setInterval(() => void this.refresh(), TAB_POLL_MS);
    void this.refresh();
    let closed = false;
    return () => {
      if (closed) return;
      closed = true;
      this.pageWatchers--;
      if (this.pageWatchers === 0) clearInterval(this.poll);
    };
  }

  private schedule(): void {
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.refresh(), DEBOUNCE_MS);
  }

  /** 现在就要一份带标签页的（agent 问的时候）：等正在扫的扫完，再扫一次 */
  async refreshWithTabs(): Promise<void> {
    while (this.pending) await this.pending;
    this.pending = this.doRefresh(true).finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  /** 重扫一次；正在扫就等它扫完再补一次 */
  refresh(): Promise<void> {
    if (this.pending) {
      this.again = true;
      return this.pending;
    }
    this.pending = this.doRefresh(false).finally(() => {
      this.pending = undefined;
      if (this.again) {
        this.again = false;
        void this.refresh();
      }
    });
    return this.pending;
  }

  private async doRefresh(forceTabs: boolean): Promise<void> {
    const before = JSON.stringify(this.rows);
    const withTabs = forceTabs || this.pageWatchers > 0;
    const { rows, found } = await scan(
      {
        launchedBy: (s) => this.launched[s],
        exitIp: (id) => this.exitIps.get(id),
        lastBytes: this.lastBytes,
        memory: this.memory,
      },
      withTabs,
    );
    // 没取标签页、没量内存的这一次：沿用上次的，免得一闪就没
    if (!withTabs)
      for (const r of rows) {
        const old = this.rows.find((o) => o.id === r.id);
        if (old?.tabs) r.tabs = old.tabs;
        if (old) r.memoryMb = old.memoryMb;
      }
    this.rows = rows;
    this.found = found;
    const live = new Set(rows.map((r) => r.id));
    for (const id of this.shots.keys())
      if (!live.has(id)) this.shots.delete(id);
    this.memory.forget(live);
    this.pruneLaunched(rows);
    if (JSON.stringify(rows) !== before) for (const fn of this.listeners) fn();
  }

  find(id: string): Found | undefined {
    return this.found.find((f) => f.id === id);
  }

  row(id: string): BrowserRow | undefined {
    return this.rows.find((r) => r.id === id);
  }

  /** 截一张：默认当前页，也可以指定标签页 */
  async shoot(id: string, tabId?: string): Promise<Shot> {
    const f = this.find(id);
    if (!f) throw new Error("not found");
    const port = debugPortOf(f.debugPort, f.userDataDir);
    if (port === undefined) throw new Error("no debug port");
    const tabs = await listTabs(port);
    const tab = tabId ? tabs.find((t) => t.id === tabId) : tabs[0];
    if (!tab?.ws) throw new Error("no tab");
    const shot = {
      at: Date.now(),
      tabId: tab.id,
      jpeg: await screenshot(tab.ws),
    };
    this.shots.set(id, shot);
    for (const fn of this.listeners) fn();
    return shot;
  }

  shot(id: string): Shot | undefined {
    return this.shots.get(id);
  }

  setExitIp(id: string, ip: string): void {
    this.exitIps.set(id, { ip, at: Date.now() });
  }

  /** 经本插件起的：记下是谁起的，菜单页上显示 */
  markLaunched(session: string, by: string): void {
    this.launched[session] = by;
    this.saveLaunched();
  }

  /** 会话没了就从登记里去掉，免得同名的新会话被认成本插件起的 */
  private pruneLaunched(rows: BrowserRow[]): void {
    const live = new Set(
      rows.flatMap((r) =>
        r.origin.kind === "agent-browser" ? [r.origin.session] : [],
      ),
    );
    const gone = Object.keys(this.launched).filter((s) => !live.has(s));
    if (!gone.length) return;
    for (const s of gone) delete this.launched[s];
    this.saveLaunched();
  }

  private saveLaunched(): void {
    try {
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
      fs.writeFileSync(this.stateFile, JSON.stringify(this.launched));
    } catch {}
  }

  summary(): {
    total: number;
    headed: number;
    capture: number;
    orphan: number;
  } {
    return {
      total: this.rows.length,
      headed: this.rows.filter((r) => r.mode === "headed").length,
      capture: this.rows.filter((r) => r.origin.kind === "capture").length,
      orphan: this.rows.filter((r) => r.origin.kind === "orphan").length,
    };
  }
}
