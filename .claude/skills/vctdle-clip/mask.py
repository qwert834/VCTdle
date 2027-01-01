"""Cover identifying details in a VCTdle clip.

    python mask.py sheet  source.mp4 out.jpg --from 0 --to 120 --step 10 [--crop x,y,w,h] [--columns 3]
                          [--masks masks.json]
    python mask.py render source.mp4 masks.json out-dir clip-NNN
    python mask.py check  source.mp4 masks.json out-dir clip-NNN
    python mask.py cut    out-dir clip-NNN final-dir --keep 0-374,885-1163 [--fade 30]

sheet with --masks shows the covered picture without rendering, which is the quick way to try a fix.
render writes clip-NNN.mp4 (masked), clip-NNN-unblurred.mp4 (same timing) and still-NNN.jpg.
Add --no-reveal to leave out the unblurred one, such as when redoing covers of a masked clip.
Rendering again after a change only redoes the two-second parts that changed. What it remembers is in
masks-cache next to masks.json, and can be deleted at any time.
check looks for covered names that can still be read in the rendered clip, and writes before and after
pictures of every moving name to out-dir/check.
cut keeps only the listed frames (counted from 0, both ends included) of the masked and unblurred
clips, and joins the parts with a crossfade in picture and sound. --fade is its length in frames.
Needs: pip install opencv-python-headless numpy imageio-ffmpeg

masks.json, with frame numbers counted from 0 and pixels of the source video:
{
  "boxes":  [{"from": 0, "to": 99, "box": [x, y, w, h], "sides": "tlb", "smooth": 6}],
  "tags":   {"templates": [{"frame": 12, "box": [x, y, w, h]}], "ignore": [[x, y, w, h]],
             "area": [x, y, w, h], "pad": [9, 7, 14, 7], "find": 0.76, "follow": 0.5, "hold": 5},
  "border": {"from": 30, "min_rgb": [200, 0, 0], "zones": [[x, y, w, h]]}
}
boxes   Text that stays put: HUD, kill feed, scoreboard, banners, sponsors. "to" is inclusive.
        "sides" are the edges with clean picture next to them (t, b, l, r). The fill blends
        inward from those, so leave out an edge that touches other text. Boxes more than
        80 pixels high and wide, such as cameras and sponsors, also fade out just past their edge.
        "soft": true fades a small box out on every side, as tags do, and ignores "sides". Use it for
        anything over the game picture, such as a name placed by hand.
tags    Names that move. Each template is a tight box around one readable name. The video is
        searched for all of them, and every hit is covered, padded left, top, right, bottom.
        "area" limits the search to where tags can appear, which makes it faster.
border  A coloured broadcast frame that never moves once it is in. A pixel belongs to it when it
        stays at or above min_rgb in every frame from "from" on. Only looks inside "zones".
Every section is optional.
"""
import argparse
import hashlib
import json
import os
import pickle
import shutil
import subprocess
import threading
from collections import deque
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from fractions import Fraction
from functools import lru_cache
from multiprocessing import shared_memory
from pathlib import Path

