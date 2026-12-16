"""Local VCTdle preview with byte ranges so a large compilation can seek instantly."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
import sys
from urllib.parse import unquote, urlsplit
import webbrowser

ROOT = Path(__file__).resolve().parent
VIDEO = {".mp4", ".webm", ".mov"}


class GameHandler(SimpleHTTPRequestHandler):
    def send_head(self):
        self.remaining = None
        url = unquote(urlsplit(self.path).path)
        path = (ROOT / url.lstrip("/")).resolve()
        if path == ROOT:
            path = ROOT / "index.html"
        if not path.is_relative_to(ROOT) or not path.is_file() or path.suffix.lower() not in (
                VIDEO | {".html", ".css", ".js", ".jpg", ".png", ".woff2"}):
            self.send_error(404)
            return None
        if path.suffix.lower() not in VIDEO:
            return super().send_head()

        size = path.stat().st_size
        first, last = 0, size - 1
        request = self.headers.get("Range")
        if request:
            match = re.fullmatch(r"bytes=(\d*)-(\d*)", request.strip())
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
