#!/usr/bin/env python3
"""Chat Tap mirror: show the BUSY Bar's back screen (the needs-you queue) large on your monitor.

Optional. Run it on a computer on the same network as the bar, then open the address it prints
(it opens the browser itself). Only Python 3's standard library is used.

    python3 tools/mirror.py --bar 192.168.1.50
    python3 tools/mirror.py --bar 192.168.1.50 --token <bar password>    (if the bar's API is locked)
    python3 tools/mirror.py --bar 127.0.0.1:8640                          (BUSY Bar Emulator)

How it works: the bar's own local API answers GET /api/screen?display=1 with the back screen
(display=0 is the front). A web page cannot ask the bar directly, because the bar does not allow
requests from other sites, so this script fetches the screen and passes it to the page. It asks
the bar at most twice a second however many tabs are open, and only while a page is watching.
Nothing leaves your network.
"""

import argparse
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MIN_GAP_S = 0.5  # never ask the bar more often than this

PAGE = """<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Chat Tap mirror</title>
<style>
  html, body { margin: 0; height: 100%; background: #000; color: #888; font: 13px system-ui, sans-serif; }
  body { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; }
  canvas { image-rendering: pixelated; width: min(96vw, calc(92vh * 2)); aspect-ratio: 2 / 1; }
  body.front canvas { width: min(96vw, calc(92vh * 4.5)); aspect-ratio: 72 / 16; }
  #note { min-height: 1.2em; }
  a { color: #aaa; }
</style></head>
<body>
<canvas id="screen" width="160" height="80"></canvas>
<div id="note">Connecting to the bar...</div>
<script>
// Back: 160x80, 4-bit grey, two pixels per byte (low nibble first). Front: 72x16, 3 bytes per pixel (B, G, R).
const front = new URLSearchParams(location.search).get("display") === "front";
if (front) document.body.classList.add("front");
const W = front ? 72 : 160, H = front ? 16 : 80;
const canvas = document.getElementById("screen");
canvas.width = W; canvas.height = H;
const ctx = canvas.getContext("2d");
const img = ctx.createImageData(W, H);
const note = document.getElementById("note");

function paint(bytes) {
  const d = img.data;
  for (let i = 0; i < W * H; i++) {
    let r, g, b;
    if (front) { b = bytes[i * 3]; g = bytes[i * 3 + 1]; r = bytes[i * 3 + 2]; }
    else { const v = (i & 1 ? bytes[i >> 1] >> 4 : bytes[i >> 1] & 15) * 17; r = g = b = v; }
    d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

async function tick() {
  try {
    const res = await fetch("/screen?display=" + (front ? 0 : 1), { cache: "no-store" });
    if (!res.ok) throw new Error(await res.text());
    const bytes = Uint8Array.from(atob((await res.text()).trim()), (c) => c.charCodeAt(0));
    if (bytes.length < (front ? W * H * 3 : W * H / 2)) throw new Error("unexpected screen size");
    paint(bytes);
    note.innerHTML = front ? '<a href="?">Back screen</a>' : '<a href="?display=front">Front screen</a>';
  } catch (e) {
    note.textContent = "Can't reach the bar: " + e.message;
  }
  setTimeout(tick, document.hidden ? 3000 : 1000);
}
tick();
</script>
</body></html>
"""


class BarScreen:
    """Fetches the screen from the bar, shared by all open pages, at most every MIN_GAP_S."""

    def __init__(self, bar: str, token: str | None):
        self.base = "http://" + bar + "/api/screen?display="
        self.token = token
        self.lock = threading.Lock()
        self.cache: dict[str, tuple[float, int, bytes]] = {}

    def get(self, display: str) -> tuple[int, bytes]:
        with self.lock:
            hit = self.cache.get(display)
            if hit and time.monotonic() - hit[0] < MIN_GAP_S:
                return hit[1], hit[2]
            req = urllib.request.Request(self.base + display)
            if self.token:
                req.add_header("X-API-Token", self.token)
            try:
                with urllib.request.urlopen(req, timeout=4) as res:
                    status, body = 200, res.read()
            except urllib.error.HTTPError as e:
                status, body = 502, ("the bar answered %d (is the password right?)" % e.code).encode()
            except (urllib.error.URLError, OSError) as e:
                status, body = 502, ("no answer (%s)" % getattr(e, "reason", e)).encode()
            self.cache[display] = (time.monotonic(), status, body)
            return status, body


def make_handler(screen: BarScreen, port: int):
    allowed_hosts = ("127.0.0.1:%d" % port, "localhost:%d" % port)

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            # Answer only to this computer's own address, so a web page can't reach it by DNS rebinding.
            if self.headers.get("Host", "") not in allowed_hosts:
                self.reply(403, "text/plain", b"forbidden")
            elif self.path == "/" or self.path.startswith("/?"):
                self.reply(200, "text/html; charset=utf-8", PAGE.encode())
            elif self.path in ("/screen?display=0", "/screen?display=1"):
                status, body = screen.get(self.path[-1])
                self.reply(status, "text/plain", body)
            else:
                self.reply(404, "text/plain", b"not found")

        def reply(self, status: int, kind: str, body: bytes):
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass  # quiet: one request a second would flood the terminal

    return Handler


def main():
    ap = argparse.ArgumentParser(description="Mirror the BUSY Bar's back screen (Chat Tap's queue) in a browser window.")
    ap.add_argument("--bar", required=True, help="the bar's address, e.g. 192.168.1.50 (or 127.0.0.1:8640 for the emulator)")
    ap.add_argument("--token", help="the bar's API password, if it is locked")
    ap.add_argument("--port", type=int, default=8642, help="local port for the page (default 8642)")
    ap.add_argument("--no-open", action="store_true", help="don't open the browser")
    args = ap.parse_args()

    bar = args.bar.removeprefix("http://").rstrip("/")
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(BarScreen(bar, args.token), args.port))
    url = "http://127.0.0.1:%d/" % args.port
    print("Chat Tap mirror: %s  (bar %s, Ctrl+C to stop)" % (url, bar))
    if not args.no_open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
