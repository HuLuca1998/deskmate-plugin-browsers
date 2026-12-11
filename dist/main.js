import { setTimeout as delay } from "node:timers/promises";
import { hubDir, readHubAccess } from "./hub/connection.js";
import { readSummary, widgetView } from "./widget.js";
export async function activate(ctx) {
    const dir = hubDir(process.env, ctx.cacheDir);
    ctx.handle("browsers.hubAccess", ()=>readHubAccess(dir));
    let last = "";
    const show = (view)=>{
        const key = JSON.stringify(view);
        if (key === last) return;
        last = key;
        void ctx.widgets.update("browsers", view).catch(()=>{});
    };
    show(widgetView(undefined));
    const controller = new AbortController();
    ctx.onDispose(()=>controller.abort());
    void watchWidget(dir, controller.signal, show);
}
async function watchWidget(dir, signal, show) {
    while(!signal.aborted){
        try {
            const access = readHubAccess(dir);
            if (!access) throw new Error("Hub unavailable");
            const { port, token } = access;
            const response = await fetch(`http://127.0.0.1:${port}/api/events?who=widget`, {
                headers: {
                    Origin: "null",
                    Authorization: `Bearer ${token}`
                },
                redirect: "error",
                signal
            });
            if (!response.ok || !response.body) {
                await response.body?.cancel();
                throw new Error("Hub unavailable");
            }
            await readWidgetEvents(response.body, show);
        } catch  {}
        if (signal.aborted) return;
        show(widgetView(undefined));
        await delay(3000, undefined, {
            signal
        }).catch(()=>{});
    }
}
export async function readWidgetEvents(body, show) {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    try {
        for(;;){
            const { value, done } = await reader.read();
            if (done) return;
            const lines = (pending + decoder.decode(value, {
                stream: true
            })).split("\n");
            pending = lines.pop() ?? "";
            for (const line of lines){
                if (!line.startsWith("data: ")) continue;
                try {
                    const summary = readSummary(JSON.parse(line.slice(6)));
                    if (summary) show(widgetView(summary));
                } catch  {}
            }
        }
    } finally{
        reader.releaseLock();
    }
}
