import { hubToken } from "./auth.js";
import { hubDir, hubPort, publishHubPort } from "./connection.js";
import { createServer } from "./http.js";
import { Hub } from "./hub.js";
import { handle } from "./mcp.js";
const dir = hubDir();
const hub = new Hub(dir);
hub.watch();
void hub.refresh();
const port = hubPort();
const server = createServer(hub, hubToken(dir));
let clearPort;
server.on("listening", ()=>{
    const address = server.address();
    if (!address || typeof address === "string") return;
    try {
        clearPort = publishHubPort(dir, address.port);
    } catch (err) {
        process.stderr.write(`browsers hub port file: ${err}\n`);
        shutdown(1);
    }
});
function listen() {
    server.listen(port, "127.0.0.1");
}
server.on("error", (err)=>{
    if (err.code === "EADDRINUSE") setTimeout(listen, 10_000).unref();
    else process.stderr.write(`browsers hub http: ${err.message}\n`);
});
listen();
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk)=>{
    buffer += chunk;
    let nl = buffer.indexOf("\n");
    while(nl >= 0){
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) void receive(line);
        nl = buffer.indexOf("\n");
    }
});
process.stdin.on("end", ()=>shutdown());
async function receive(line) {
    let msg;
    try {
        msg = JSON.parse(line);
    } catch  {
        return;
    }
    if (typeof msg !== "object" || msg === null || Array.isArray(msg)) return;
    const out = await handle(hub, msg);
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
}
function shutdown(code = 0) {
    try {
        clearPort?.();
    } catch (err) {
        process.stderr.write(`browsers hub port file: ${err}\n`);
    }
    hub.stop();
    server.close();
    process.exit(code);
}
process.on("SIGTERM", ()=>shutdown());
process.on("SIGINT", ()=>shutdown());
