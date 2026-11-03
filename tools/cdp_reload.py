#!/usr/bin/env python3
"""Hot-reload the unpacked Orcanos extension + Gmail tabs in a running Chrome.

Talks to Chrome's DevTools port (started by run.sh with --remote-debugging-port).
Stdlib only (no websocket package needed).

  python3 tools/cdp_reload.py <extension_dir> [port]

Exit codes: 0 reloaded, 2 Chrome/DevTools not reachable, 1 other failure.
"""
import base64, hashlib, json, os, socket, struct, sys, time, urllib.parse, urllib.request


def ext_id_from_path(path):
    # Chrome derives an unpacked extension's ID from the SHA-256 of its absolute path.
    digest = hashlib.sha256(path.encode()).hexdigest()[:32]
    return "".join(chr(ord("a") + int(c, 16)) for c in digest)


def http(port, path, method="GET"):
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", method=method)
    with urllib.request.urlopen(req, timeout=3) as r:
        body = r.read()
    try:
        return json.loads(body)
    except ValueError:  # e.g. /json/close answers with plain text
        return body.decode(errors="replace")


class WS:
    """Just enough of RFC 6455 for CDP request/response."""

    def __init__(self, url):
        u = urllib.parse.urlparse(url)
        self.sock = socket.create_connection((u.hostname, u.port), timeout=10)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall(
            f"GET {u.path} HTTP/1.1\r\nHost: {u.hostname}:{u.port}\r\n"
            f"Upgrade: websocket\r\nConnection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
        resp = b""
        while b"\r\n\r\n" not in resp:
            chunk = self.sock.recv(1024)
            if not chunk:
                raise ConnectionError("websocket handshake failed")
            resp += chunk
        if b" 101 " not in resp.split(b"\r\n", 1)[0]:
            raise ConnectionError(resp.split(b"\r\n", 1)[0].decode())
        self.buf = resp.split(b"\r\n\r\n", 1)[1]
        self.next_id = 0

    def _read(self, n):
        while len(self.buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError("websocket closed")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def _recv_msg(self):
        data = b""
        while True:
            b0, b1 = self._read(2)
            n = b1 & 0x7F
            if n == 126:
                n = struct.unpack(">H", self._read(2))[0]
            elif n == 127:
                n = struct.unpack(">Q", self._read(8))[0]
            data += self._read(n)
            if b0 & 0x80:  # FIN
                return data

    def call(self, method, params=None):
        self.next_id += 1
        payload = json.dumps({"id": self.next_id, "method": method, "params": params or {}}).encode()
        mask = os.urandom(4)
        n = len(payload)
        hdr = bytes([0x81]) + (bytes([0x80 | n]) if n < 126 else
                               bytes([0x80 | 126]) + struct.pack(">H", n) if n < 65536 else
                               bytes([0x80 | 127]) + struct.pack(">Q", n))
        self.sock.sendall(hdr + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(payload)))
        while True:
            msg = json.loads(self._recv_msg())
            if msg.get("id") == self.next_id:
                if "error" in msg:
                    raise RuntimeError(msg["error"].get("message"))
                return msg.get("result", {})

    def close(self):
        self.sock.close()


def main():
    ext_dir = os.path.realpath(sys.argv[1])
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 9222
    ext_id = ext_id_from_path(ext_dir)

    try:
        targets = http(port, "/json/list")
    except OSError:
        return 2

    # chrome://extensions exposes chrome.developerPrivate, which can reload any
    # extension even while its service worker is asleep.
    ext_page = next((t for t in targets if t["type"] == "page"
                     and t["url"].startswith("chrome://extensions")), None)
    opened = False
    if not ext_page:
        ext_page = http(port, "/json/new?chrome://extensions/", method="PUT")
        opened = True
        time.sleep(1)

    ws = WS(ext_page["webSocketDebuggerUrl"])
    try:
        res = ws.call("Runtime.evaluate", {
            "expression": f"""(async () => {{
                const all = await chrome.developerPrivate.getExtensionsInfo();
                const ext = all.find(e => e.id === {json.dumps(ext_id)});
                if (!ext) return "NOT_LOADED";
                await chrome.developerPrivate.reload(ext.id, {{failQuietly: false}});
                return ext.name;
            }})()""",
            "awaitPromise": True, "returnByValue": True})
    finally:
        ws.close()
    if "exceptionDetails" in res:
        print("[ERROR] reload failed:", res["exceptionDetails"].get("exception", {}).get("description"))
        return 1
    value = res["result"].get("value")
    if value == "NOT_LOADED":
        print(f"[ERROR] extension {ext_id} ({ext_dir}) is not loaded in this Chrome")
        return 1
    with open(os.path.join(ext_dir, "manifest.json")) as f:
        version = json.load(f).get("version")
    print(f"Reloaded extension: {value} v{version} ({ext_id})")
    if opened:
        http(port, f"/json/close/{ext_page['id']}")

    # Content scripts only re-inject on navigation, so hard-refresh Gmail tabs.
    time.sleep(1)
    gmail = [t for t in http(port, "/json/list")
             if t["type"] == "page" and t["url"].startswith("https://mail.google.com/")]
    for t in gmail:
        ws = WS(t["webSocketDebuggerUrl"])
        try:
            ws.call("Page.reload", {"ignoreCache": True})
        finally:
            ws.close()
    print(f"Hard-refreshed {len(gmail)} Gmail tab(s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
