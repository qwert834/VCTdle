"""Blur a clip in the browser. Everything runs on this computer: no AI and no internet.

    python tools/blur/blur.py

On Windows, double-click blur.bat instead. It installs what's needed the first time.
The covering itself is done by mask.py. This only shows the clip and writes its masks.json.
"""
import argparse
import importlib.util
import json
import re
import secrets
import shutil
import subprocess
import sys
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

HERE = Path(__file__).resolve().parent
MASK = HERE.parents[1] / ".claude" / "skills" / "vctdle-clip" / "mask.py"
KEY = secrets.token_urlsafe(16)
NAME = re.compile(r"clip-[0-9]{1,6}")
LOCK = threading.Lock()  # one slow job at a time

try:
    spec = importlib.util.spec_from_file_location("mask", MASK)
    mask = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mask)
except ImportError as error:
    raise SystemExit(f"{error}\nRun: python -m pip install opencv-python-headless numpy imageio-ffmpeg")
import cv2  # noqa: E402  (after the message above)


class Problem(Exception):
    pass


def split(video, folder):
    """Save every frame as a JPEG, so that the page can show exactly the frame that mask.py counts."""
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True)
    done = subprocess.run(
        [mask.FFMPEG, "-v", "error", "-i", str(video), "-map", "0:v:0", "-vf", "scale=1280:-2",
         "-fps_mode", "passthrough", "-start_number", "0", "-q:v", "4", str(folder / "%d.jpg")],
        capture_output=True, text=True, errors="replace")
    count = len(list(folder.glob("*.jpg")))
    if done.returncode or not count:
        raise Problem("This video can't be read. " + done.stderr.strip()[-300:])
    return count


def check(masks, count, width, height):
    """The page's masks, with everything inside the video. mask.py does the rest."""
    def box(values):
        x, y, w, h = (round(float(v)) for v in values)
        x, y, right, bottom = max(0, x), max(0, y), min(width, x + w), min(height, y + h)
        if right - x < 4 or bottom - y < 4:
            raise Problem("A box is too small or outside the picture.")
        return [x, y, right - x, bottom - y]

    boxes = []
    for item in masks.get("boxes", []):
        first, last = int(item["from"]), int(item["to"])
        if not 0 <= first <= last < count:
            raise Problem("A box ends before it starts.")
        sides = "".join(side for side in "tblr" if side in item.get("sides", "tblr"))
        area = box(item["box"])
        # The edge of the picture has nothing next to it to take colours from
        usable = {"t": area[1] >= 4, "b": area[1] + area[3] + 4 <= height,
                  "l": area[0] >= 4, "r": area[0] + area[2] + 4 <= width}
        if not any(usable[side] for side in sides):
            raise Problem("A box needs at least one side with picture next to it.")
        boxes.append({"from": first, "to": last, "box": area, "sides": sides, "label": str(item.get("label", ""))[:60]})
    result = {"boxes": boxes}
    templates = [{"frame": int(t["frame"]), "box": box(t["box"])} for t in masks.get("tags", {}).get("templates", [])]
    if templates:
        if any(not 0 <= t["frame"] < count for t in templates):
            raise Problem("A moving name is outside the clip.")
        if any(t["box"][3] > 60 or t["box"][2] > 400 for t in templates):
            raise Problem("Draw a moving name's box tightly around the name alone.")
        ignore = [box(b) for b in masks["tags"].get("ignore", [])]
        result["tags"] = {"templates": templates, "ignore": ignore}
    return result


