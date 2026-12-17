"""浏览器管家的抓包查询（Deskmate adr-029 §5 capture_query）：读抓包批次的 traffic.mitm，按子命令出文字。

    uvx --offline --from mitmproxy python capture.py <traffic.mitm> <子命令> [选项]

    hosts                        各域名的请求数
    api      [--host H]          非静态请求按「方法 域名 路径」归并：次数、状态码
    timeline [--host H] [--path RE] [--n K]
                                 逐条：时间 方法 地址 状态 请求/回复字节
    show     --path RE [--host H] [--n K]
                                 逐条全文：请求行、请求头、请求体、状态、回复头、回复体
    grep     --grep RE [--host H] [--n K]
                                 在地址、请求体、回复体里搜，打印命中处前后文
    ws       [--host H] [--n K]  WebSocket 连接，每条打前 K 条消息

不打码：用户 2026-12-11 定了「抓包的所有内容都可以给ai」。体太长的截到 --max 字节。
录制中的文件尾部可能不完整，读到哪算哪。
"""
import argparse
import collections
import datetime
import re
import sys

from mitmproxy import io

STATIC = re.compile(r"\.(m?js|css|png|jpe?g|gif|svg|webp|avif|woff2?|ttf|ico|mp[34]|webm|wasm|map)(\?|$)", re.I)


def load(path):
    flows = []
    with open(path, "rb") as f:
        try:
            for x in io.FlowReader(f).stream():
                if hasattr(x, "request"):
                    flows.append(x)
        except Exception:  # noqa: BLE001 录制中的文件尾部不完整
            pass
    return flows


def pick(flows, a):
    host = re.compile(a.host, re.I) if a.host else None
    path = re.compile(a.path, re.I) if a.path else None
    return [x for x in flows
            if (not host or host.search(x.request.pretty_host))
            and (not path or path.search(x.request.path))]


def when(x):
    return datetime.datetime.fromtimestamp(x.request.timestamp_start).strftime("%H:%M:%S")


def size(msg):
    return len(msg.raw_content or b"") if msg is not None else 0


def text(msg, limit):
    if msg is None:
        return "（没有）"
    raw = msg.raw_content or b""
    if not raw:
        return "（空）"
    try:
        t = msg.get_text(strict=False)
    except Exception:  # noqa: BLE001 解压失败
        t = None
    ctype = msg.headers.get("content-type", "")
    if t is None or ("\x00" in t[:2000]):
        return f"（二进制 {len(raw)} 字节，{ctype or '未知类型'}）"
    return t if len(t) <= limit else t[:limit] + f"\n…（共 {len(t)} 字符，截到 {limit}）"


def cmd_hosts(flows, a):
    c = collections.Counter(x.request.pretty_host for x in flows)
    for h, n in c.most_common():
        print(f"{n:6d}  {h}")


def cmd_api(flows, a):
    groups = collections.OrderedDict()
    for x in pick(flows, a):
        if STATIC.search(x.request.path.split("?")[0]):
            continue
        key = f"{x.request.method} {x.request.pretty_host}{x.request.path.split('?')[0]}"
        g = groups.setdefault(key, collections.Counter())
        g[x.response.status_code if x.response else "-"] += 1
    for key, st in groups.items():
        print(f"{sum(st.values()):5d}  {key}  " + " ".join(f"{s}×{n}" for s, n in st.items()))


def cmd_timeline(flows, a):
    for x in pick(flows, a)[: a.n]:
        st = x.response.status_code if x.response else "-"
        print(f"{when(x)} {x.request.method:6s} {x.request.pretty_url}  {st}  {size(x.request)}/{size(x.response)}")


def cmd_show(flows, a):
    hits = pick(flows, a)
    print(f"命中 {len(hits)} 条，显示前 {min(a.n, len(hits))} 条")
    for x in hits[: a.n]:
        q, r = x.request, x.response
        print(f"\n=== {when(x)} {q.method} {q.pretty_url}")
        for k, v in q.headers.items():
            print(f"  > {k}: {v}")
        print("  请求体:", text(q, a.max))
        if r is None:
            print("  （没有回复）")
            continue
        print(f"  < {r.status_code} {r.reason}")
        for k, v in r.headers.items():
            print(f"  < {k}: {v}")
        print("  回复体:", text(r, a.max))


def cmd_grep(flows, a):
    pat = re.compile(a.grep, re.I)
    shown = 0
    for x in pick(flows, a):
        for where, s in (("地址", x.request.pretty_url), ("请求体", text(x.request, 10**9)),
                         ("回复体", text(x.response, 10**9) if x.response else "")):
            for m in pat.finditer(s):
                lo, hi = max(0, m.start() - a.ctx), min(len(s), m.end() + a.ctx)
                print(f"{when(x)} {x.request.method} {x.request.pretty_url} [{where}] …{s[lo:hi]}…")
                shown += 1
                break
            if shown >= a.n:
                return
    if shown == 0:
        print("没有命中")


def cmd_ws(flows, a):
    found = 0
    for x in pick(flows, a):
        ws = getattr(x, "websocket", None)
        if not ws:
            continue
        found += 1
        print(f"\n=== {when(x)} {x.request.pretty_url}  共 {len(ws.messages)} 条消息")
        for m in ws.messages[: a.n]:
            side = "→" if m.from_client else "←"
            body = m.text if m.is_text else f"（二进制 {len(m.content)} 字节）"
            print(f"  {side} {body[: a.max]}")
    if not found:
        print("没有 WebSocket 连接")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("file")
    p.add_argument("cmd", choices=["hosts", "api", "timeline", "show", "grep", "ws"])
    p.add_argument("--host")
    p.add_argument("--path")
    p.add_argument("--grep")
    p.add_argument("--n", type=int, default=20)
    p.add_argument("--max", type=int, default=20000)
    p.add_argument("--ctx", type=int, default=160)
    a = p.parse_args()
    if a.cmd == "show" and not a.path:
        p.error("show 要给 --path")
    if a.cmd == "grep" and not a.grep:
        p.error("grep 要给 --grep")
    globals()["cmd_" + a.cmd](load(a.file), a)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
