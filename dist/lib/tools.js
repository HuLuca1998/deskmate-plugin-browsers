import { randomBytes } from "node:crypto";
import { cli, closeBrowser, restarted, sessionArgs, shoot } from "./actions.js";
import { CAPTURE_CMDS, captureArgv, queryCapture, trafficFile } from "./capture.js";
const obj = (props, required = [])=>({
        type: "object",
        properties: props,
        required,
        additionalProperties: false
    });
export const TOOL_SPECS = [
    {
        name: "browser_list",
        title: "列浏览器",
        description: "List every browser started with agent-browser on this machine (any agent, any terminal), plus capture-script browsers and orphans: id, session, headed/headless, proxy and exit IP, capture dir, open tabs.",
        inputSchema: obj({}),
        effect: "read"
    },
    {
        name: "browser_screenshot",
        title: "截一张",
        description: "Take one screenshot (JPEG) of a browser's current tab, or of a given tab id from browser_list. Does not touch the agent-browser session.",
        inputSchema: obj({
            id: {
                type: "string"
            },
            tab: {
                type: "string"
            }
        }, [
            "id"
        ]),
        effect: "read"
    },
    {
        name: "browser_launch",
        title: "起浏览器",
        description: "Start a new agent-browser session. Returns the session name to pass to browser_cli. Headed windows follow the window size (no fixed viewport) unless a viewport is given.",
        inputSchema: obj({
            label: {
                type: "string",
                description: "short name, letters/digits/-"
            },
            url: {
                type: "string"
            },
            headed: {
                type: "boolean"
            },
            viewport: {
                type: "array",
                items: {
                    type: "integer"
                },
                minItems: 2,
                maxItems: 2
            }
        }),
        effect: "outward"
    },
    {
        name: "browser_cli",
        title: "发 agent-browser 命令",
        description: 'Run any agent-browser command in a session, e.g. args ["snapshot","-i"], ["click","@e1"], ["fill","@e2","text"], ["get","url"]. Do not pass --session; it is added. For a running session its launch flags (--headed, --proxy, --user-agent) are re-added automatically, so the browser is not restarted. Blocked: close --all, install, upgrade, chat, dashboard, auth save --password.',
        inputSchema: obj({
            session: {
                type: "string"
            },
            args: {
                type: "array",
                items: {
                    type: "string"
                },
                minItems: 1
            }
        }, [
            "session",
            "args"
        ]),
        effect: "outward"
    },
    {
        name: "browser_close",
        title: "关浏览器",
        description: "Close one browser by id from browser_list. Closing a browser someone else started interrupts them; say so to the owner.",
        inputSchema: obj({
            id: {
                type: "string"
            }
        }, [
            "id"
        ]),
        effect: "local"
    },
    {
        name: "capture_query",
        title: "查抓包",
        description: "Read what a capture browser recorded (mitmproxy traffic.mitm, readable while still recording). batch: a capture browser id from browser_list (cap:<name>) or a batch directory path. cmd: hosts = request count per host; api = non-static requests grouped by method+host+path with status codes; timeline = one line per request (time, method, url, status, bytes); show = full request/response headers and bodies for requests whose path matches `path`; grep = search urls and bodies for regex `grep`; ws = WebSocket connections and first n messages. Nothing is redacted. Narrow with host (regex), path (regex), n (rows), max (body chars).",
        inputSchema: obj({
            batch: {
                type: "string"
            },
            cmd: {
                type: "string",
                enum: [
                    ...CAPTURE_CMDS
                ]
            },
            host: {
                type: "string"
            },
            path: {
                type: "string"
            },
            grep: {
                type: "string"
            },
            n: {
                type: "integer",
                minimum: 1,
                maximum: 500
            },
            max: {
                type: "integer",
                minimum: 100,
                maximum: 200000
            }
        }, [
            "batch",
            "cmd"
        ]),
        effect: "read"
    }
];
const SESSION = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const BLOCKED_FIRST = new Set([
    "install",
    "upgrade",
    "chat",
    "dashboard",
    "session"
]);
export function blocked(args) {
    const first = args[0] ?? "";
    if (BLOCKED_FIRST.has(first)) return `"${first}" is not allowed here`;
    if (args.some((a)=>a === "--session" || a.startsWith("--session="))) return "do not pass --session";
    if (first === "close" && args.includes("--all")) return "close --all is not allowed";
    if (first === "auth" && args.includes("--password")) return "saving passwords is not allowed";
    return undefined;
}
function rowText(r) {
    const who = r.origin.kind === "agent-browser" ? `session ${r.origin.session}${r.origin.launchedBy ? ` (${r.origin.launchedBy})` : " (cli)"}` : r.origin.kind === "capture" ? `capture batch ${r.origin.batch}` : "orphan (daemon gone)";
    const lines = [
        `- ${r.id}: ${who}, ${r.mode}, ${r.memoryMb} MB${r.pid ? `, pid ${r.pid}` : ""}`
    ];
    if (r.proxy) lines.push(`  proxy ${r.proxy.upstream ?? r.proxy.server}${r.proxy.exitIp ? `, exit IP ${r.proxy.exitIp}` : ""}`);
    if (r.capture) lines.push(`  capture dir ${r.capture.dir} (${r.capture.bytes} bytes)`);
    for (const t of r.tabs ?? [])lines.push(`  tab ${t.id}${t.active ? " (active)" : ""}: ${t.title} — ${t.url}`);
    if (!r.debug) lines.push("  no debug port: tabs and screenshots unavailable");
    return lines.join("\n");
}
const text = (t, isError = false)=>({
        content: [
            {
                type: "text",
                text: t
            }
        ],
        ...isError ? {
            isError
        } : {}
    });
