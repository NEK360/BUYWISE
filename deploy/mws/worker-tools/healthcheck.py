#!/usr/bin/env python3
"""Readiness probe for the existing BUYWISE Browser Worker container."""

from __future__ import annotations

import json
import os
import socket
import sys
import urllib.error
import urllib.request

PORT = int(os.environ.get("PORT", "10000"))
CDP_PORT = int(os.environ.get("CHROME_CDP_PORT", "9222"))
MCP_PORT = int(os.environ.get("MCP_HTTP_PORT", "8000"))


def fail(reason: str) -> "NoReturn":
    # Never include environment values, request headers, or response bodies.
    print(f"BUYWISE Worker readiness failed: {reason}", file=sys.stderr)
    raise SystemExit(1)


def proc_entries() -> list[tuple[int, str, str, int]]:
    entries: list[tuple[int, str, str, int]] = []
    for item in os.listdir("/proc"):
        if not item.isdigit():
            continue
        pid = int(item)
        try:
            with open(f"/proc/{pid}/comm", encoding="utf-8") as handle:
                comm = handle.read().strip().lower()
            with open(f"/proc/{pid}/cmdline", "rb") as handle:
                argv = handle.read().replace(b"\0", b" ").decode("utf-8", "replace").strip()
            with open(f"/proc/{pid}/status", encoding="utf-8") as handle:
                status = handle.read()
            uid_line = next(line for line in status.splitlines() if line.startswith("Uid:"))
            uid = int(uid_line.split()[1])
            entries.append((pid, comm, argv.lower(), uid))
        except (OSError, StopIteration, ValueError):
            continue
    return entries


def has_process(entries: list[tuple[int, str, str, int]], predicate) -> bool:
    return any(predicate(comm, argv) for _, comm, argv, _ in entries)


def check_listener(port: int, name: str) -> None:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=1.5):
            return
    except OSError:
        fail(f"{name} listener is unavailable")


def main() -> None:
    request = urllib.request.Request(
        f"http://127.0.0.1:{PORT}/healthz",
        headers={"Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=2) as response:
            payload = json.loads(response.read(4096))
            if response.status != 200 or payload.get("service") != "buywise-browser-worker":
                fail("Worker HTTP health endpoint returned an unexpected response")
    except (OSError, ValueError, urllib.error.URLError):
        fail("Worker HTTP health endpoint is unavailable")

    check_listener(MCP_PORT, "MCP HTTP")
    entries = proc_entries()

    chrome = [
        entry for entry in entries
        if (entry[1].startswith("chromium") or "/chromium" in entry[2])
        and "--remote-debugging-port=" in entry[2]
    ]
    if not chrome:
        fail("headed Chromium with CDP arguments is not running")
    chrome_args = chrome[0][2]
    if "--remote-debugging-address=127.0.0.1" not in chrome_args or "--headless" in chrome_args:
        fail("Chromium is not configured as headed and loopback-only")
    if chrome[0][3] == 0:
        fail("Chromium is running as root instead of the isolated browser UID")

    if not has_process(entries, lambda comm, argv: comm == "xvfb" or "/xvfb " in argv):
        fail("Xvfb is not running")
    if not has_process(entries, lambda comm, argv: "x11vnc" in comm or "x11vnc" in argv):
        fail("x11vnc is not running")
    if not has_process(entries, lambda comm, argv: "websockify" in comm or "websockify" in argv):
        fail("websockify is not running")
    if not has_process(entries, lambda comm, argv: "compare-mcp" in comm or "compare-mcp" in argv):
        fail("the existing compare-mcp server process is not running")
    if has_process(entries, lambda comm, argv: "apps/api/dist/index.js" in argv):
        fail("Node API unexpectedly started inside Worker-only mode")

    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{CDP_PORT}/json/version", timeout=2) as response:
            version = json.loads(response.read(8192))
        websocket = version.get("webSocketDebuggerUrl", "")
        if not websocket.startswith(f"ws://127.0.0.1:{CDP_PORT}/"):
            fail("CDP websocket endpoint is not loopback-only")
    except (OSError, ValueError, urllib.error.URLError):
        fail("Chromium CDP endpoint is not ready")


if __name__ == "__main__":
    main()
