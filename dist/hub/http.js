import { timingSafeEqual } from "node:crypto";
import http from "node:http";
import { checkExitIp, closeBrowser, followWindow, front, reveal } from "./actions.js";
const ALLOWED = new Set([
    "deskmate-plugin://browsers",
    "null",
    ...(process.env.BROWSERS_ALLOW_ORIGIN ?? "").split(",").filter(Boolean)
]);
export function originOk(origin) {
    return origin !== undefined && ALLOWED.has(origin);
}
export function hostOk(host, port) {
    return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}
function send(res, origin, status, body, type = "application/json") {
    res.writeHead(status, {
        "Access-Control-Allow-Origin": origin,
        Vary: "Origin",
        "Cache-Control": "no-store",
        "Content-Type": type
    });
    res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
const ACTIONS = {
    shot: true,
    close: true,
    follow: true,
    front: true,
    "exit-ip": true,
    reveal: true
};
export function createServer(hub, token) {
    const expected = Buffer.from(`Bearer ${token}`);
    const server = http.createServer((req, res)=>{
        const address = server.address();
        const origin = req.headers.origin;
        if (!address || typeof address === "string" || !hostOk(req.headers.host, address.port) || !originOk(origin)) {
            res.writeHead(403).end();
            return;
        }
        const o = origin;
        if (req.method === "OPTIONS") {
            res.writeHead(204, {
                "Access-Control-Allow-Origin": o,
                "Access-Control-Allow-Methods": "GET, POST",
                "Access-Control-Allow-Headers": "Authorization, Content-Type",
                Vary: "Origin",
                "Access-Control-Max-Age": "600",
                "Access-Control-Allow-Private-Network": "true"
            });
            res.end();
            return;
        }
        const url = new URL(req.url ?? "/", `http://127.0.0.1:${address.port}`);
        const eventToken = req.method === "GET" && url.pathname === "/api/events" ? url.searchParams.get("token") : null;
        const authorization = Buffer.from(req.headers.authorization ?? (eventToken ? `Bearer ${eventToken}` : ""));
        if (authorization.length !== expected.length || !timingSafeEqual(authorization, expected)) {
            send(res, o, 401, {
                error: "unauthorized"
            });
            return;
        }
        void route(hub, req, res, url, o).catch((err)=>send(res, o, 500, {
                error: err instanceof Error ? err.message : String(err)
            }));
    });
    return server;
}
async function route(hub, req, res, url, o) {
    const p = url.pathname;
    if (req.method === "GET" && p === "/api/events") return events(hub, req, res, url, o);
    if (req.method === "GET" && p === "/api/browsers") {
        if (!hub.rows.length) await hub.refresh();
        return send(res, o, 200, {
            rows: hub.rows,
            summary: hub.summary()
        });
    }
    const m = /^\/api\/browsers\/([^/]+)\/([a-z-]+)$/.exec(p);
    if (!m) return send(res, o, 404, {
        error: "not found"
    });
    const id = decodeURIComponent(m[1] ?? "");
    const action = m[2] ?? "";
    if (req.method === "GET" && action === "shot") {
        const shot = hub.shot(id);
        return shot ? send(res, o, 200, shot.jpeg, "image/jpeg") : send(res, o, 404, {
            error: "no shot"
        });
    }
    if (req.method !== "POST" || !ACTIONS[action]) return send(res, o, 404, {
        error: "not found"
    });
    const f = hub.find(id);
    const row = hub.row(id);
    if (!f || !row) return send(res, o, 404, {
        error: "gone"
    });
    switch(action){
        case "shot":
            {
                const tab = url.searchParams.get("tab") ?? undefined;
                const shot = await hub.shoot(id, tab);
                return send(res, o, 200, {
                    at: shot.at,
                    tabId: shot.tabId,
                    bytes: shot.jpeg.length
                });
            }
        case "close":
            await closeBrowser(f);
            await hub.refresh();
            return send(res, o, 200, {
                ok: true
            });
        case "follow":
            await followWindow(f);
            return send(res, o, 200, {
                ok: true
            });
        case "front":
            await front(f);
            return send(res, o, 200, {
                ok: true
            });
        case "exit-ip":
            {
                if (!f.proxyServer) return send(res, o, 400, {
                    error: "no proxy"
                });
                const ip = await checkExitIp(f.proxyServer).catch(()=>undefined);
                if (!ip) return send(res, o, 502, {
                    error: "exit-ip-unknown"
                });
                hub.setExitIp(id, ip);
                await hub.refresh();
                return send(res, o, 200, {
                    ip
                });
            }
        case "reveal":
            {
                const dir = row.capture?.dir;
                if (!dir) return send(res, o, 400, {
                    error: "no capture dir"
                });
                await reveal(dir);
                return send(res, o, 200, {
                    ok: true
                });
            }
    }
}
function events(hub, req, res, url, o) {
    res.writeHead(200, {
        "Access-Control-Allow-Origin": o,
        Vary: "Origin",
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        Connection: "keep-alive"
    });
    res.write("retry: 3000\n\n");
    const push = ()=>res.write(`event: changed\ndata: ${JSON.stringify(hub.summary())}\n\n`);
    const off = hub.onChange(push);
    const closePage = url.searchParams.get("who") === "page" ? hub.pageOpened() : undefined;
    const ping = setInterval(()=>res.write(": ping\n\n"), 25_000);
    push();
    req.on("close", ()=>{
        off();
        closePage?.();
        clearInterval(ping);
    });
}