class Clip:
    def __init__(self, root, name):
        if not NAME.fullmatch(name or ""):
            raise Problem("Name the clip like clip-133.")
        self.name, self.folder = name, root / name
        self.source, self.masks = self.folder / "source.mp4", self.folder / "masks.json"
        self.output = self.folder / "blurred"

    def open(self):
        width, height, fps = mask.info(self.source)
        count = split(self.source, self.folder / "frames" / "source")
        saved = json.loads(self.masks.read_text("utf-8")) if self.masks.exists() else None
        return {"width": width, "height": height, "fps": float(fps), "count": count, "masks": saved}

    def save(self, masks):
        width, height, _ = mask.info(self.source)
        count = len(list((self.folder / "frames" / "source").glob("*.jpg")))
        masks = check(masks, count, width, height)
        self.masks.write_text(json.dumps(masks, indent=1), "utf-8")
        return masks

    def frame(self, number):
        """One frame at full quality, counted the same way as mask.py does."""
        width, height, _ = mask.info(self.source)
        for i, picture in enumerate(mask.frames(self.source, width, height)):
            if i == number:
                return picture
        raise Problem("That frame is past the end.")

    def preview(self, masks, number):
        masks = self.save(masks)
        picture = self.frame(number)
        tags = masks.get("tags")
        if tags:
            templates = []
            for t in tags["templates"]:
                x, y, w, h = t["box"]
                templates.append(mask.text_only(self.frame(t["frame"]))[y:y + h, x:x + w])
            hits = mask.find_tags(picture, templates, tags["ignore"])
            mask.cover_tags(picture, [hit[1:] for hit in hits if hit[0] >= .76], [9, 7, 14, 7])
        shown = [b for b in masks["boxes"] if b["from"] <= number <= b["to"]]
        for item in shown:
            mask.fill_box(picture, item["box"], item["sides"], 6, [b["box"] for b in shown if b is not item])
        return cv2.imencode(".jpg", picture, [cv2.IMWRITE_JPEG_QUALITY, 92])[1].tobytes()

    def render(self, masks):
        self.save(masks)
        done = subprocess.run([sys.executable, str(MASK), "render", str(self.source), str(self.masks),
                               str(self.output), self.name], capture_output=True, text=True, errors="replace")
        if done.returncode:
            raise Problem("The blurring failed. " + (done.stderr or done.stdout).strip()[-400:])
        blurred = split(self.output / f"{self.name}.mp4", self.folder / "frames" / "blurred")
        original = len(list((self.folder / "frames" / "source").glob("*.jpg")))
        if blurred != original:
            raise Problem(f"The blurred clip has {blurred} frames instead of {original}. Don't use it.")
        return {"folder": str(self.output), "log": done.stdout.strip()}


def handler(root):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def reply(self, body, kind="application/json", status=200):
            body = body if isinstance(body, bytes) else json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def handle_request(self, act):
            url = urlsplit(self.path)
            query = {name: values[0] for name, values in parse_qs(url.query).items()}
            # Other websites can reach this address too, but they don't know the key
            if not secrets.compare_digest(query.get("key", "").encode(), KEY.encode()):
                return self.reply({"error": "Open the address that the tool printed."}, status=403)
            try:
                act(url.path, query)
            except (ConnectionError, TimeoutError):
                pass
            except (Problem, SystemExit) as error:
                self.reply({"error": str(error)}, status=400)
            except (KeyError, TypeError, ValueError) as error:
                self.reply({"error": f"Something in the request is wrong: {error!r}"}, status=400)

        def do_GET(self):
            self.handle_request(self.get)

        def do_POST(self):
            self.handle_request(self.post)

        def get(self, path, query):
            if path == "/":
                return self.reply((HERE / "blur.html").read_bytes(), "text/html; charset=utf-8")
            if path == "/frame":
                kind = "blurred" if query.get("kind") == "blurred" else "source"
                picture = Clip(root, query.get("clip")).folder / "frames" / kind / f"{int(query['n'])}.jpg"
                if picture.exists():
                    return self.reply(picture.read_bytes(), "image/jpeg")
            self.reply({"error": "Not found"}, status=404)

        def post(self, path, query):
            clip, size = Clip(root, query.get("clip")), int(self.headers.get("Content-Length", 0))
            if path == "/open":
                with LOCK:
                    clip.folder.mkdir(parents=True, exist_ok=True)
                    if size:
                        partial = clip.folder / "source.part"
                        with partial.open("wb") as file:
                            while size and (data := self.rfile.read(min(size, 1 << 20))):
                                file.write(data)
                                size -= len(data)
                        if size:
                            raise Problem("The video wasn't copied completely.")
                        partial.replace(clip.source)
                    elif not clip.source.exists():
                        raise Problem("There is no saved clip with that name. Choose a video.")
                    return self.reply(clip.open())
            body = json.loads(self.rfile.read(size))
            with LOCK:
                if path == "/save":
                    return self.reply(clip.save(body["masks"]))
                if path == "/preview":
                    return self.reply(clip.preview(body["masks"], int(body["frame"])), "image/jpeg")
                if path == "/render":
                    return self.reply(clip.render(body["masks"]))
            self.reply({"error": "Not found"}, status=404)

    return Handler


def main():
    videos = Path.home() / "Videos"
    parser = argparse.ArgumentParser(description="Blur a clip in the browser.")
    parser.add_argument("--folder", type=Path, default=(videos if videos.is_dir() else Path.home()) / "VCTdle blur",
                        help="where clips and results are kept")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--no-browser", action="store_true")
    options = parser.parse_args()
    options.folder.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer(("127.0.0.1", options.port), handler(options.folder.resolve()))
    address = f"http://127.0.0.1:{server.server_port}/?key={KEY}"
    print(f"Blur tool: {address}\nClips are kept in {options.folder}\nClose this window to stop.", flush=True)
    if not options.no_browser:
        webbrowser.open(address)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
