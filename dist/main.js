import { readSummary, widgetView } from "./widget.js";
const HUB = "http://127.0.0.1:47981";
export async function activate(ctx) {
    let last = "";
    const show = (view)=>{
        const key = JSON.stringify(view);
        if (key === last) return;
        last = key;
        void ctx.widgets.update("browsers", view).catch(()=>{});
    };
    show(widgetView(undefined));
    const es = new EventSource(`${HUB}/api/events?who=widget`);
    es.addEventListener("changed", (e)=>{
        try {
            show(widgetView(readSummary(JSON.parse(e.data))));
        } catch  {}
    });
    es.onerror = ()=>show(widgetView(undefined));
    ctx.onDispose?.(()=>es.close());
}
