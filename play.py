"""Local VCTdle preview with byte ranges so a large compilation can seek instantly."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
import sys
from urllib.parse import unquote, urlsplit
import webbrowser

ROOT = Path(__file__).resolve().parent
VIDEO = {".mp4", ".webm", ".mov"}
DEMO = "Most Iconic Clips in VCT History - havens8 (1080p).mp4"
PAGES = {
    "index.html", "prepare.html", "prepare.css", "prepare.js",
    "clip-checks.js", "still.js", "player.js", "game.js", "style.css", "player.css",
    "players.js", "puzzles.js", "theme.js", "facts.js", "difficulty.js", "saves.js",
    "popularity.js", "rules.js", "intel.js", "arena.jpg", "crowd.jpg", "bind.jpg", DEMO,
}
MEDIA = re.compile(r"(?:clips/clip-[0-9]+[.]mp4|stills/[0-9]+[.]jpg|icons/(?:light|night)[.]png|fonts/[-a-zA-Z0-9]+[.]woff2)")


def preview_file(url):
    """Serve the game and editor without exposing other projects or draft folders."""
    name = unquote(urlsplit(url).path).removeprefix("/") or "index.html"
    if name not in PAGES and not MEDIA.fullmatch(name):
        return None
    path = ROOT / name
    return path if path.resolve() == path and path.is_file() else None


class GameHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_head(self):
        self.remaining = None
        port = self.server.server_port
        if self.headers.get("Host", "").lower() not in (f"localhost:{port}", f"127.0.0.1:{port}"):
            self.send_error(403)
            return None
        path = preview_file(self.path)
        if path is None:
            self.send_error(404)
            return None
        if path.suffix.lower() not in VIDEO:
            self.send_response(200)
            self.send_header("Content-Type", self.guess_type(str(path)))
            self.send_header("Content-Length", str(path.stat().st_size))
            self.end_headers()
            return path.open("rb")

        size = path.stat().st_size
        first, last = 0, size - 1
        request = self.headers.get("Range")
        if request:
            match = re.fullmatch(r"bytes=([0-9]{0,16})-([0-9]{0,16})", request.strip())
            if match and any(match.groups()):
                start, end = match.groups()
                if start:
                    first = int(start)
                    if end:
                        last = min(last, int(end))
                else:
                    first = max(0, size - int(end))
            else:
                first = size
            if first > last:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return None
        self.remaining = last - first + 1
        self.send_response(206 if request else 200)
        self.send_header("Content-Type", self.guess_type(str(path)))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(self.remaining))
        if request:
            self.send_header("Content-Range", f"bytes {first}-{last}/{size}")
        self.end_headers()
        stream = path.open("rb")
        stream.seek(first)
        return stream

    def copyfile(self, source, outputfile):
        if self.remaining is None:
            return super().copyfile(source, outputfile)
        try:
            while self.remaining:
                part = source.read(min(self.remaining, 256 * 1024))
                if not part:
                    break
                outputfile.write(part)
                self.remaining -= len(part)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass  # The browser discarded this range after a seek.


if __name__ == "__main__":
    from functools import partial
    handler = partial(GameHandler, directory=str(ROOT))
    with ThreadingHTTPServer(("127.0.0.1", 8765), handler) as server:
        location = "http://127.0.0.1:8765/"
        print(f"VCTdle is running at {location}  Press Ctrl+C to stop.", flush=True)
        if "--no-browser" not in sys.argv:
            webbrowser.open(location)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
