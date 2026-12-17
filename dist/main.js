import { checkExitIp, closeBrowser, followWindow, front, reveal, shoot } from "./lib/actions.js";
import { findBrowser, markLaunched, rememberExitIp, snapshot } from "./lib/browsers.js";
import { updateCacheState } from "./lib/state.js";
import { callTool } from "./lib/tools.js";
import { widgetView } from "./widget.js";
const WIDGET = "browsers";
export async function showWidget(ctx, summary, force) {
    const view = widgetView(summary);
    const key = JSON.stringify(view);
    let same = false;
    updateCacheState(ctx.cacheDir, (s)=>{
        same = s.widget === key;
        s.widget = key;
    });
    if (same && !force) return;
    await ctx.widgets.update(WIDGET, view).catch(()=>{});
}
async function changed(ctx) {
    const { summary } = await snapshot(ctx, false);
    await showWidget(ctx, summary, false);
    await ctx.emit("changed", summary).catch(()=>{});
}
const args = (params)=>params && typeof params === "object" && !Array.isArray(params) ? params : {};
function idOf(params) {
    const id = args(params).id;
    if (typeof id !== "string" || !id || id.length > 300) throw new Error("bad id");
    return id;
}
async function mustFind(params) {
    const f = await findBrowser(idOf(params));
    if (!f) throw new Error("gone");
    return f;
}
function toolDeps(ctx) {
    return {
        list: async (withTabs)=>{
            const r = await snapshot(ctx, withTabs);
            await showWidget(ctx, r.summary, false);
            return r.rows;
        },
        find: findBrowser,
        launched: (session)=>markLaunched(ctx.dataDir, session, "Deskmate"),
        changed: ()=>changed(ctx),
        ...ctx.signal ? {
            signal: ctx.signal
        } : {}
    };
}
const tool = (name)=>(params, ctx)=>callTool(toolDeps(ctx), name, args(params));
export const commands = {
    async list (_params, ctx) {
        const { rows, summary } = await snapshot(ctx, true);
        await showWidget(ctx, summary, false);
        return {
            rows,
            summary
        };
    },
    async widget (_params, ctx) {
        let summary;
        try {
            summary = (await snapshot(ctx, false)).summary;
        } catch  {}
        await showWidget(ctx, summary, true);
    },
    async shoot (params) {
        const tab = args(params).tab;
        const shot = await shoot(await mustFind(params), typeof tab === "string" ? tab : undefined);
        return {
            at: shot.at,
            tabId: shot.tabId,
            data: shot.jpeg.toString("base64")
        };
    },
    async close (params, ctx) {
        await closeBrowser(await mustFind(params));
        await changed(ctx);
        return {
            ok: true
        };
    },
    async follow (params) {
        await followWindow(await mustFind(params));
        return {
            ok: true
        };
    },
    async front (params) {
        await front(await mustFind(params));
        return {
            ok: true
        };
    },
    async exitIp (params, ctx) {
        const f = await mustFind(params);
        if (!f.proxyServer) throw new Error("no proxy");
        const ip = await checkExitIp(f.proxyServer).catch(()=>undefined);
        if (!ip) throw new Error("exit-ip-unknown");
        rememberExitIp(ctx.cacheDir, f.id, ip);
        return {
            ip
        };
    },
    async reveal (params) {
        const f = await mustFind(params);
        if (f.origin.kind !== "capture") throw new Error("no capture dir");
        await reveal(f.origin.cap.dir);
        return {
            ok: true
        };
    },
    browser_list: tool("browser_list"),
    browser_screenshot: tool("browser_screenshot"),
    browser_launch: tool("browser_launch"),
    browser_cli: tool("browser_cli"),
    browser_close: tool("browser_close"),
    capture_query: tool("capture_query")
};
