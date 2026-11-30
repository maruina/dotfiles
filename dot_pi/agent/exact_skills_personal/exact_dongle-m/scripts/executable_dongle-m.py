#!/usr/bin/env python3
"""Sonoff Dongle-M Zigbee coordinator client over its WebSocket API.

The API is undocumented by Sonoff; the protocol was decoded from the
dashboard frontend. Requires the `websocket-client` package on the system
python (`uv pip install --system websocket-client`). The dashboard password
is fetched at runtime from 1Password (item `Sonoff Dongle-M`, field
`password`); it is never written to disk or echoed.

Commands: info (read-only), backup (download device config), identify
(flash the LED), reboot (--yes required).
"""
import argparse
import hashlib
import json
import secrets
import string
import subprocess
import sys
import time

try:
    import websocket
except ImportError:
    sys.exit("websocket-client missing: uv pip install --system websocket-client")

HOST = "172.16.0.8"
WS_PATH = "/api/ws"
ITEM = "Sonoff Dongle-M"


def _op_field(field, reveal=False):
    cmd = ["op", "item", "get", ITEM, "--fields", field]
    if reveal:
        cmd.append("--reveal")
    out = subprocess.run(cmd, capture_output=True, text=True)
    if out.returncode != 0:
        sys.exit(f"1Password fetch failed ({field}): {out.stderr.strip()}")
    value = out.stdout.strip()
    if not value:
        sys.exit(f"1Password returned an empty {field}")
    return value


def get_credentials():
    return _op_field("username"), _op_field("password", reveal=True)


class Device:
    def __init__(self):
        self.ws = websocket.create_connection(f"ws://{HOST}{WS_PATH}", timeout=10)
        self.auth_params = None
        self.broadcasts = {}
        self._drain_until_auth()

    def _recv(self, timeout=10):
        self.ws.settimeout(timeout)
        m = json.loads(self.ws.recv())
        self.broadcasts[m.get("method", "?")] = m.get("data", {})
        return m

    def _drain_until_auth(self):
        deadline = time.time() + 8
        while time.time() < deadline and self.auth_params is None:
            try:
                m = self._recv()
            except Exception:
                break
            if m.get("method") == "Sys.AuthRequiredNotify":
                self.auth_params = m["data"]

    def _recv_until(self, seq, seconds=6):
        """Collect messages until the Rsp matching seq arrives (or timeout)."""
        collected = []
        deadline = time.time() + seconds
        while time.time() < deadline:
            try:
                m = self._recv()
            except websocket.WebSocketTimeoutException:
                break
            except Exception:
                break
            collected.append(m)
            if m.get("seq") == seq and "Rsp" in str(m.get("method", "")):
                return m, collected
        return None, collected

    def login(self):
        if self.auth_params is None:
            self._drain_until_auth()
        a = self.auth_params
        if not a:
            sys.exit("no auth challenge received from the device")
        username, pw = get_credentials()
        cnonce = "".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(8))
        ha1 = hashlib.sha256(f"{username}:{a['realm']}:{pw}".encode()).hexdigest()
        ha2 = hashlib.sha256(b"dummy_method:dummy_uri").hexdigest()
        response = hashlib.sha256(
            f"{ha1}:{a['nonce']}:{cnonce}:{a['qop']}:{ha2}".encode()
        ).hexdigest()
        seq = int(time.time() * 1000)
        self.ws.send(json.dumps({
            "method": "Sys.SetLoginState",
            "seq": seq,
            "data": {
                "username": username, "realm": a["realm"], "nonce": a["nonce"],
                "cnonce": cnonce, "qop": a["qop"], "response": response,
                "algorithm": a["algorithm"],
            },
        }))
        rsp, collected = self._recv_until(seq, seconds=6)
        if rsp is None:
            sys.exit(f"login got no response; collected: {[m.get('method') for m in collected]}")
        error = rsp.get("error", rsp.get("data", {}).get("error", 0))
        if error != 0:
            sys.exit(f"login rejected: error {error} (check the 1Password username/password)")

    def call(self, method, data=None):
        seq = int(time.time() * 1000)
        self.ws.send(json.dumps({"method": method, "seq": seq, "data": data or {}}))
        rsp, collected = self._recv_until(seq, seconds=8)
        if rsp is None:
            sys.exit(f"{method}: no response; collected: {[m.get('method') for m in collected]}")
        error = rsp.get("error", rsp.get("data", {}).get("error", 0))
        if error != 0:
            sys.exit(f"{method} rejected: error {error}")
        return rsp

    def listen(self, seconds=5):
        deadline = time.time() + seconds
        try:
            while time.time() < deadline:
                self._recv(max(0.5, deadline - time.time()))
        except Exception:
            pass
        return self.broadcasts

    def close(self):
        self.ws.close()


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("command", choices=["info", "backup", "identify", "reboot"])
    ap.add_argument("--yes", action="store_true", help="confirm a mutation (reboot)")
    ap.add_argument("--seconds", type=int, default=10, help="identify flash duration")
    ap.add_argument("--out", default=".", help="backup output directory")
    args = ap.parse_args()

    if args.command == "reboot" and not args.yes:
        sys.exit("reboot is a mutation: rerun with --yes")

    dev = Device()
    dev.login()

    if args.command == "info":
        dev.login()
        facts = dev.listen(4)
        for k in ("Device.FirmwareInfoNotify", "Device.LanDevicesNotify",
                  "Device.InfoNotify", "Network.ConnectionStatusNotify"):
            if k in facts:
                print(k, "->", json.dumps(facts[k])[:400])
        if not facts:
            print("no broadcasts captured")
        sys.exit(0)

    if args.command == "backup":
        rsp = dev.call("Device.DownloadBackup")
        content = rsp.get("data", {}).get("content", "")
        if not content:
            sys.exit("backup rsp has no content")
        import base64
        raw = base64.b64decode(content)
        path = f"{args.out}/{time.strftime('%Y%m%d%H%M%S')}_Dongle-M_backup.enc"
        with open(path, "wb") as f:
            f.write(raw)
        print(f"backup saved: {path} ({len(raw)} bytes, encrypted; restore via dashboard UploadBackup)")
        sys.exit(0)

    if args.command == "identify":
        dev.call("Device.Identify", {"time": args.seconds})
        print(f"identify triggered ({args.seconds}s)")
        sys.exit(0)

    if args.command == "reboot":
        dev.call("Device.RebootDevice")
        print("reboot sent; the device returns in ~30-60s")
        sys.exit(0)


if __name__ == "__main__":
    main()
