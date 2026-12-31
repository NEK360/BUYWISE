#!/usr/bin/env python3
# Usage: python3 scripts/mcp-asgi-auth-check.py <path-to-ru-marketplace-mcp-checkout>
# Exercises the PR #36 StaticBearerAuthASGIMiddleware (401 missing/wrong bearer, 403 tenant mismatch, pass-through when valid).
import ast, asyncio, json, secrets, sys
root = sys.argv[1] if len(sys.argv) > 1 else "."
src = open(root + "/packages/mcp-core/src/mcp_core/runtime.py", encoding="utf-8").read()
tree = ast.parse(src)
cls = next(n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == "StaticBearerAuthASGIMiddleware")
ns = {"json": json, "secrets": secrets}
exec(compile(ast.Module(body=[cls], type_ignores=[]), "runtime.py", "exec"), ns)
Mw = ns["StaticBearerAuthASGIMiddleware"]

async def inner(scope, receive, send):
    await send({"type": "http.response.start", "status": 200, "headers": []})
    await send({"type": "http.response.body", "body": b"ok"})

async def call(headers):
    scope = {"type": "http", "headers": [(k.encode(), v.encode()) for k, v in headers]}
    out = {}
    async def send(msg):
        if msg["type"] == "http.response.start":
            out["status"] = msg["status"]; out["headers"] = dict(msg["headers"])
        else:
            out["body"] = msg["body"]
    async def receive(): return {"type": "http.request", "body": b"", "more_body": False}
    await Mw(inner, token="TOKEN-XYZ", tenant_id="tenant-a")(scope, receive, send)
    return out

async def main():
    cases = {
        "missing bearer -> 401": ([], 401),
        "wrong bearer -> 401": ([("authorization", "Bearer nope"), ("x-mcp-tenant", "tenant-a")], 401),
        "right bearer, wrong tenant -> 403": ([("authorization", "Bearer TOKEN-XYZ"), ("x-mcp-tenant", "tenant-b")], 403),
        "right bearer + tenant -> passes to app (200)": ([("authorization", "Bearer TOKEN-XYZ"), ("x-mcp-tenant", "tenant-a")], 200),
    }
    ok = True
    for name, (h, want) in cases.items():
        r = await call(h)
        good = r["status"] == want
        ok &= good
        extra = ""
        if want != 200:
            extra = " body=" + r["body"].decode()
            assert r["headers"][b"cache-control"] == b"no-store" and r["headers"][b"www-authenticate"] == b"Bearer"
        print(("PASS" if good else "FAIL"), name, "got", r["status"], extra)
    sys.exit(0 if ok else 1)
asyncio.run(main())
