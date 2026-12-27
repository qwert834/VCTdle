"""Preview the game locally with numbered clips streamed from the public Worker."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
import sys
from urllib.parse import quote, unquote, urlsplit
import webbrowser

ROOT = Path(__file__).resolve().parent

class GameHandler(SimpleHTTPRequestHandler):
    def do_POST(self):
        # Finished games are accepted and dropped, so local play never adds to the real results.
        if urlsplit(self.path).path in ("/api/result", "/api/start", "/api/share", "/api/arrival", "/api/bullet-hell", "/api/career-visit", "/api/play-another"):
            self.send_response(204)
            self.end_headers()
        else:
            self.send_error(404)

    def send_head(self):
        url = unquote(urlsplit(self.path).path)
        if url == "/api/career" or re.fullmatch(r"/api/difficulty/[0-9]+", url):
            self.send_response(307)
            self.send_header("Location", "https://vctdle.org" + url)
            self.end_headers()
            return None
        if re.fullmatch(r"/clips/(batch [0-9]+/)?clip-[0-9]+(-unblurred)?\.mp4", url):
            self.send_response(307)
            self.send_header("Location", "https://vctdle.org" + quote(url))
            self.end_headers()
            return None
        path = (ROOT / url.lstrip("/")).resolve()
        if path == ROOT:
            path = ROOT / "index.html"
        if not path.is_relative_to(ROOT) or not path.is_file() or path.suffix.lower() not in {
                ".ico", ".html", ".css", ".js", ".jpg", ".png", ".svg", ".woff2", ".mp4"}:
            self.send_error(404)
            return None
        return super().send_head()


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