const str = (v)=>typeof v === "string" ? v : undefined;
export async function callTool(d, name, a) {
    try {
        return await runTool(d, name, a);
    } catch (err) {
        return text(err instanceof Error ? err.message : String(err), true);
    }
}
async function runTool(d, name, a) {
    switch(name){
        case "browser_list":
            {
                const rows = await d.list(true);
                return text(rows.length ? rows.map(rowText).join("\n") : "No agent-browser browsers are running.");
            }
        case "browser_screenshot":
            {
                const id = str(a.id);
                if (!id) return text("id is required", true);
                const f = await d.find(id);
                if (!f) return text(`No browser ${id}`, true);
                const shot = await shoot(f, str(a.tab));
                return {
                    content: [
                        {
                            type: "image",
                            data: shot.jpeg.toString("base64"),
                            mimeType: "image/jpeg"
                        }
                    ]
                };
            }
        case "browser_launch":
            {
                const label = (str(a.label) ?? "b").replace(/[^A-Za-z0-9-]/g, "").slice(0, 24) || "b";
                const session = `dm-${label}-${randomBytes(2).toString("hex")}`;
                const url = str(a.url) ?? "about:blank";
                await cli([
                    "--session",
                    session,
                    ...a.headed === true ? [
                        "--headed"
                    ] : [],
                    "open",
                    url
                ], 60_000, d.signal);
                d.launched(session);
                const vp = Array.isArray(a.viewport) ? a.viewport.map(Number) : undefined;
                if (vp && vp.length === 2 && vp.every((n)=>Number.isInteger(n) && n > 0 && n < 10000)) await cli([
                    "--session",
                    session,
                    "set",
                    "viewport",
                    String(vp[0]),
                    String(vp[1])
                ], 30_000, d.signal);
                else if (a.headed === true) await cli([
                    "--session",
                    session,
                    "set",
                    "viewport",
                    "0",
                    "0"
                ], 30_000, d.signal);
                await d.changed();
                return text(`Started session ${session}. Use browser_cli with session "${session}".`);
            }
        case "browser_cli":
            {
                const session = str(a.session);
                const args = Array.isArray(a.args) && a.args.every((x)=>typeof x === "string") ? a.args : undefined;
                if (!session || !SESSION.test(session) || !args?.length) return text("session and args are required", true);
                const why = blocked(args);
                if (why) return text(why, true);
                const f = await d.find(session);
                const out = await cli([
                    "--session",
                    session,
                    ...f ? sessionArgs(f, args) : args
                ], 60_000, d.signal);
                const warn = f && await restarted(f) ? "\n[warning] agent-browser restarted this browser; page state was lost." : "";
                if (!f || args[0] === "close") await d.changed();
                return text((out.trim() || "ok") + warn);
            }
        case "browser_close":
            {
                const id = str(a.id);
                if (!id) return text("id is required", true);
                const f = await d.find(id);
                if (!f) return text(`No browser ${id}`, true);
                await closeBrowser(f);
                await d.changed();
                return text(`Closed ${id}.`);
            }
        case "capture_query":
            {
                const batch = str(a.batch);
                if (!batch) return text("batch is required", true);
                let dir = batch;
                if (!batch.includes("/")) {
                    const row = (await d.list(false)).find((r)=>r.id === batch);
                    if (!row?.capture) return text(`No capture browser ${batch}; pass the batch directory instead`, true);
                    dir = row.capture.dir;
                }
                const file = trafficFile(dir);
                if (!file) return text(`No traffic.mitm in ${dir}`, true);
                const argv = captureArgv({
                    cmd: str(a.cmd),
                    host: str(a.host),
                    path: str(a.path),
                    grep: str(a.grep),
                    n: typeof a.n === "number" ? a.n : undefined,
                    max: typeof a.max === "number" ? a.max : undefined
                });
                if (typeof argv === "string") return text(argv, true);
                return text((await queryCapture(file, argv, d.signal)).trimEnd() || "(empty)");
            }
    }
    return text(`Unknown tool ${name}`, true);
}
