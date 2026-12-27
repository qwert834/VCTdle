"""Cover identifying details in a VCTdle clip.

    python mask.py sheet  source.mp4 out.jpg --from 0 --to 120 --step 10 [--crop x,y,w,h] [--columns 3]
    python mask.py render source.mp4 masks.json out-dir clip-NNN
    python mask.py cut    out-dir clip-NNN final-dir --keep 0-374,885-1163 [--fade 30]

render writes clip-NNN.mp4 (masked), clip-NNN-unblurred.mp4 (same timing) and still-NNN.jpg.
Add --no-reveal to leave out the unblurred one, such as when redoing covers of a masked clip.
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
tags    Names that move. Each template is a tight box around one readable name. The video is
        searched for all of them, and every hit is covered, padded left, top, right, bottom.
        "area" limits the search to where tags can appear, which makes it faster.
border  A coloured broadcast frame that never moves once it is in. A pixel belongs to it when it
        stays at or above min_rgb in every frame from "from" on. Only looks inside "zones".
Every section is optional.
"""
import argparse
import json
import os
import subprocess
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction
from pathlib import Path

import cv2
import imageio_ffmpeg
import numpy as np

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
WORKERS = min(16, os.cpu_count() or 4)
cv2.setNumThreads(1)  # the workers already use every core


def info(source):
    video = cv2.VideoCapture(str(source))
    if not video.isOpened():
        raise SystemExit(f"Can't open {source}")
    size = int(video.get(cv2.CAP_PROP_FRAME_WIDTH)), int(video.get(cv2.CAP_PROP_FRAME_HEIGHT))
    return *size, Fraction(video.get(cv2.CAP_PROP_FPS)).limit_denominator(1001)


def frames(source, width, height):
    reader = subprocess.Popen(
        [FFMPEG, "-v", "error", "-i", str(source), "-map", "0:v:0",
         "-vf", "scale=in_color_matrix=bt709:in_range=tv,format=bgr24",
         "-fps_mode", "passthrough", "-f", "rawvideo", "-"], stdout=subprocess.PIPE)
    size = width * height * 3
    try:
        while len(data := reader.stdout.read(size)) == size:
            yield np.frombuffer(data, np.uint8).reshape(height, width, 3).copy()
    finally:
        reader.terminate()  # does nothing once it has finished
        reader.stdout.close()
        reader.wait()


# veryfast at 15 looks the same as medium at 17 (equal SSIM) in half the time, for files a fifth bigger
ENCODE = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "15", "-maxrate", "14M", "-bufsize", "28M", "-g", "120",
          "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
          "-c:a", "aac", "-b:a", "192k", "-map_metadata", "-1", "-movflags", "+faststart"]


def writer(path, source, width, height, fps):
    return subprocess.Popen(
        [FFMPEG, "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{width}x{height}",
         "-r", str(fps), "-i", "-", "-i", str(source), "-map", "0:v", "-map", "1:a?",
         "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1", *ENCODE, str(path)],
        stdin=subprocess.PIPE)


def copier(path, source, fps):
    """The unblurred clip, straight from the source, with every frame at the same time as in the masked one."""
    return subprocess.Popen(
        [FFMPEG, "-y", "-v", "error", "-i", str(source), "-map", "0:v:0", "-map", "0:a?",
         "-vf", f"setpts=N/({fps})/TB,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1",
         "-fps_mode", "passthrough", *ENCODE, str(path)], stdin=subprocess.DEVNULL)


def in_order(pool, work, items, ahead=WORKERS * 3):
    """Like pool.map, but only reads a few items ahead, and keeps every core busy meanwhile."""
    waiting = deque()
    for item in items:
        waiting.append(pool.submit(work, item))
        if len(waiting) >= ahead:
            yield waiting.popleft().result()
    while waiting:
        yield waiting.popleft().result()


def text_only(frame):
    grey = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    return cv2.GaussianBlur(cv2.morphologyEx(grey, cv2.MORPH_TOPHAT, np.ones((5, 5), np.uint8)), (3, 3), 0)


def halve(text):
    return cv2.resize(text, None, fx=.5, fy=.5, interpolation=cv2.INTER_AREA)


