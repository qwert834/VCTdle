(() => {
  "use strict";

  // Match player.js. Times are absolute seconds in the source recording.
  function firstMasks({ blurs = [], hide = [], tags = [] }, time) {
    function active([from, to]) {
      if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) {
        throw new Error("Check the mask times.");
      }
      return from <= time && time < to;
    }
    if (hide.some(active)) throw new Error("The clip starts during a blackout. Adjust its start time.");
    const boxes = [];
    for (const box of blurs) {
      if (box.length !== 4 && box.length !== 6) throw new Error("Check the mask format.");
      if (box.length === 4 || active(box.slice(4))) boxes.push(box.slice(0, 4));
    }
    for (const track of tags) {
      if (track.some((p, i) => p.length !== 5 || !p.every(Number.isFinite) || (i && p[0] <= track[i - 1][0]))) {
        throw new Error("Check the moving tag keyframes.");
      }
      const i = track.findIndex(([at]) => at >= time);
      if (i < 0 || time < track[0][0]) continue;
      if (i === 0) boxes.push(track[0].slice(1));
      else {
        const a = track[i - 1], b = track[i];
        const fraction = (time - a[0]) / (b[0] - a[0]);
        boxes.push(a.slice(1).map((n, j) => n + (b[j + 1] - n) * fraction));
      }
    }
    if (!boxes.length) throw new Error("Add a mask that covers the first frame before saving a still.");
    for (const box of boxes) {
      const [x, y, w, h] = box;
      if (!box.every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 ||
          x + w > 100.001 || y + h > 100.001 || (w >= 100 && h >= 100)) {
        throw new Error("Check the first frame for invalid masks or a full blackout.");
      }
    }
    return boxes;
  }

  window.captureStill = async (file, puzzle) => {
    const { start, end } = puzzle?.clip ?? {};
    if (!(file instanceof Blob) || !file.size) throw new Error("Choose the original video first.");
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= end) {
      throw new Error("Choose a valid clip start and end.");
    }
    const boxes = firstMasks(puzzle, start);
    // An independent decoder leaves the editor's playhead and mask toggle untouched.
    const video = document.createElement("video");
    video.muted = video.playsInline = true;
    video.preload = "auto";
    const url = URL.createObjectURL(file);
    let timeout;
    try {
      return await new Promise((resolve, reject) => {
        const fail = message => reject(new Error(message));
        timeout = setTimeout(() => fail("Timed out while creating the still. Try another file."), 15000);
        video.onerror = () => fail("Could not decode the video. Try a browser-compatible file.");
        video.onloadedmetadata = () => {
          const { videoWidth, videoHeight, duration } = video;
          if (!videoWidth || !videoHeight || Math.abs(videoWidth - videoHeight * 16 / 9) > 1) {
            return fail("Choose a 16:9 video so the masks line up.");
          }
          // The editor stores source timestamps rounded to the nearest millisecond.
          if (!Number.isFinite(duration) || start >= duration || end > duration + 0.0005) {
            return fail("The video does not contain the whole clip. Choose the original file.");
          }
          const capture = () => {
            if (video.seeking || video.readyState < 2) return;
            if (Math.abs(video.currentTime - start) > 0.001) return fail("Could not seek to the first frame.");
            video.onloadeddata = video.onseeked = video.oncanplay = null;
            try {
              const canvas = document.createElement("canvas");
              canvas.width = Math.min(1280, videoWidth);
              canvas.height = Math.round(canvas.width * 9 / 16);
              const ctx = canvas.getContext("2d", { alpha: false });
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              ctx.fillStyle = "#000";
              const sx = canvas.width / 100, sy = canvas.height / 100;
              for (const [x, y, w, h] of boxes) {
                ctx.fillRect(Math.floor(x * sx), Math.floor(y * sy), Math.ceil(w * sx) + 1, Math.ceil(h * sy) + 1);
              }
              canvas.toBlob(blob => {
                if (blob?.type === "image/jpeg" && blob.size) resolve(blob);
                else fail("Could not encode the masked still as a JPEG.");
              }, "image/jpeg", 0.92);
            } catch { fail("Could not render the masked still."); }
          };
          video.onloadeddata = video.onseeked = video.oncanplay = capture;
          if (start === 0) capture();
          else video.currentTime = start;
        };
        video.src = url;
      });
    } finally {
      clearTimeout(timeout);
      video.onerror = video.onloadedmetadata = video.onloadeddata = video.onseeked = video.oncanplay = null;
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    }
  };
})();
