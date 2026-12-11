import { randomBytes } from "node:crypto";
import { cli, closeBrowser, restarted, sessionArgs } from "./actions.js";
import { CAPTURE_CMDS, captureArgv, queryCapture, trafficFile } from "./capture.js";
const PROTOCOL = "2025-06-18";
const obj = (props, required = [])=>({
        type: "object",
        properties: props,
        required,
        additionalProperties: false
    });
export const TOOLS = [
    {
        name: "browser_list",
        description: "List every browser started with agent-browser on this machine (any agent, any terminal), plus capture-script browsers and orphans: id, session, headed/headless, proxy and exit IP, capture dir, open tabs.",
        inputSchema: obj({}),
        annotations: {
            readOnlyHint: true,
            openWorldHint: false
        }
    },
    {
        name: "browser_screenshot",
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
        annotations: {
            readOnlyHint: true,
            openWorldHint: false
        }
    },
    {
        name: "browser_launch",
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
        annotations: {
            readOnlyHint: false,
            destructiveHint: false,
            openWorldHint: true
        }
    },
    {
        name: "browser_cli",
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
        annotations: {
            readOnlyHint: false,
            destructiveHint: false,
            openWorldHint: true
        }
    },
    {
        name: "browser_close",
        description: "Close one browser by id from browser_list. Closing a browser someone else started interrupts them; say so to the owner.",
        inputSchema: obj({
            id: {
                type: "string"
            }
        }, [
            "id"
        ]),
        annotations: {
            readOnlyHint: false,
            destructiveHint: true,
            openWorldHint: false
        }
    },
    {
        name: "capture_query",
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
        annotations: {
            readOnlyHint: true,
            openWorldHint: false
        }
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
export function rowText(r) {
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
export async function callTool(hub, name, a) {
    switch(name){
        case "browser_list":
            {
                await hub.refreshWithTabs();
                return text(hub.rows.length ? hub.rows.map(rowText).join("\n") : "No agent-browser browsers are running.");
            }
        case "browser_screenshot":
            {
                const id = str(a.id);
                if (!id) return text("id is required", true);
                if (!hub.find(id)) await hub.refresh();
                const shot = await hub.shoot(id, str(a.tab));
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
                ]);
                const vp = Array.isArray(a.viewport) ? a.viewport.map(Number) : undefined;
                if (vp && vp.length === 2 && vp.every((n)=>Number.isInteger(n) && n > 0 && n < 10000)) await cli([
                    "--session",
                    session,
                    "set",
                    "viewport",
                    String(vp[0]),
                    String(vp[1])
                ]);
                else if (a.headed === true) await cli([
                    "--session",
                    session,
                    "set",
                    "viewport",
                    "0",
                    "0"
                ]);
                hub.markLaunched(session, "Deskmate");
                await hub.refresh();
                return text(`Started session ${session}. Use browser_cli with session "${session}".`);
            }
        case "browser_cli":
            {
                const session = str(a.session);
                const args = Array.isArray(a.args) && a.args.every((x)=>typeof x === "string") ? a.args : undefined;
                if (!session || !SESSION.test(session) || !args?.length) return text("session and args are required", true);
                const why = blocked(args);
                if (why) return text(why, true);
                if (!hub.find(session)) await hub.refresh();
                const f = hub.find(session);
                const out = await cli([
                    "--session",
                    session,
                    ...f ? sessionArgs(f, args) : args
                ]);
                const warn = f && await restarted(f) ? "\n[warning] agent-browser restarted this browser; page state was lost." : "";
                return text((out.trim() || "ok") + warn);
            }
        case "browser_close":
            {
                const id = str(a.id);
                if (!id) return text("id is required", true);
                await hub.refresh();
                const f = hub.find(id);
                if (!f) return text(`No browser ${id}`, true);
                await closeBrowser(f);
                await hub.refresh();
                return text(`Closed ${id}.`);
            }
        case "capture_query":
            {
                const batch = str(a.batch);
                if (!batch) return text("batch is required", true);
                let dir = batch;
                if (!batch.includes("/")) {
                    await hub.refresh();
                    const row = hub.row(batch);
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
                try {
                    return text((await queryCapture(file, argv)).trimEnd() || "(empty)");
                } catch (e) {
                    return text(e instanceof Error ? e.message : String(e), true);
                }
            }
    }
    return text(`Unknown tool ${name}`, true);
}
export async function handle(hub, msg) {
    const id = msg.id;
    if (id === undefined || id === null) return undefined;
    const reply = (result)=>({
            jsonrpc: "2.0",
            id,
            result
        });
    const params = msg.params ?? {};
    switch(msg.method){
        case "initialize":
            return reply({
                protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : PROTOCOL,
                capabilities: {
                    tools: {}
                },
                serverInfo: {
                    name: "deskmate-browsers",
                    version: "0.1.0"
                }
            });
        case "ping":
            return reply({});
        case "tools/list":
            return reply({
                tools: TOOLS
            });
        case "tools/call":
            {
                const name = str(params.name) ?? "";
                const args = params.arguments ?? {};
                try {
                    return reply(await callTool(hub, name, typeof args === "object" && args ? args : {}));
                } catch (err) {
                    return reply(text(err instanceof Error ? err.message : String(err), true));
                }
            }
    }
    return {
        jsonrpc: "2.0",
        id,
        error: {
            code: -32601,
            message: "method not found"
        }
    };
}