def find_tags(frame, templates, ignore, area=None):
    left, top, width, height = area or (0, 0, frame.shape[1], frame.shape[0])
    text = text_only(frame[top:top + height, left:left + width])
    for x, y, w, h in ignore:
        text[max(0, y - top):max(0, y + h - top), max(0, x - left):max(0, x + w - left)] = 0
    small, hits = halve(text), []
    for template in templates:
        h, w = template.shape
        # A rough search at half the size finds the places worth a real one
        rough = cv2.matchTemplate(small, halve(template), cv2.TM_CCOEFF_NORMED)
        places = []
        for _ in range(16):
            _, score, _, (x, y) = cv2.minMaxLoc(rough)
            if score < .25:
                break
            places.append((x * 2, y * 2))
            rough[max(0, y - h // 4):y + h // 4 + 1, max(0, x - w // 4):x + w // 4 + 1] = -1
        exact = []
        for x, y in places:
            x0, y0 = max(0, x - 6), max(0, y - 6)
            near = text[y0:y + h + 7, x0:x + w + 7]
            if near.shape[0] < h or near.shape[1] < w:
                continue
            _, score, _, (dx, dy) = cv2.minMaxLoc(cv2.matchTemplate(near, template, cv2.TM_CCOEFF_NORMED))
            exact.append((score, left + x0 + dx, top + y0 + dy, w, h))
        kept = []
        for hit in sorted(exact, reverse=True):
            if hit[0] >= .45 and len(kept) < 4 and not any(
                    abs(hit[1] - o[1]) < w // 2 and abs(hit[2] - o[2]) < h // 2 for o in kept):
                kept.append(hit)
        hits += kept
    return hits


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
        known = np.minimum(weight * 4, 1)[..., None]
        result = result * (1 - known) + colour / np.maximum(weight, 1e-6)[..., None] * known
    return result


def cover(frame, mask, dirty=None, reach=12, feather=7):
    """Replace the masked pixels and fade the edge out over the clean picture next to them.
    Colours come from at most reach pixels away. dirty marks unmasked pixels that must not be used
    as a source, such as neighbouring text."""
    if not mask.any():
        return
    ys, xs = np.nonzero(mask.any(1))[0], np.nonzero(mask.any(0))[0]
    part = np.s_[max(0, ys[0] - 48):ys[-1] + 49, max(0, xs[0] - 48):xs[-1] + 49]
    mask, picture = (mask[part] > 0).astype(np.uint8), frame[part]
    blocked = mask if dirty is None else mask | (dirty[part] > 0)
    # A few pixels next to the mask can still hold the glow of a letter
    clean = 1 - cv2.dilate(blocked, np.ones((5, 5), np.uint8))
    far = cv2.distanceTransform(1 - mask, cv2.DIST_L2, 5)
    clean[far > reach] = 0
    h, w = mask.shape
    small = max(1, w // 2), max(1, h // 2)
    weight = (cv2.resize(clean.astype(np.float32), small, interpolation=cv2.INTER_AREA) > .99).astype(np.float32)
    if not weight.any():  # nothing clean within reach: use whatever is next to the mask
        weight = (cv2.resize(((mask == 0) & (far <= reach)).astype(np.float32), small,
                             interpolation=cv2.INTER_AREA) > .99).astype(np.float32)
    if not weight.any():
        raise SystemExit("A mask has no picture around it to fill from")
    fill = smooth_fill(cv2.resize(picture, small, interpolation=cv2.INTER_AREA).astype(np.float32), weight)
    # Only inside: the soft picture hides the steps between the levels
    fill = cv2.resize(cv2.GaussianBlur(fill, (0, 0), 4), (w, h), interpolation=cv2.INTER_LINEAR)
    alpha = np.clip(1 - far / feather, 0, 1)
    alpha = alpha * alpha * (3 - 2 * alpha)
    if dirty is not None:
        alpha[(dirty[part] > 0) & (mask == 0)] = 0
    touched = alpha > 0
    alpha = alpha[touched][:, None]
    picture[touched] = np.clip(picture[touched] * (1 - alpha) + fill[touched] * alpha + .5, 0, 255).astype(np.uint8)


def fill_line(frame, box, sides, smooth):
    """For text on a panel: carry the colours of the chosen edges across it."""
    height, width = frame.shape[:2]
    x0, y0 = max(0, box[0]), max(0, box[1])
    x1, y1 = min(width, box[0] + box[2]), min(height, box[1] + box[3])
    w, h = x1 - x0, y1 - y0
    across, down = (np.arange(w) + .5)[None, :, None], (np.arange(h) + .5)[:, None, None]
    line = lambda a: cv2.GaussianBlur(a.reshape(1, -1, 3).astype(np.float32), (0, 0), smooth)[0]
    total, weight = np.zeros((h, w, 3), np.float32), np.zeros((h, w, 1), np.float32)
    for side in sides:
        if side == "t" and y0 >= 4:
            colour, distance = line(frame[y0 - 4:y0, x0:x1].mean(0))[None], down
        elif side == "b" and y1 + 4 <= height:
            colour, distance = line(frame[y1:y1 + 4, x0:x1].mean(0))[None], h - down
        elif side == "l" and x0 >= 4:
            colour, distance = line(frame[y0:y1, x0 - 4:x0].mean(1))[:, None], across
        elif side == "r" and x1 + 4 <= width:
            colour, distance = line(frame[y0:y1, x1:x1 + 4].mean(1))[:, None], w - across
        else:
            continue
        total, weight = total + colour / distance, weight + 1 / distance
    if not np.any(weight):
        raise SystemExit(f"Box {box} has no usable side to fill from")
    frame[y0:y1, x0:x1] = np.clip(total / weight, 0, 255)


def fill_box(frame, box, sides, smooth, others=()):
    if min(box[2:]) <= 80:
        return fill_line(frame, box, sides, smooth)
    height, width = frame.shape[:2]
    x0, y0 = max(0, box[0]), max(0, box[1])
    x1, y1 = min(width, box[0] + box[2]), min(height, box[1] + box[3])
    if x0 >= x1 or y0 >= y1:
        return
    mask, dirty = np.zeros((height, width), np.uint8), np.zeros((height, width), np.uint8)
    mask[y0:y1, x0:x1] = 1
    if "t" not in sides:
        dirty[:y0] = 1
    if "b" not in sides:
        dirty[y1:] = 1
    if "l" not in sides:
        dirty[:, :x0] = 1
    if "r" not in sides:
        dirty[:, x1:] = 1
    for x, y, w, h in others:  # don't pick up colours from what is covered next to it
        dirty[max(0, y):max(0, y + h), max(0, x):max(0, x + w)] = 1
    cover(frame, mask, dirty)


def cover_tags(frame, tags, pad):
    mask = np.zeros(frame.shape[:2], np.uint8)
    for x, y, w, h in tags:
        cv2.rectangle(mask, (int(x) - pad[0], int(y) - pad[1]), (int(x) + w + pad[2], int(y) + h + pad[3]), 255, -1)
    cover(frame, mask, reach=16)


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
    small = width // 4, height // 4
    clean = (cv2.resize((mask == 0).astype(np.float32), small, interpolation=cv2.INTER_AREA) > .99).astype(np.float32)
    soft = cv2.GaussianBlur(cv2.dilate(mask, np.ones((9, 9), np.uint8)).astype(np.float32), (0, 0), 2)
    alpha = np.maximum(soft, mask.astype(np.float32))[:, :, None]
    touched = alpha[:, :, 0] > .003

    def fill(frame):
        picture = cv2.resize(frame, small, interpolation=cv2.INTER_AREA).astype(np.float32)
        result = None
        for size in (2, 5, 12, 30):
            near = cv2.GaussianBlur(clean, (0, 0), size)[:, :, None]
            value = cv2.GaussianBlur(picture * clean[:, :, None], (0, 0), size) / np.maximum(near, 1e-6)
            sure = np.clip(near * 4, 0, 1)
            if result is None:
                result, known = value, sure
            else:
                result, known = result * known + value * (1 - known), np.maximum(known, sure)
        big = cv2.resize(cv2.GaussianBlur(result, (0, 0), 2), (width, height), interpolation=cv2.INTER_CUBIC)
        frame[touched] = np.clip(frame * (1 - alpha) + big * alpha, 0, 255)[touched].astype(np.uint8)
    return fill


def render(source, masks, folder, name, no_reveal=False):
    masks = json.loads(Path(masks).read_text("utf-8"))
    unknown = set(masks) - {"boxes", "tags", "border"}
    if unknown:
        raise SystemExit(f"Unknown sections in the masks: {sorted(unknown)}")
    width, height, fps = info(source)
    tags, border = masks.get("tags"), masks.get("border")
    held, fill_border = None, None

    if tags or border:
        templates, lowest, found = [], None, []
        if tags:
            wanted = {t["frame"] for t in tags["templates"]}
            kept = {}
            for i, frame in enumerate(frames(source, width, height)):
                if i in wanted:
                    kept[i] = text_only(frame)
                if len(kept) == len(wanted):
                    break
            for t in tags["templates"]:
                x, y, w, h = t["box"]
                templates.append(kept[t["frame"]][y:y + h, x:x + w])
        with ThreadPoolExecutor(WORKERS) as pool:
            search = lambda f: (f, find_tags(f, templates, tags.get("ignore", []), tags.get("area")) if tags else [])
            for i, (frame, hits) in enumerate(in_order(pool, search, frames(source, width, height))):
                if border and i >= border.get("from", 0):
                    lowest = frame if lowest is None else np.minimum(lowest, frame, out=lowest)
                found.append(hits)
        if tags:
            held = follow_tags(found, tags.get("find", .76), tags.get("follow", .5), tags.get("hold", 5))
            print("frames with a covered tag:", sum(map(bool, held)))
        if border:
            fill_border = border_filler(border_mask(lowest, border))

    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    paths = folder / f"{name}.mp4", folder / f"{name}-unblurred.mp4"
    if Path(source).resolve() in [p.resolve() for p in paths]:
        raise SystemExit("The output would overwrite the source")
    running = [writer(paths[0], source, width, height, fps)]
    if not no_reveal:
        running.append(copier(paths[1], source, fps))
    def cover_all(job):
        i, frame = job
        if held:
            # The neighbouring frames too, for tags that smear while the camera turns
            cover_tags(frame, [t for tags_then in held[max(0, i - 2):i + 3] for t in tags_then],
                       tags.get("pad", [9, 7, 14, 7]))
        shown = [item for item in masks.get("boxes", []) if item["from"] <= i <= item["to"]]
        for item in shown:
            fill_box(frame, item["box"], item.get("sides", "tblr"), item.get("smooth", 6),
                     [other["box"] for other in shown if other is not item])
        if fill_border:
            fill_border(frame)
        return frame

    count = 0
    with ThreadPoolExecutor(WORKERS) as pool:
        for frame in in_order(pool, cover_all, enumerate(frames(source, width, height))):
            running[0].stdin.write(frame.data)
            if count == 0:
                still = cv2.resize(frame, (1280, round(1280 * height / width)), interpolation=cv2.INTER_AREA)
                cv2.imwrite(str(folder / f"still-{name.removeprefix('clip-')}.jpg"), still,
                            [cv2.IMWRITE_JPEG_QUALITY, 90])
            count += 1
    running[0].stdin.close()
    if any([process.wait() for process in running]):
        raise SystemExit("ffmpeg failed")
    print(f"{count} frames, {float(count / fps):.2f} s")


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
                still = cv2.resize(frame, (1280, round(1280 * height / width)), interpolation=cv2.INTER_AREA)
                cv2.imwrite(str(out / f"still-{name.removeprefix('clip-')}.jpg"), still,
                            [cv2.IMWRITE_JPEG_QUALITY, 90])
            count += 1
        if count != expected:
            raise SystemExit(f"{file} has {count} frames instead of {expected}")
        print(f"{file}: {count} frames, {float(count / fps):.2f} s")
    start = 0
    for first, last in parts[:-1]:
        start += last - first + 1 - fade
        print(f"fade from frame {start} to {start + fade - 1}")


def sheet(source, out, first, last, step, crop, columns):
    width, height, _ = info(source)
    x, y, w, h = crop or (0, 0, width, height)
    scale = min(1, 1920 / columns / w)
    tiles = []
    for i, frame in enumerate(frames(source, width, height)):
        if i > last:
            break
        if i >= first and (i - first) % step == 0:
            tile = cv2.resize(frame[y:y + h, x:x + w], None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
            cv2.rectangle(tile, (0, 0), (52, 18), (0, 0, 0), -1)
            cv2.putText(tile, str(i), (4, 14), cv2.FONT_HERSHEY_SIMPLEX, .5, (255, 255, 255), 1, cv2.LINE_AA)
            tiles.append(tile)
    if not tiles:
        raise SystemExit("No frames in that range")
    tiles += [np.zeros_like(tiles[0])] * (-len(tiles) % columns)
    cv2.imwrite(str(out), np.vstack([np.hstack(tiles[i:i + columns]) for i in range(0, len(tiles), columns)]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    p = commands.add_parser("render")
    for argument in ("source", "masks", "folder", "name"):
        p.add_argument(argument)
    p.add_argument("--no-reveal", action="store_true")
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
    options = vars(parser.parse_args())
    globals()[options.pop("command")](**options)
