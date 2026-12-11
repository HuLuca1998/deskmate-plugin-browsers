/**
 * hub 入口：Deskmate 按插件清单的 contributes.mcp 起它（keepAlive，插件开着就在）。
 * stdin/stdout 是 MCP；同时在 127.0.0.1 上给菜单页和组件开接口。本机已经有一个 hub 占着端口时，
 * 这个只管 MCP，隔一会儿再试端口（那个退了就接手）。stdin 关了就退出。
 */

import { createServer, PORT } from "./http.ts";
import { Hub } from "./hub.ts";
import { handle } from "./mcp.ts";

const hub = new Hub();
hub.watch();
void hub.refresh();

const server = createServer(hub);
function listen(): void {
  server.listen(PORT, "127.0.0.1");
}
server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") setTimeout(listen, 10_000).unref();
  else process.stderr.write(`browsers hub http: ${err.message}\n`);
});
listen();

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  buffer += chunk;
  let nl = buffer.indexOf("\n");
  while (nl >= 0) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (line) void receive(line);
    nl = buffer.indexOf("\n");
  }
});
process.stdin.on("end", () => shutdown());

async function receive(line: string): Promise<void> {
  let msg: unknown;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (typeof msg !== "object" || msg === null || Array.isArray(msg)) return;
  const out = await handle(hub, msg as Record<string, unknown>);
  if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
}

function shutdown(): void {
  hub.stop();
  server.close();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