import cv2
import imageio_ffmpeg
import numpy as np

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
WORKERS = min(16, max(4, (os.cpu_count() or 4) // 2))  # hyperthreads only fight over the cache
PART = 120  # frames encoded together, and redone together
VERSION = 2  # raise it when a change here makes remembered results wrong
cv2.setNumThreads(1)  # the workers already use every core


def info(source):
    video = cv2.VideoCapture(str(source))
    if not video.isOpened():
        raise SystemExit(f"Can't open {source}")
    size = int(video.get(cv2.CAP_PROP_FRAME_WIDTH)), int(video.get(cv2.CAP_PROP_FRAME_HEIGHT))
    return *size, Fraction(video.get(cv2.CAP_PROP_FPS)).limit_denominator(1001)


def frame_count(source):
    output = subprocess.run([FFMPEG, "-v", "error", "-i", str(source), "-map", "0:v:0", "-enc_time_base", "1:1000000", "-fps_mode", "passthrough",
                             "-progress", "-", "-f", "null", os.devnull], capture_output=True, text=True, check=True)
    return int([line for line in output.stdout.splitlines() if line.startswith("frame=")][-1][6:])


def video_format(width, height, filters=()):
    return ",".join(["scale=in_color_matrix=bt709:in_range=tv:out_color_matrix=bt709:out_range=tv", "format=yuv420p", *filters])


def read(source, filters, shape, wanted=None, place=None):
    """Pictures of the given shape from ffmpeg. wanted is a sorted list of frame numbers, or None for all.
    place gives the array to put the next one in."""
    limit = []
    if wanted is not None:
        if not wanted:
            return
        runs = []
        for i in wanted:
            if runs and i == runs[-1][1] + 1:
                runs[-1][1] = i
            else:
                runs.append([i, i])
        steps = {b[0] - a[0] for a, b in zip(runs, runs[1:])} if all(a == b for a, b in runs) else set()
        if len(steps) == 1:
            test = f"between(n\\,{runs[0][0]}\\,{runs[-1][0]})*not(mod(n-{runs[0][0]}\\,{steps.pop()}))"
        else:
            parts = [f"between(n\\,{a}\\,{b})" for a, b in runs]
            while len(parts) > 1:  # ffmpeg refuses one long sum, so add them up in pairs
                parts = [f"({'+'.join(parts[i:i + 2])})" for i in range(0, len(parts), 2)]
            test = parts[0]
        filters, limit = f"select={test},{filters}", ["-frames:v", str(len(wanted))]
    reader = subprocess.Popen(
        [FFMPEG, "-v", "error", "-i", str(source), "-map", "0:v:0", "-vf", filters, *limit,
         "-enc_time_base", "1:1000000", "-fps_mode", "passthrough", "-f", "rawvideo", "-"], stdout=subprocess.PIPE, bufsize=0)
    try:
        while True:
            picture = place() if place else np.empty(shape, np.uint8)
            view, filled = memoryview(picture).cast("B"), 0
            while filled < len(view) and (count := reader.stdout.readinto(view[filled:])):
                filled += count
            if filled < len(view):
                if reader.wait():
                    raise RuntimeError(f"ffmpeg could not read {source}")
                return
            yield picture
    finally:
        reader.terminate()  # does nothing once it has finished
        reader.stdout.close()
        reader.wait()


class Frame:
    """A picture as the video stores it: brightness (y) at full size, colour (u, v) at half size.
    Only the pixels that get covered change. Everything else stays exactly as it was."""

    def __init__(self, data, width, height):
        self.data, self.width, self.height = data, width, height
        luma, chroma = width * height, width * height // 4
        self.y = data[:luma].reshape(height, width)
        self.u = data[luma:luma + chroma].reshape(height // 2, width // 2)
        self.v = data[luma + chroma:].reshape(height // 2, width // 2)

    def around(self, x0, y0, x1, y1):
        """The box as slices inside the picture, on even pixels."""
        return (np.s_[max(0, y0) // 2 * 2:min(self.height, y1 + y1 % 2)],
                np.s_[max(0, x0) // 2 * 2:min(self.width, x1 + x1 % 2)])

    def part(self, rows, columns):
        half = np.s_[rows.start // 2:rows.stop // 2, columns.start // 2:columns.stop // 2]
        size = columns.stop - columns.start, rows.stop - rows.start
        return cv2.merge([self.y[rows, columns], *(cv2.resize(c[half], size, interpolation=cv2.INTER_LINEAR)
                                                   for c in (self.u, self.v))])

    def put(self, rows, columns, picture, touched):
        half = np.s_[rows.start // 2:rows.stop // 2, columns.start // 2:columns.stop // 2]
        np.copyto(self.y[rows, columns], picture[:, :, 0], where=touched)
        some = touched[::2, ::2] | touched[1::2, ::2] | touched[::2, 1::2] | touched[1::2, 1::2]
        small = cv2.resize(picture, some.shape[::-1], interpolation=cv2.INTER_AREA)
        np.copyto(self.u[half], small[:, :, 1], where=some)
        np.copyto(self.v[half], small[:, :, 2], where=some)


def frames(source, width, height, wanted=None):
    for data in read(source, video_format(width, height), width * height * 3 // 2, wanted):
        yield Frame(data, width, height)


def to_bgr(picture):
    matrix = np.array([[1.16438, 2.11240, 0], [1.16438, -.21325, -.53291], [1.16438, 0, 1.79274]])
    return cv2.transform(picture, np.hstack([matrix, -matrix @ np.array([[16], [128], [128]])]))


def save_still(frame, path):
    picture = to_bgr(frame.part(np.s_[0:frame.height], np.s_[0:frame.width]))
    size = 1280, round(1280 * frame.height / frame.width)
    cv2.imwrite(str(path), cv2.resize(picture, size, interpolation=cv2.INTER_AREA), [cv2.IMWRITE_JPEG_QUALITY, 90])


# veryfast at 15 looks the same as medium at 17 (equal SSIM) in half the time, for files a fifth bigger
VIDEO = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "15", "-maxrate", "14M", "-bufsize", "28M", "-g", "120",
         "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"]
FILE = ["-c:a", "aac", "-b:a", "192k", "-map_metadata", "-1", "-movflags", "+faststart"]
ENCODE = [*VIDEO, *FILE]


def part_writer(path, width, height, fps):
    return subprocess.Popen(
        [FFMPEG, "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", f"{width}x{height}",
         "-r", str(fps), "-i", "-",
         # Raw frames don't say which colours they use, and ffmpeg would convert them from the wrong ones
         "-vf", "setparams=colorspace=bt709:range=tv,setsar=1", *VIDEO, "-video_track_timescale", str(fps.numerator * 16),
         "-f", "mp4", str(path)], stdin=subprocess.PIPE)


def copier(path, source, fps):
    """The unblurred clip, straight from the source, with every frame at the same time as in the masked one."""
    return subprocess.Popen(
        [FFMPEG, "-y", "-v", "error", "-i", str(source), "-map", "0:v:0", "-map", "0:a?",
         "-vf", f"setpts=N/({fps})/TB,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1",
         "-fps_mode", "passthrough", *ENCODE, "-f", "mp4", str(path)], stdin=subprocess.DEVNULL)


def in_order(pool, work, items, ahead=WORKERS * 3):
    """Like pool.map, but only reads a few items ahead, and keeps every core busy meanwhile."""
    waiting = deque()
    for item in items:
        waiting.append(pool.submit(work, item))
        if len(waiting) >= ahead:
            yield waiting.popleft().result()
    while waiting:
        yield waiting.popleft().result()


class Crew:
    """Runs work(picture, *extra) on video frames with every core, in order. Long jobs go to separate
    processes that share the memory the frames are in. Short ones aren't worth starting those for."""
    processes = None

    @classmethod
    def run(cls, work, source, filters, shape, extras, wanted=None):
        """Yields (picture, result). A picture only lasts until the next one."""
        if len(extras) < 100:
            with ThreadPoolExecutor(WORKERS) as pool:
                yield from in_order(pool, lambda job: (job[0], work(job[0], *job[1])),
                                    zip(read(source, filters, shape, wanted), extras))
            return
        if not cls.processes:
            cls.processes = ProcessPoolExecutor(WORKERS)
        size, count = int(np.prod(shape)), WORKERS * 2 + 2
        memory = shared_memory.SharedMemory(create=True, size=size * count)
        pictures = [np.ndarray(shape, np.uint8, memory.buf, size * n) for n in range(count)]
        free, waiting, taken = deque(range(count)), deque(), []

        def place():
            taken.append(free.popleft())
            return pictures[taken[-1]]

        def oldest():
            slot, job = waiting.popleft()
            return slot, (pictures[slot], job.result())
        reader = read(source, filters, shape, wanted, place)
        try:
            for extra, _ in zip(extras, reader):
                waiting.append((taken[-1], cls.processes.submit(in_memory, work, memory.name, size * taken[-1], shape, extra)))
                if not free:
                    slot, done = oldest()
                    yield done
                    free.append(slot)
            while waiting:
                yield oldest()[1]
        finally:
            reader.close()
            for _, job in waiting:
                job.cancel()
            done = None
            pictures.clear()
            try:
                memory.close()
            except BufferError:  # the caller still holds the last picture
                pass
            memory.unlink()


@lru_cache(1)
def attach(name):
    return shared_memory.SharedMemory(name)


def in_memory(work, name, start, shape, extra):
    return work(np.ndarray(shape, np.uint8, attach(name).buf, start), *extra)


def text_only(grey):
    # The brightness in a video only runs from 16 to 235
    grey = cv2.convertScaleAbs(grey, alpha=255 / 219, beta=-16 * 255 / 219)
    return cv2.GaussianBlur(cv2.morphologyEx(grey, cv2.MORPH_TOPHAT, np.ones((5, 5), np.uint8)), (3, 3), 0)


def halve(text):
    return cv2.resize(text, None, fx=.5, fy=.5, interpolation=cv2.INTER_AREA)


class Search:
    """Finds templates in a picture. It works through small tiles that fit in the processor's own cache,
    and all templates share the slow part, which is most of the work."""
    tile = 128, 384

    def __init__(self, templates, ignore, area):
        self.templates, self.ignore, self.area = templates, ignore, area
        self.small = []
        for template in templates:
            small = halve(template).astype(np.float32)
            small -= small.mean()
            padded = np.zeros(self.tile, np.float32)
            if small.shape[0] > 64 or small.shape[1] > 192:
                raise SystemExit("A template is too big: draw it tight around one name")
            padded[:small.shape[0], :small.shape[1]] = small
            self.small.append((small.shape, cv2.dft(padded), max(float(np.sqrt((small ** 2).sum() * small.size)), 1e-6)))
        self.step = tuple(n - max(t[0][axis] for t in self.small) + 1 for axis, n in enumerate(self.tile))
        self.buffers = [np.zeros(self.tile, np.float32) for _ in range(6)]

    def rough(self, small):
        """The same scores as matchTemplate with TM_CCOEFF_NORMED, except in blank areas."""
        padded, picture, product, scores, mean, square = self.buffers
        height, width = small.shape
        found = [np.zeros((max(0, height - h + 1), max(0, width - w + 1)), np.float32) for (h, w), _, _ in self.small]
        for y in range(0, height, self.step[0]):
            for x in range(0, width, self.step[1]):
                part = small[y:y + self.tile[0], x:x + self.tile[1]]
                here = np.s_[:part.shape[0], :part.shape[1]]
                if part.max() < 4:
                    continue
                padded.fill(0)
                padded[here] = part
                cv2.dft(padded, picture)
                last, mean_here, spread = None, mean[here], square[here]
                for scored, ((h, w), template, norm) in zip(found, self.small):
                    target = scored[y:y + self.step[0], x:x + self.step[1]]
                    if not target.size:
                        continue
                    if (h, w) != last:
                        window = dict(ksize=(w, h), anchor=(0, 0), normalize=True)
                        cv2.boxFilter(part, cv2.CV_32F, dst=mean_here, **window)
                        cv2.sqrBoxFilter(part, cv2.CV_32F, dst=spread, **window)
                        cv2.multiply(mean_here, mean_here, mean_here)
                        cv2.subtract(spread, mean_here, spread)
                        cv2.max(spread, 1, spread)
                        cv2.sqrt(spread, spread)
                        last = h, w
                    cv2.mulSpectrums(picture, template, 0, product, conjB=True)
                    cv2.idft(product, scores, cv2.DFT_SCALE | cv2.DFT_REAL_OUTPUT)
                    valid = np.s_[:target.shape[0], :target.shape[1]]
                    cv2.divide(scores[valid], spread[valid], target, 1 / norm)
        return found

    def __call__(self, grey):
        """For each template, up to four hits as (score, x, y, w, h). grey is only the area."""
        left, top = self.area[:2]
        text = text_only(grey)
        for x, y, w, h in self.ignore:
            text[max(0, y - top):max(0, y + h - top), max(0, x - left):max(0, x + w - left)] = 0
        found = []
        for template, rough in zip(self.templates, self.rough(halve(text))):
            h, w = template.shape
            # The rough search at half the size finds the places worth a real one
            exact = []
            for x, y in peaks(rough, 16, .25, w // 4, h // 4) if rough.size else []:
                x0, y0 = max(0, x * 2 - 6), max(0, y * 2 - 6)
                near = text[y0:y * 2 + h + 7, x0:x * 2 + w + 7]
                if near.shape[0] < h or near.shape[1] < w:
                    continue
                _, score, _, (dx, dy) = cv2.minMaxLoc(cv2.matchTemplate(near, template, cv2.TM_CCOEFF_NORMED))
                exact.append((score, left + x0 + dx, top + y0 + dy, w, h))
            kept = []
            for hit in sorted(exact, reverse=True):
                if hit[0] >= .45 and len(kept) < 4 and not any(
                        abs(hit[1] - o[1]) < w // 2 and abs(hit[2] - o[2]) < h // 2 for o in kept):
                    kept.append(hit)
            found.append(kept)
        return found


def peaks(scores, count, least, apart_x, apart_y, block=16):
    """The highest places first, blanking the surroundings of each. The best of every small block is
    remembered, so that the whole picture is only read once."""
    best = cv2.dilate(scores, np.ones((block, block), np.uint8), anchor=(0, 0))[::block, ::block].copy()
    for _ in range(count):
        row, column = divmod(int(best.argmax()), best.shape[1])
        if best[row, column] < least:
            return
        y, x = row * block, column * block
        part = scores[y:y + block, x:x + block]
        dy, dx = divmod(int(part.argmax()), part.shape[1])
        x, y = x + dx, y + dy
        yield x, y
        y0, y1, x0, x1 = max(0, y - apart_y), y + apart_y + 1, max(0, x - apart_x), x + apart_x + 1
        scores[y0:y1, x0:x1] = -1
        for r in range(y0 // block, min(best.shape[0], (y1 - 1) // block + 1)):
            for c in range(x0 // block, min(best.shape[1], (x1 - 1) // block + 1)):
                best[r, c] = scores[r * block:(r + 1) * block, c * block:(c + 1) * block].max()


def follow_tags(found, find, follow, hold):
    """Start from sure hits, follow them through weak ones, and keep covering past both ends."""
    near = lambda a, b, d: abs(a[0] - b[0]) < d and abs(a[1] - b[1]) < d
    tracks = [[] for _ in found]

    def add(i, tag):
        if not any(near(tag, other, 4) for other in tracks[i]):
            tracks[i].append(tag)

    for i, hits in enumerate(found):
        for score, *tag in hits:
            if score >= find:
                add(i, tag)
    count = len(found)
    for step in (1, -1):
        for i in range(1, count) if step > 0 else range(count - 2, -1, -1):
            for tag in list(tracks[i - step]):
                close = [hit for hit in found[i] if hit[0] >= follow and near(hit[1:], tag, 30)]
                if close:
                    add(i, list(max(close)[1:]))
    held = [list(tags) for tags in tracks]
    for step in (1, -1):
        for i in range(count):
            for tag in tracks[i]:
                if not 0 <= i + step < count or any(near(tag, other, 40) for other in tracks[i + step]):
                    continue
                before = [o for o in (tracks[i - step] if 0 <= i - step < count else []) if near(tag, o, 40)]
                dx, dy = (tag[0] - before[0][0], tag[1] - before[0][1]) if before else (0, 0)
                for n in range(1, hold + 1):
                    if 0 <= i + step * n < count:
                        held[i + step * n].append([tag[0] + dx * n, tag[1] + dy * n, *tag[2:]])
    return held


def smooth_fill(picture, clean):
    """Fill everything that isn't clean from the clean picture around it, near colours first."""
    levels = [(picture * clean[:, :, None], clean)]
    while min(levels[-1][1].shape) > 1:
        colour, weight = levels[-1]
        size = (weight.shape[1] + 1) // 2, (weight.shape[0] + 1) // 2
        levels.append((cv2.resize(colour, size, interpolation=cv2.INTER_AREA),
                       cv2.resize(weight, size, interpolation=cv2.INTER_AREA)))
    colour, weight = levels.pop()
    result = colour / np.maximum(weight, 1e-6)[..., None]
    while levels:
        colour, weight = levels.pop()
        size = weight.shape[1], weight.shape[0]
        result = cv2.resize(result, size, interpolation=cv2.INTER_LINEAR).reshape(*weight.shape, 3)
        known, sure = np.minimum(weight * 4, 1), np.maximum(weight, 1e-6)
        result = cv2.blendLinear(result, cv2.divide(colour, cv2.merge([sure] * 3)), 1 - known, known)
    return result


def draw(shape, rects, x, y):
    mask = np.zeros(shape, np.uint8)
    for left, top, w, h in rects:
        mask[max(0, top - y):max(0, top + h - y), max(0, left - x):max(0, left + w - x)] = 1
    return mask


def cover(frame, rects, dirty=None, reach=12, feather=7):
    """Replace the boxes and fade the edge out over the clean picture next to them.
    Colours come from at most reach pixels away. dirty are boxes that must not be used as a source,
    such as neighbouring text."""
    rects = [(x, y, w, h) for x, y, w, h in rects
             if w > 0 and h > 0 and x < frame.width and y < frame.height and x + w > 0 and y + h > 0]
    if not rects:
        return
    rows, columns = frame.around(min(r[0] for r in rects) - 48, min(r[1] for r in rects) - 48,
                                 max(r[0] + r[2] for r in rects) + 48, max(r[1] + r[3] for r in rects) + 48)
    luma = frame.y[rows, columns]
    half = np.s_[rows.start // 2:rows.stop // 2, columns.start // 2:columns.stop // 2]
    colours = frame.u[half], frame.v[half]
    h, w = luma.shape
    small = w // 2, h // 2
    mask = draw((h, w), rects, columns.start, rows.start)
    blocked = mask
    if dirty is not None:
        dirty = draw((h, w), dirty, columns.start, rows.start)
        blocked = mask | dirty
    # A few pixels next to the mask can still hold the glow of a letter
    clean = 1 - cv2.dilate(blocked, np.ones((5, 5), np.uint8))
    far = cv2.distanceTransform(1 - mask, cv2.DIST_L2, 5)
    clean[far > reach] = 0
    whole = lambda a: (cv2.resize(a * np.uint8(255), small, interpolation=cv2.INTER_AREA) == 255).astype(np.float32)
    weight = whole(clean)
    if not weight.any():  # nothing clean within reach: use whatever is next to the mask
        weight = whole(((mask == 0) & (far <= reach)).astype(np.uint8))
    if not weight.any():
        raise SystemExit("A mask has no picture around it to fill from")
    picture = cv2.merge([cv2.resize(luma, small, interpolation=cv2.INTER_AREA), *colours])
    # Only inside: the soft picture hides the steps between the levels
    fill = cv2.GaussianBlur(smooth_fill(picture.astype(np.float32), weight), (0, 0), 4)
    alpha = np.maximum(1 - far / feather, 0)
    alpha *= alpha * (3 - 2 * alpha)
    if dirty is not None:
        alpha[(dirty > 0) & (mask == 0)] = 0
    # Where alpha is 0 the picture stays exactly the same
    bright, *layers = cv2.split(fill)
    bright = cv2.convertScaleAbs(cv2.resize(bright, (w, h), interpolation=cv2.INTER_LINEAR))
    luma[:] = cv2.blendLinear(luma, bright, 1 - alpha, alpha)
    alpha = cv2.resize(alpha, small, interpolation=cv2.INTER_AREA)
    for plane, layer in zip(colours, layers):
        plane[:] = cv2.blendLinear(plane, cv2.convertScaleAbs(layer), 1 - alpha, alpha)


def fill_line(frame, box, sides, smooth):
    """For text on a panel: carry the colours of the chosen edges across it."""
    x0, y0 = max(0, box[0]), max(0, box[1])
    x1, y1 = min(frame.width, box[0] + box[2]), min(frame.height, box[1] + box[3])
    w, h = x1 - x0, y1 - y0
    if w <= 0 or h <= 0:
        return
    rows, columns = frame.around(x0 - 4, y0 - 4, x1 + 4, y1 + 4)
    picture = frame.part(rows, columns)
    limits = x0 >= 4, y0 >= 4, x1 + 4 <= frame.width, y1 + 4 <= frame.height
    x0, x1, y0, y1 = x0 - columns.start, x1 - columns.start, y0 - rows.start, y1 - rows.start
    across, down = (np.arange(w) + .5)[None, :, None], (np.arange(h) + .5)[:, None, None]
    line = lambda a: cv2.GaussianBlur(a.reshape(1, -1, 3).astype(np.float32), (0, 0), smooth)[0]
    total, weight = np.zeros((h, w, 3), np.float32), np.zeros((h, w, 1), np.float32)
    for side in sides:
        if side == "t" and limits[1]:
            colour, distance = line(picture[y0 - 4:y0, x0:x1].mean(0))[None], down
        elif side == "b" and limits[3]:
            colour, distance = line(picture[y1:y1 + 4, x0:x1].mean(0))[None], h - down
        elif side == "l" and limits[0]:
            colour, distance = line(picture[y0:y1, x0 - 4:x0].mean(1))[:, None], across
        elif side == "r" and limits[2]:
            colour, distance = line(picture[y0:y1, x1:x1 + 4].mean(1))[:, None], w - across
        else:
            continue
        total, weight = total + colour / distance, weight + 1 / distance
    if not np.any(weight):
        raise SystemExit(f"Box {box} has no usable side to fill from")
    picture[y0:y1, x0:x1] = np.clip(total / weight + .5, 0, 255)
    touched = np.zeros(picture.shape[:2], bool)
    touched[y0:y1, x0:x1] = True
    frame.put(rows, columns, picture, touched)


def fill_box(frame, box, sides, smooth, others=()):
    if min(box[2:]) <= 80:
        return fill_line(frame, box, sides, smooth)
    x, y, w, h = box
    width, height = frame.width, frame.height
    edges = {"t": (0, 0, width, y), "b": (0, y + h, width, height), "l": (0, 0, x, height), "r": (x + w, 0, width, height)}
    # Don't pick up colours from what is covered next to it either
    cover(frame, [box], [edge for side, edge in edges.items() if side not in sides] + list(others))


def cover_tags(frame, tags):
    """Tags far enough apart don't affect each other, so each group is done on its own."""
    groups = []
    for tag in tags:
        near = lambda o: (tag[0] - 40 < o[0] + o[2] and o[0] - 40 < tag[0] + tag[2]
                          and tag[1] - 40 < o[1] + o[3] and o[1] - 40 < tag[1] + tag[3])
        touching = [group for group in groups if any(map(near, group))]
        groups = [group for group in groups if group not in touching] + [[tag, *(o for g in touching for o in g)]]
    for group in groups:
        cover(frame, group, reach=16)


def border_mask(lowest, options):
    height, width = lowest.shape[:2]
    red, green, blue = options["min_rgb"]
    mask = np.all(lowest >= np.array([blue, green, red]), axis=2).astype(np.uint8)
    zones = np.zeros_like(mask)
    for x, y, w, h in options["zones"]:
        zones[y:y + h, x:x + w] = 1
    mask &= zones
    padded = cv2.copyMakeBorder(mask, 60, 60, 60, 60, cv2.BORDER_REPLICATE)
    mask = cv2.morphologyEx(padded, cv2.MORPH_CLOSE, np.ones((41, 41), np.uint8))[60:-60, 60:-60]
    solid = np.zeros_like(mask)
    for contour in cv2.findContours(mask.copy(), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]:
        if cv2.contourArea(contour) > 60:
            cv2.drawContours(solid, [contour], -1, 1, -1)
            print("border", cv2.boundingRect(contour))
    if not solid.any():
        raise SystemExit("No border found: check min_rgb and zones")
    return cv2.dilate(solid, np.ones((13, 13), np.uint8))


def border_filler(mask):
    height, width = mask.shape
    small, half = (width // 4, height // 4), (width // 2, height // 2)
    clean = (cv2.resize((mask == 0).astype(np.float32), small, interpolation=cv2.INTER_AREA) > .99).astype(np.float32)
    soft = cv2.GaussianBlur(cv2.dilate(mask, np.ones((9, 9), np.uint8)).astype(np.float32), (0, 0), 2)
    alpha = np.maximum(soft, mask.astype(np.float32))
    near = [(size, cv2.GaussianBlur(clean, (0, 0), size)[:, :, None]) for size in (2, 5, 12, 30)]

    def fill(frame):
        picture = cv2.merge([cv2.resize(plane, small, interpolation=cv2.INTER_AREA)
                             for plane in (frame.y, frame.u, frame.v)]).astype(np.float32) * clean[:, :, None]
        result = None
        for size, weight in near:
            value = cv2.GaussianBlur(picture, (0, 0), size) / np.maximum(weight, 1e-6)
            sure = np.clip(weight * 4, 0, 1)
            if result is None:
                result, known = value, sure
            else:
                result, known = result * known + value * (1 - known), np.maximum(known, sure)
        result = cv2.GaussianBlur(result, (0, 0), 2)
        for plane, layer, a in zip((frame.y, frame.u, frame.v), cv2.split(result), alphas):
            big = cv2.resize(layer, plane.shape[::-1], interpolation=cv2.INTER_CUBIC)
            touched = a > .003
            plane[touched] = np.clip(plane[touched] * (1 - a[touched]) + big[touched] * a[touched] + .5, 0, 255)

    alphas = [alpha] + [cv2.resize(alpha, half, interpolation=cv2.INTER_AREA)] * 2
    return fill


def digest(*things):
    return hashlib.sha1(json.dumps([VERSION, PART, VIDEO, *things]).encode()).hexdigest()[:20]


class Masks:
    """Everything to cover, worked out from masks.json. Slow answers are kept in masks-cache."""

    def __init__(self, source, path):
        masks = json.loads(Path(path).read_text("utf-8"))
        unknown = set(masks) - {"boxes", "tags", "border"}
        if unknown:
            raise SystemExit(f"Unknown sections in the masks: {sorted(unknown)}")
        self.source, self.cache = source, Path(path).resolve().with_name(Path(path).stem + "-cache")
        self.cache.mkdir(exist_ok=True)
        self.width, self.height, self.fps = info(source)
        if self.width % 2 or self.height % 2:
            raise SystemExit("The video needs an even width and height")
        with open(source, "rb") as file:
            self.id = hashlib.file_digest(file, "sha1").hexdigest()
        self.boxes, self.tags, self.border = masks.get("boxes", []), masks.get("tags"), masks.get("border")
        self.count = self.remember(digest("count", self.id), lambda: frame_count(source))
        self.held, self.templates = [[] for _ in range(self.count)], []
        if self.tags:
            self.find()
        self.border_key, self.border_file = None, None
        if self.border:
            self.border_key = digest("border", self.id, self.border)
            file = self.cache / f"{self.border_key}.png"
            if not file.exists():
                cv2.imwrite(str(file), self.find_border())
            self.border_file = str(file)
        pad = (self.tags or {}).get("pad", [9, 7, 14, 7])
        self.shown = [[] for _ in range(self.count)]
        soft = [[] for _ in range(self.count)]
        for item in self.boxes:
            for i in range(max(0, item["from"]), min(self.count, item["to"] + 1)):
                if item.get("soft"):
                    soft[i].append(tuple(item["box"]))
                else:
                    self.shown[i].append(item)
        self.names = []
        for i in range(self.count):
            # The neighbouring frames too, for tags that smear while the camera turns
            near = {tuple(t) for tags in self.held[max(0, i - 2):i + 3] for t in tags}
            self.names.append(sorted((int(x) - pad[0], int(y) - pad[1], w + pad[0] + pad[2] + 1, h + pad[1] + pad[3] + 1)
                                     for x, y, w, h in near))
            self.names[i] += soft[i]

    def remember(self, key, work):
        file = self.cache / f"{key}.json"
        if file.exists():
            return json.loads(file.read_text("utf-8"))
        result = work()
        file.write_text(json.dumps(result), "utf-8")
        return result

    def find(self):
        tags, area = self.tags, self.tags.get("area") or [0, 0, self.width, self.height]
        area = [max(0, area[0]), max(0, area[1])] + [min(area[2], self.width - area[0]), min(area[3], self.height - area[1])]
        wanted = sorted({t["frame"] for t in tags["templates"]})
        pictures = {i: text_only(f.y) for i, f in zip(wanted, frames(self.source, self.width, self.height, wanted))}
        if len(pictures) < len(wanted):
            raise SystemExit("A template is past the end of the video")
        for t in tags["templates"]:
            x, y, w, h = t["box"]
            self.templates.append(pictures[t["frame"]][y:y + h, x:x + w].copy())
            if self.templates[-1].max() < 40:
                raise SystemExit(f"There is no readable name in template {t}. Are these the masks for this video?")
        keys = [digest("tag", self.id, hashlib.sha1(t.tobytes()).hexdigest(), t.shape, tags.get("ignore", []), area)
                for t in self.templates]
        new = [n for n, key in enumerate(keys) if not (self.cache / f"{key}.json").exists()]
        if new:
            hits = search_video(self.source, self.width, self.height, self.count, [self.templates[n] for n in new], tags.get("ignore", []), area)
            for n, found in zip(new, zip(*hits)):
                (self.cache / f"{keys[n]}.json").write_text(json.dumps(found), "utf-8")
        found = [[tuple(hit) for hits in then for hit in hits]
                 for then in zip(*(json.loads((self.cache / f"{key}.json").read_text("utf-8")) for key in keys))]
        self.held = follow_tags(found, tags.get("find", .76), tags.get("follow", .5), tags.get("hold", 5))

    def find_border(self):
        lowest = np.full((self.height, self.width, 3), 255, np.uint8)
        wanted = list(range(self.border.get("from", 0), self.count))

        def zones(frame):
            parts = [frame.around(x, y, x + w, y + h) for x, y, w, h in self.border["zones"]]
            return [(part, to_bgr(frame.part(*part))) for part in parts]
        with ThreadPoolExecutor(WORKERS) as pool:
            for parts in in_order(pool, zones, frames(self.source, self.width, self.height, wanted)):
                for part, picture in parts:
                    np.minimum(lowest[part], picture, out=lowest[part])
        return border_mask(lowest, self.border)

    def covered(self, wanted):
        """The given frames with everything covered. Each one only lasts until the next."""
        extras = [(self.width, self.height, self.names[i], self.shown[i], self.border_file) for i in wanted]
        for data, _ in Crew.run(cover_frame, self.source, video_format(self.width, self.height),
                                (self.width * self.height * 3 // 2,), extras, wanted):
            yield Frame(data, self.width, self.height)


@lru_cache(1)
def filler(file):
    return border_filler(cv2.imread(file, cv2.IMREAD_GRAYSCALE))


def cover_frame(data, width, height, names, shown, border_file):
    frame = Frame(data, width, height)
    cover_tags(frame, names)
    for n, item in enumerate(shown):
        fill_box(frame, item["box"], item.get("sides", "tblr"), item.get("smooth", 6),
                 [other["box"] for m, other in enumerate(shown) if m != n])
    if border_file:
        filler(border_file)(frame)


searchers = threading.local()


def search_frame(grey, setup):
    if getattr(searchers, "setup", None) != setup:
        searchers.setup, searchers.search = setup, Search(*pickle.loads(setup))
    return searchers.search(grey)


def search_video(source, width, height, count, templates, ignore, area):
    x, y, w, h = area
    crop = video_format(width, height, ["extractplanes=y", f"crop={w}:{h}:{x}:{y}:exact=1"])
    setup = pickle.dumps((templates, ignore, area))
    return [hits for _, hits in Crew.run(search_frame, source, crop, (h, w), [(setup,)] * count)]


def render(source, masks, folder, name, no_reveal=False):
    masks, folder = Masks(source, masks), Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    clip, reveal = folder / f"{name}.mp4", folder / f"{name}-unblurred.mp4"
    if Path(source).resolve() in (clip.resolve(), reveal.resolve()):
        raise SystemExit("The output would overwrite the source")
    if masks.tags:
        print("frames with a covered tag:", sum(map(bool, masks.held)))
    width, height, fps, cache = masks.width, masks.height, masks.fps, masks.cache
    look = lambda i: [masks.names[i], [[b["box"], b.get("sides"), b.get("smooth")] for b in masks.shown[i]]]
    parts = [(first, min(first + PART, masks.count)) for first in range(0, masks.count, PART)]
    files = [cache / f"part-{digest(masks.id, str(fps), first, masks.border_key, [look(i) for i in range(first, end)])}.mp4"
             for first, end in parts]
    new = [(part, file) for part, file in zip(parts, files) if not file.exists()]
    whole = cache / f"reveal-{digest(masks.id, str(fps))}.mp4"
    extra = None if no_reveal or whole.exists() else copier(whole.with_suffix(".tmp"), source, fps)
    pictures, encoding = masks.covered([i for part, _ in new for i in range(*part)]), deque()

    def finish():
        process, file = encoding.popleft()
        if process.wait():
            raise SystemExit("ffmpeg failed")
        file.with_suffix(".tmp").replace(file)

    for (first, end), file in new:
        process = part_writer(file.with_suffix(".tmp"), width, height, fps)
        encoding.append((process, file))
        for i in range(first, end):
            frame = next(pictures)
            process.stdin.write(frame.data)
            if i == 0:
                save_still(frame, files[0].with_suffix(".jpg"))
        process.stdin.close()
        if len(encoding) > 2:
            finish()
    while encoding:
        finish()
    if extra:
        if extra.wait():
            raise SystemExit("ffmpeg failed")
        whole.with_suffix(".tmp").replace(whole)
    order = cache / "order.txt"
    order.write_text("".join(f"file '{file.name}'\n" for file in files), "utf-8")
    subprocess.run([FFMPEG, "-y", "-v", "error", "-f", "concat", "-i", str(order), "-i", str(source), "-map", "0:v",
                    "-map", "1:a?", "-c:v", "copy", "-video_track_timescale", str(fps.numerator * 16), *FILE, str(clip)], check=True)
    if not no_reveal:
        shutil.copyfile(whole, reveal)
    shutil.copyfile(files[0].with_suffix(".jpg"), folder / f"still-{name.removeprefix('clip-')}.jpg")
    for file in cache.glob("part-*"):  # parts of earlier versions
        if file.with_suffix(".mp4") not in files:
            file.unlink()
    print(f"{masks.count} frames, {float(masks.count / fps):.2f} s, {len(new)} of {len(files)} parts rendered")


def check(source, masks, folder, name):
    """Search the finished clip for everything that was covered, and draw before and after pictures."""
    masks, clip, out = Masks(source, masks), Path(folder) / f"{name}.mp4", Path(folder) / "check"
    width, height = masks.width, masks.height
    out.mkdir(exist_ok=True)
    for file in out.glob("*.jpg"):
        file.unlink()
    # What the covered text looks like: one example of each, from the middle of the time it is covered
    items = [b for b in masks.boxes if min(b["box"][2:]) <= 80 and b["from"] < masks.count]
    middle = lambda b: (max(0, b["from"]) + min(masks.count - 1, b["to"])) // 2
    wanted = sorted({middle(b) for b in items})
    if len(wanted) > 400:
        wanted = wanted[::len(wanted) // 400 + 1]
    texts = {i: text_only(f.y) for i, f in zip(wanted, frames(source, width, height, wanted))}
    looks = []
    for item in items:
        if middle(item) not in texts:
            continue
        x, y, w, h = item["box"]
        text = texts[middle(item)][max(0, y):y + h, max(0, x):x + w]
        rows, columns = np.nonzero((text > 40).any(1))[0], np.nonzero((text > 40).any(0))[0]
        if len(rows) < 7 or len(columns) < 12:
            continue  # no text in it
        text = text[rows[0]:rows[-1] + 1, columns[0]:columns[-1] + 1]
        spot = [max(0, x) + int(columns[0]), max(0, y) + int(rows[0])]
        if text.shape[0] < 7 or any(
                abs(spot[0] - s[0]) < 40 and abs(spot[1] - s[1]) < 60 and abs(text.shape[0] - o.shape[0]) < 4
                and abs(text.shape[1] - o.shape[1]) < 4 and alike(text, o) > .85 for o, s in looks):
            continue
        looks.append((text, spot))

    crop, setup = video_format(width, height, ["extractplanes=y"]), pickle.dumps(looks)
    if frame_count(clip) != masks.count:
        raise SystemExit(f"The clip doesn't have {masks.count} frames")
    found = [hits for _, hits in Crew.run(leaks, clip, crop, (height, width), [(setup,)] * masks.count)]
    if masks.templates:
        area = masks.tags.get("area") or [0, 0, width, height]
        for i, hits in enumerate(search_video(clip, width, height, masks.count, masks.templates, masks.tags.get("ignore", []), area)):
            found[i] += [hit for each in hits for hit in each if hit[0] >= masks.tags.get("find", .76)]
    # The same text in the same place for a while is one finding
    findings, latest = [], []
    for i, hits in enumerate(found):
        latest = [f for f in latest if f["to"] >= i - 6]
        for _, x, y, w, h in hits:
            same = [f for f in latest if abs(f["x"] - x) < 40 and abs(f["y"] - y) < 12]
            if same:
                same[0].update(to=i, x=x, y=y)
            else:
                findings.append(dict(start=(i, x, y, w, h), to=i, x=x, y=y))
                latest.append(findings[-1])
    print(f"searched for {len(looks)} covered texts and {len(masks.templates)} names, still readable in {len(findings)} places")
    for f in findings[:40]:
        print(f"  frames {f['start'][0]}-{f['to']}, from x {f['start'][1]} y {f['start'][2]}")
    names = []
    for i, tags in enumerate(masks.held):
        done = []
        for x, y, w, h in tags:
            if not any(abs(x - a) < 60 and abs(y - b) < 14 for a, b in done):
                done.append((x, y))
                names.append((i, x, y, w, h))
    before_after(source, clip, width, height, [f["start"] for f in findings[:200]], out, "leaks")
    if len(names) > 3000:
        step = -(-len(names) // 3000)
        print(f"{len(names)} moving names: only every {step}th is drawn. That many usually means a template matches the scenery")
        names = names[::step]
    before_after(source, clip, width, height, names, out, "names")


@lru_cache(1)
def unpacked(setup):
    return pickle.loads(setup)


def leaks(grey, setup):
    """Covered text that can still be read close to where it belongs, such as after a feed row moved."""
    text, hits = text_only(grey), []
    for look, (x, y) in unpacked(setup):
        h, w = look.shape
        x0, y0 = max(0, x - 40), max(0, y - 90)
        near = text[y0:y + h + 90, x0:x + w + 40]
        if near.shape[0] < h or near.shape[1] < w or near.max() <= 40:
            continue
        _, score, _, (dx, dy) = cv2.minMaxLoc(cv2.matchTemplate(near, look, cv2.TM_CCOEFF_NORMED))
        if score >= .75 and near[dy:dy + h, dx:dx + w].max() > 40:
            hits.append((round(score, 2), x0 + dx, y0 + dy, w, h))
    return hits


def alike(a, b):
    h, w = min(a.shape[0], b.shape[0]), min(a.shape[1], b.shape[1])
    return cv2.matchTemplate(a[:h, :w], b[:h, :w], cv2.TM_CCOEFF_NORMED)[0, 0]


def before_after(source, clip, width, height, places, out, name, w=180, h=40, columns=5, each=200):
    """Source on the left, finished clip on the right."""
    wanted, tiles = sorted({p[0] for p in places}), {}
    by_frame = {}
    for n, (i, x, y, tw, th) in enumerate(places):
        by_frame.setdefault(i, []).append((n, min(max(0, int(x + tw / 2 - w / 2)), width - w), min(max(0, int(y + th / 2 - h / 2)), height - h)))
    for i, before, after in zip(wanted, frames(source, width, height, wanted), frames(clip, width, height, wanted)):
        for n, x, y in by_frame[i]:
            part = before.around(x, y, x + w, y + h)
            tile = np.hstack([to_bgr(f.part(*part))[:h, :w] for f in (before, after)])
            cv2.putText(tile, str(i), (1, 10), cv2.FONT_HERSHEY_SIMPLEX, .36, (0, 255, 255), 1)
            tiles[n] = tile
    tiles = [tiles[n] for n in sorted(tiles)]
    for start in range(0, len(tiles), each):
        grid(tiles[start:start + each], columns, out / f"{name}-{start // each}.jpg")
    print(f"{name}: {len(tiles)} places on {-(-len(tiles) // each)} sheets")


def grid(tiles, columns, out):
    tiles = tiles + [np.zeros_like(tiles[0])] * (-len(tiles) % columns)
    cv2.imwrite(str(out), np.vstack([np.hstack(tiles[i:i + columns]) for i in range(0, len(tiles), columns)]))


def cut(folder, name, out, keep, fade):
    folder, out = Path(folder), Path(out)
    if folder.resolve() == out.resolve():
        raise SystemExit("The output would overwrite the source")
    parts = [tuple(int(n) for n in part.split("-")) for part in keep.split(",")]
    if len(parts) < 2 or fade < 1:
        raise SystemExit("Give at least two parts to keep, and a fade of at least one frame")
    if any(b[0] <= a[1] for a, b in zip(parts, parts[1:])):
        raise SystemExit("The parts must be in order and not overlap")
    for i, (first, last) in enumerate(parts):
        if last - first + 1 <= fade * (1 if i in (0, len(parts) - 1) else 2):
            raise SystemExit(f"Part {first}-{last} is too short for its fades")
    expected = sum(last - first + 1 for first, last in parts) - fade * (len(parts) - 1)
    out.mkdir(parents=True, exist_ok=True)
    for file in (f"{name}.mp4", f"{name}-unblurred.mp4"):
        source = folder / file
        if not source.exists() and file.endswith("-unblurred.mp4"):
            print("No unblurred clip to cut")
            continue
        width, height, fps = info(source)
        total = sum(1 for _ in frames(source, width, height))
        if parts[-1][1] >= total:
            raise SystemExit(f"{file} ends at frame {total - 1}")
        probe = subprocess.run([FFMPEG, "-i", str(source)], capture_output=True).stderr
        sound, seconds = b"Audio:" in probe, float(fade / fps)
        steps, length = [], 0
        for i, (first, last) in enumerate(parts):
            steps.append(f"[0:v]trim=start_frame={first}:end_frame={last + 1},setpts=N/({fps})/TB,fps={fps}[v{i}]")
            if sound:
                steps.append(f"[0:a]atrim={float(first / fps)}:{float((last + 1) / fps)},asetpts=PTS-STARTPTS[a{i}]")
            if i:
                before = "" if i == 1 else "x"
                steps.append(f"[{before or 'v'}{i - 1}][v{i}]xfade=transition=fade:duration={seconds}:"
                             f"offset={float((length - fade) / fps)}[x{i}]")
                if sound:
                    steps.append(f"[{'y' if before else 'a'}{i - 1}][a{i}]acrossfade=d={seconds}:c1=qsin:c2=qsin[y{i}]")
                length -= fade
            length += last - first + 1
        end = len(parts) - 1
        steps.append(f"[x{end}]format=yuv420p,setsar=1,"
                     "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709[video]")
        subprocess.run([FFMPEG, "-y", "-v", "error", "-i", str(source), "-filter_complex", ";".join(steps),
                        "-map", "[video]", *(["-map", f"[y{end}]"] if sound else []), *ENCODE, str(out / file)],
                       check=True)
        count = 0
        for frame in frames(out / file, width, height):
            if count == 0 and file == f"{name}.mp4":
                save_still(frame, out / f"still-{name.removeprefix('clip-')}.jpg")
            count += 1
        if count != expected:
            raise SystemExit(f"{file} has {count} frames instead of {expected}")
        print(f"{file}: {count} frames, {float(count / fps):.2f} s")
    start = 0
    for first, last in parts[:-1]:
        start += last - first + 1 - fade
        print(f"fade from frame {start} to {start + fade - 1}")


def sheet(source, out, first, last, step, crop, columns, masks=None):
    width, height, _ = info(source)
    x, y, w, h = crop or (0, 0, width, height)
    x, y = max(0, x), max(0, y)
    w, h = min(w, width - x), min(h, height - y)
    scale = min(1, 1920 / columns / w)
    size = max(1, round(w * scale)), max(1, round(h * scale))
    if masks:
        masks = Masks(source, masks)
        wanted = list(range(first, min(last + 1, masks.count), step))
        cut_out = lambda f, part: to_bgr(f.part(*part))[y - part[0].start:, x - part[1].start:][:h, :w]
        pictures = (cv2.resize(cut_out(f, f.around(x, y, x + w, y + h)), size, interpolation=cv2.INTER_AREA)
                    for f in masks.covered(wanted))
    else:
        limit = f"*lte(n\\,{last})" if last < 10 ** 9 else ""
        # Only the wanted frames and pixels leave ffmpeg
        pictures = read(source, f"select=gte(n\\,{first}){limit}*not(mod(n-{first}\\,{step})),"
                        f"crop={w}:{h}:{x}:{y}:exact=1,scale={size[0]}:{size[1]}:flags=area+accurate_rnd:"
                        "in_color_matrix=bt709:in_range=tv,format=bgr24", (size[1], size[0], 3))
        if last < 10 ** 9:
            pictures = (p for p, _ in zip(pictures, range(first, last + 1, step)))
    tiles = []
    for n, tile in enumerate(pictures):
        cv2.rectangle(tile, (0, 0), (52, 18), (0, 0, 0), -1)
        cv2.putText(tile, str(first + n * step), (4, 14), cv2.FONT_HERSHEY_SIMPLEX, .5, (255, 255, 255), 1, cv2.LINE_AA)
        tiles.append(tile)
    if not tiles:
        raise SystemExit("No frames in that range")
    grid(tiles, columns, out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    p = commands.add_parser("render")
    for argument in ("source", "masks", "folder", "name"):
        p.add_argument(argument)
    p.add_argument("--no-reveal", action="store_true")
    p = commands.add_parser("check")
    for argument in ("source", "masks", "folder", "name"):
        p.add_argument(argument)
    p = commands.add_parser("cut")
    for argument in ("folder", "name", "out"):
        p.add_argument(argument)
    p.add_argument("--keep", required=True)
    p.add_argument("--fade", type=int, default=30)
    p = commands.add_parser("sheet")
    p.add_argument("source")
    p.add_argument("out")
    p.add_argument("--from", dest="first", type=int, default=0)
    p.add_argument("--to", dest="last", type=int, default=10 ** 9)
    p.add_argument("--step", type=int, default=10)
    p.add_argument("--crop", type=lambda s: [int(n) for n in s.split(",")])
    p.add_argument("--columns", type=int, default=3)
    p.add_argument("--masks")
    options = vars(parser.parse_args())
    globals()[options.pop("command")](**options)
