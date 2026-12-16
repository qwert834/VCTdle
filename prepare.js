(() => {
  "use strict";

  const round = n => Math.round(n * 1000) / 1000;
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
  // Conservative coverage for the mixed generations of tournament overlays
  // in the source compilation. All boxes can be removed or redrawn per clip.
  const template = [
    [0, 0, 100, 8.2], [38, 8, 24, 9.5], // scoreboard, sponsor and center banners
    [0, 49, 14.5, 51], [85, 49, 15, 51], // roster columns
    [0, 71, 22.5, 29], [23, 66.5, 20, 29], [62.5, 75, 11, 18] // camera and observer labels
  ];
  const feed = [69, 8, 31, 20];
  const blackout = [0, 0, 100, 100];
  const step = 0.5;

  // Keep a small color histogram of the play area. A cut changes its palette
  // more than a pan usually does. Sample the kill feed separately for text
  // over red or teal banners. These thresholds are suggestions for review.
  function summarize(pixels) {
    const colors = new Uint16Array(512);
    let bright = 0, tinted = 0, count = 0;
    for (let y = 15; y < 165; y += 1) {
      for (let x = 32; x < 320; x += 1) {
        const i = 4 * (320 * y + x);
        const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
        if (y < 50 && x >= 221) {
          if (Math.min(r, g, b) > 175) bright++;
          if (r > g + 50 && r > b + 40 || g > r + 40 && b > r + 25) tinted++;
        } else if (x < 288 && !(x % 4 || y % 4)) {
          colors[((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)]++;
          count++;
        }
      }
    }
    return { colors, count, banners: bright >= 14 && tinted >= 50 };
  }

  function difference(a, b) {
    let changed = 0;
    for (let i = 0; i < a.colors.length; i++) changed += Math.abs(a.colors[i] - b.colors[i]);
    return changed / (2 * a.count);
  }

  function slice(start, end, masks) {
    const trimmed = masks.filter(m => m[4] < end && m[5] > start)
      .map(m => [...m.slice(0, 4), Math.max(start, m[4]), Math.min(end, m[5])]);
    return { start, end, masks: trimmed, reviewed: false };
  }

  function drafts(duration, frames = []) {
    const cuts = [0], windows = [];
    for (const { time, change, banners } of frames) {
      if (change > 0.65 && time - cuts.at(-1) >= 8 && duration - time >= 8) {
        cuts.push(round(time - step / 2));
      }
      if (!banners) continue;
      const last = windows.at(-1);
      if (last && last[5] >= time - step) last[5] = time + step;
      else windows.push([...feed, time - step, time + step]);
    }
    const masks = [...template.map(box => [...box, 0, duration]), ...windows];
    return cuts.map((start, i) => slice(start, cuts[i + 1] ?? duration, masks));
  }

  function youtubeId(input) {
    try {
      const url = new URL(input);
      const host = url.hostname.replace(/^(www|m|music)\./, "");
      const parts = url.pathname.split("/");
      let id;
      if (host === "youtu.be") id = parts[1];
      if (host === "youtube.com") {
        id = parts[1] === "watch" ? url.searchParams.get("v") :
          ["shorts", "live", "embed"].includes(parts[1]) && parts[2];
      }
      return /^https?:$/.test(url.protocol) && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : "";
    } catch { return ""; }
  }

  // Subtract already scheduled footage without joining the two sides of a cut.
  // Leave untouched edits intact. Any new boundary needs a fresh review.
  function excludeUsed(clips, used) {
    return used.reduce((remaining, cut) => remaining.flatMap(c => {
      if (c.end <= cut.start || c.start >= cut.end) return [c];
      const parts = [];
      if (c.start < cut.start) parts.push(slice(c.start, cut.start, c.masks));
      if (c.end > cut.end) parts.push(slice(cut.end, c.end, c.masks));
      // Dropping a reserved interval can leave a few frames of a replay.
      return parts.filter(part => part.end - part.start >= 1);
    }), clips);
  }

  function matchNumber(value) {
    return String(value ?? "").trim().match(/^(?:(?:https?:\/\/)?(?:www\.)?vlr\.gg\/)?([1-9]\d*)(?:[/?#].*)?$/i)?.[1] || "";
  }

  // Check the start and end, plus both sides of every timed mask or POV change.
  function checkpoints({ start, end, masks }) {
    const times = new Set([start, Math.max(start, round(end - 0.04))]);
    for (const box of masks) {
      for (const t of box.slice(4)) {
        if (t <= start || t >= end) continue;
        times.add(Math.max(start, round(t - 0.04)));
        times.add(Math.min(round(end - 0.001), round(t + 0.04)));
      }
    }
    return [...times].sort((a, b) => a - b);
  }

  function findPlayer(input, players) {
    const value = input.trim().toLowerCase();
    if (!value) return;
    const byId = players.find(p => p.id === value);
    if (byId) return byId;
    const matches = players.filter(p => [p.name, ...(p.aliases || [])].some(n => n.toLowerCase() === value));
    if (matches.length === 1) return matches[0];
  }

  function entry({ start, end, masks, info }, source) {
    const blurs = [], hide = [];
    for (const m of masks) {
      if (m[2] === 100 && m[3] === 100) hide.push(m.slice(4));
      else blurs.push(m);
    }
    return { ...info, clip: { ...source, start, end }, blurs, hide, tags: [] };
  }

  function parseDrafts(rows, duration) {
    if (!Array.isArray(rows) || !rows.length) throw new Error("Expected a list of clips.");
    let previous = 0;
    return rows.map(({ clip, blurs = [], hide = [], tags = [], reviewed, matchId, round, map, agent, event, player }) => {
      const { start, end } = clip;
      if (![start, end].every(Number.isFinite) || start < previous || end <= start || end > duration) {
        throw new Error("Clip times must be ordered, non-overlapping and inside the selected video.");
      }
      previous = end;
      if (!Array.isArray(tags) || tags.length) throw new Error("Moving tags need to be edited in puzzles.js.");
      const boxes = [...blurs, ...hide.map(pair => [...blackout, ...pair])].map(box => {
        if (!Array.isArray(box) || ![4, 6].includes(box.length) || !box.every(Number.isFinite)) {
          throw new Error("Check the mask format.");
        }
        const [x, y, w, h, from = start, to = end] = box;
        if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 100.001 || y + h > 100.001 || from >= to) {
          throw new Error("Check the mask coordinates and times.");
        }
        return [x, y, w, h, from, to];
      });
      const result = { ...slice(start, end, boxes), reviewed: reviewed === true };
      if (matchId || round || map || agent || event || player) {
        result.info = { matchId: matchNumber(matchId), round: Number(round) || null,
          map: String(map || ""), agent: String(agent || ""), event: String(event || ""),
          player: { id: String(player?.id || ""), name: String(player?.name || "") } };
      }
      return result;
    });
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { summarize, difference, drafts, slice, youtubeId, entry, parseDrafts, excludeUsed, matchNumber, findPlayer, checkpoints };
    return;
  }

  const $ = id => document.getElementById(id);
  const media = $("media"), overlay = $("overlay");
  const status = text => { $("status").textContent = text; };
  let file, clips = [], index = 0, maskIndex = 0, drawing;
  const current = () => clips[index];
  const mask = () => current().masks[maskIndex];
  const duration = () => round(media.duration);
  const checks = window.ClipChecks;
  const source = () => {
    const credit = $("credit").value.trim();
    const youtube = youtubeId($("youtube").value.trim());
    return { credit, ...(youtube && { youtube }), ...(file && { file: encodeURIComponent(file.name) }) };
  };
  const scheduled = () => window.PUZZLES.filter(p => checks.sameSource(source(), p.clip));
  const overlaps = (c, p) => c.start < p.clip.end && p.clip.start < c.end;
  const fields = ["matchId", "round", "map", "agent", "event", "pro"];
  for (const kind of ["map", "agent"]) {
    $(kind).append(new Option("Select…", ""), ...Object.keys(window.INTEL[kind + "s"]).map(name => new Option(name, name)));
  }
  $("events").append(...Object.keys(window.INTEL.events).map(name => new Option(name, name)));
  $("roster").append(...window.PLAYERS.map(p => new Option(p.name + " · " + p.teams.at(-1), p.id)));

  function problems(c) {
    const candidate = entry(c, source());
    const others = clips.filter(other => other !== c && other.reviewed).map(other => entry(other, source()));
    const errors = checks.issues(candidate, [...window.PUZZLES, ...others]);
    const player = window.PLAYERS.find(p => p.id === candidate.player?.id);
    if (candidate.player?.id && player?.name !== candidate.player.name) errors.push("Select a player from the roster.");
    if (!Object.hasOwn(window.INTEL.agents, candidate.agent) || !Object.hasOwn(window.INTEL.maps, candidate.map)
        || !candidate.event) errors.push("Confirm the agent, map and event.");
    if ($("youtube").value.trim() && !candidate.clip.youtube) errors.push("Check the YouTube URL.");
    if (!c.masks.some(m => m[4] <= c.start && c.start < m[5]) ||
        c.masks.some(m => m[2] === 100 && m[3] === 100 && m[4] <= c.start && c.start < m[5])) {
      errors.push("Start on a visible, masked frame.");
    }
    return errors;
  }

  let stillURL, version = 0;
  function resetStill() {
    version++;
    if (stillURL) URL.revokeObjectURL(stillURL);
    stillURL = null;
    $("still-preview").hidden = $("still-download").hidden = true;
    $("capture").disabled = false;
  }

  function review() {
    const c = current(), info = c.info || {};
    const issues = problems(c);
    const match = $("match-link"), profile = $("pro-link");
    match.hidden = !info.matchId;
    match.href = "https://www.vlr.gg/" + info.matchId;
    profile.hidden = !info.player?.id;
    profile.href = "https://www.vlr.gg/player/" + info.player?.id;
    profile.textContent = "Check " + (info.player?.name || "player") + " on VLR";
    if (!stillURL && !c.reviewed) issues.push("Preview the masked first frame before approving.");
    $("issues").replaceChildren(...issues.map(textContent => Object.assign(document.createElement("li"), { textContent })));
    $("reviewed").disabled = issues.length > 0 && !c.reviewed;
    $("reviewed").checked = c.reviewed;
    $("still-download").download = stillName(c);
  }

  function stillName(c) {
    const { matchId, map, round, player } = c.info || {};
    return matchId && Object.hasOwn(window.INTEL.maps, map) && round && player?.id
      ? `${matchId}-${map}-${round}-${player.id}.jpg` : `frame-${c.start}.jpg`;
  }

  $("capture").onclick = async () => {
    const requested = version;
    $("capture").disabled = true;
    try {
      const still = await window.captureStill(file, entry(current(), source()));
      if (version !== requested) return;
      resetStill();
      stillURL = URL.createObjectURL(still);
      $("still-preview").src = $("still-download").href = stillURL;
      $("still-preview").hidden = $("still-download").hidden = false;
      review();
      status("Check the masked still and save the JPEG for this puzzle.");
    } catch (error) {
      if (version === requested) status(error.message);
    } finally {
      if (version === requested) $("capture").disabled = false;
    }
  };

  for (const id of fields) $(id).oninput = () => {
    const p = findPlayer($("pro").value, window.PLAYERS);
    current().info = {
      matchId: matchNumber($("matchId").value), round: $("round").valueAsNumber || null,
      map: $("map").value, agent: $("agent").value, event: $("event").value.trim(),
      player: { id: p?.id || "", name: p?.name || $("pro").value.trim() },
    };
    current().reviewed = false;
    render();
  };

  $("exclude").onclick = () => {
    const next = excludeUsed(clips, scheduled().map(p => p.clip));
    if (!next.length) return status("No unused ranges of at least one second remain.");
    if (!confirm("Remove scheduled footage and leftover fragments under one second? Changed ranges will need their play details and review again.")) return;
    clips = next;
    select(0);
    status("Scheduled footage excluded. Check the new clip boundaries.");
  };

  function draw(box, selected) {
    const rect = document.createElement("div");
    const [x, y, w, h] = box;
    Object.assign(rect.style, { left: x + "%", top: y + "%", width: w + "%", height: h + "%" });
    if (selected) rect.className = "selected";
    overlay.append(rect);
  }

  function showFrame() {
    if (!current() || $("workspace").disabled) return;
    const t = media.currentTime;
    $("time").textContent = t.toFixed(2) + "s";
    $("seek").value = t;
    overlay.replaceChildren();
    if ($("show").checked) current().masks.forEach((m, i) => {
      if (t >= m[4] && t < m[5]) draw(m, maskIndex === i);
    });
    if (drawing?.box) draw(drawing.box, true);
    if (t >= current().end && !media.paused) media.pause();
  }

  function seek(t) {
    media.pause();
    media.currentTime = clamp(t, current().start, current().end);
    showFrame();
  }

  function render() {
    const c = current();
    const used = scheduled();
    let conflicts = 0;
    $("clips").replaceChildren(...clips.map((item, i) => {
      const conflict = used.find(p => overlaps(item, p));
      if (conflict) conflicts++;
      const marker = conflict ? "Overlaps #" + conflict.id + " · " : item.reviewed ? "✓ " : "";
      return new Option(`${marker}#${i + 1} · ${item.start}–${item.end}s`, i);
    }));
    $("exclude").hidden = !conflicts;
    $("exclude").textContent = `Exclude scheduled footage (${conflicts} affected)`;
    $("clips").value = index;
    $("start").value = $("seek").min = c.start;
    $("end").value = $("seek").max = c.end;
    $("merge").disabled = index === clips.length - 1;
    $("checkpoints").replaceChildren(...checkpoints(c).map((time, i, all) => {
      const button = document.createElement("button");
      button.className = "pill";
      const label = i === 0 ? "Start · " : i === all.length - 1 ? "End · " : "";
      button.textContent = label + time + "s";
      button.onclick = () => {
        $("show").checked = true;
        seek(time);
      };
      return button;
    }));
    $("masks").replaceChildren(...c.masks.map((m, i) => {
      const title = m[2] === 100 && m[3] === 100 ? "Blackout" : `Mask ${i + 1}`;
      return new Option(`${title} · ${m[4]}–${m[5]}s`, i);
    }));
    $("masks").value = maskIndex;
    $("from").value = mask()?.[4] ?? "";
    $("until").value = mask()?.[5] ?? "";
    for (const id of ["masks", "from", "until", "remove"]) $(id).disabled = !mask();
    review();
    const count = clips.filter(c => c.reviewed).length;
    $("save").disabled = !count;
    $("save").textContent = count ? `Download reviewed (${count})` : "Download reviewed clips";
    showFrame();
  }

  function select(i) {
    resetStill();
    index = i;
    maskIndex = 0;
    const info = current().info || {};
    for (const id of fields) $(id).value = info[id] ?? "";
    $("pro").value = info.player?.name || "";
    if (info.player?.id && findPlayer($("pro").value, window.PLAYERS)?.id !== info.player.id) {
      $("pro").value = info.player.id;
    }
    seek(current().start);
    render();
  }

  $("source").onchange = () => {
    const selected = $("source").files[0];
    if (!selected) return;
    if (file) {
      $("youtube").value = $("credit").value = "";
    }
    resetStill();
    file = selected;
    $("workspace").disabled = $("workspace").hidden = $("scan").disabled = true;
    if (media.src) URL.revokeObjectURL(media.src);
    media.src = URL.createObjectURL(file);
    status("Opening video…");
  };
  media.onloadedmetadata = () => {
    if (!Number.isFinite(duration()) || duration() <= 0 || !media.videoWidth) {
      status("Choose a video with a known duration.");
      return;
    }
    clips = drafts(duration());
    $("workspace").disabled = $("workspace").hidden = $("scan").disabled = false;
    $("manual").hidden = true;
    select(0);
    status("Scan to suggest cuts and kill-feed masks, or start editing manually. Check all masks before export.");
  };
  media.onerror = () => status("This video could not be read. Try a browser-compatible MP4 or WebM.");

  // Seek the local source directly. Avoid storing decoded frames for long compilations.
  function sample(t, signal) {
    if (media.currentTime === t && !media.seeking && media.readyState >= 2) return;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timeout);
        media.removeEventListener("seeked", ready);
        media.removeEventListener("error", fail);
        signal.removeEventListener("abort", fail);
      };
      const ready = () => { cleanup(); resolve(); };
      const fail = () => { cleanup(); reject(new Error("Cannot read frame")); };
      const timeout = setTimeout(fail, 15000);
      media.addEventListener("seeked", ready);
      media.addEventListener("error", fail);
      signal.addEventListener("abort", fail);
      media.currentTime = t;
    });
  }

  $("scan").onclick = async () => {
    if (!confirm("Replace the current clip suggestions and edits if the scan succeeds?")) return;
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 180;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const controller = new AbortController();
    const progress = $("progress");
    progress.max = duration();
    progress.value = 0;
    $("cancel").onclick = () => controller.abort();
    $("cancel").hidden = progress.hidden = false;
    $("scan").disabled = $("source").disabled = $("workspace").disabled = true;
    media.pause();
    overlay.replaceChildren();
    status("Sampling every half second. Your existing edits stay in place until the scan finishes.");
    const frames = [];
    let previous;
    try {
      for (let time = 0; time < duration(); time += step) {
        await sample(time, controller.signal);
        ctx.drawImage(media, 0, 0, 320, 180);
        const frame = summarize(ctx.getImageData(0, 0, 320, 180).data);
        const change = previous ? difference(previous, frame) : 0;
        frames.push({ time, change, banners: frame.banners });
        previous = frame;
        progress.value = time;
      }
      clips = drafts(duration(), frames);
      index = 0;
      status(`Suggested ${clips.length} clip(s). Check boundaries and masks, especially the kill feed and moving tags.`);
    } catch {
      status(controller.signal.aborted ? "Scan cancelled. Edits preserved." : "Scan failed. You can still edit manually.");
    } finally {
      $("cancel").hidden = progress.hidden = true;
      $("scan").disabled = $("source").disabled = $("workspace").disabled = false;
      select(index);
    }
  };

  $("play").onclick = async () => {
    if (!media.paused) return media.pause();
    if (media.currentTime >= current().end - 0.03) seek(current().start);
    try { await media.play(); } catch { status("Playback failed. Try another file."); }
  };
  let animation;
  function tick() {
    showFrame();
    if (!media.paused) animation = requestAnimationFrame(tick);
  }
  media.onplay = () => {
    $("play").textContent = "Pause";
    animation = requestAnimationFrame(tick);
  };
  media.onpause = () => {
    $("play").textContent = "Play clip";
    cancelAnimationFrame(animation);
  };
  media.ontimeupdate = media.onseeked = $("show").onchange = showFrame;
  $("seek").oninput = () => seek($("seek").valueAsNumber);
  $("back").onclick = () => seek(media.currentTime - 0.1);
  $("forward").onclick = () => seek(media.currentTime + 0.1);
  $("clips").onchange = () => select(+$("clips").value);
  $("split").onclick = () => {
    const { start, end, masks } = current(), t = round(media.currentTime);
    if (t <= start || t >= end) return status("Move inside the clip to split it.");
    clips.splice(index, 1, slice(start, t, masks), slice(t, end, masks));
    select(index + 1);
  };
  $("merge").onclick = () => {
    const a = current(), b = clips[index + 1];
    clips.splice(index, 2, slice(a.start, b.end, [...a.masks, ...b.masks]));
    select(index);
  };
  $("start").onchange = $("end").onchange = () => {
    const start = round($("start").valueAsNumber), end = round($("end").valueAsNumber);
    if (!(start >= (clips[index - 1]?.end ?? 0) && start < end && end <= (clips[index + 1]?.start ?? duration()))) {
      status("Choose a valid range that does not overlap another clip.");
      return render();
    }
    const c = current();
    const masks = c.masks.map(m => [...m.slice(0, 4), m[4] === c.start ? start : m[4], m[5] === c.end ? end : m[5]]);
    clips[index] = { ...slice(start, end, masks), info: c.info };
    select(index);
  };

  function editMask(i) {
    resetStill();
    current().reviewed = false;
    maskIndex = i;
    $("show").checked = true;
    render();
  }
  $("masks").onchange = () => {
    maskIndex = +$("masks").value;
    seek(mask()[4]);
    render();
  };
  $("from").onchange = $("until").onchange = () => {
    const a = round($("from").valueAsNumber), b = round($("until").valueAsNumber);
    if (!(current().start <= a && a < b && b <= current().end)) {
      status("Set the mask times inside the selected clip.");
      return render();
    }
    mask().splice(4, 2, a, b);
    seek(a);
    editMask(maskIndex);
  };
  $("remove").onclick = () => {
    current().masks.splice(maskIndex, 1);
    editMask(0);
  };
  function addMask(box) {
    const c = current();
    c.masks.push([...box, c.start, c.end]);
    editMask(c.masks.length - 1);
  }
  $("blackout").onclick = () => addMask(blackout);

  function point(event) {
    const rect = overlay.getBoundingClientRect();
    return [clamp((event.clientX - rect.x) / rect.width * 100, 0, 100),
      clamp((event.clientY - rect.y) / rect.height * 100, 0, 100)];
  }
  overlay.onpointerdown = event => {
    if ($("workspace").disabled || !event.isPrimary || event.button !== 0) return;
    media.pause();
    overlay.setPointerCapture(event.pointerId);
    drawing = { origin: point(event) };
  };
  overlay.onpointermove = event => {
    if (!drawing || !event.isPrimary) return;
    const [x, y] = drawing.origin, [a, b] = point(event);
    drawing.box = [Math.min(x, a), Math.min(y, b), Math.abs(x - a), Math.abs(y - b)].map(round);
    showFrame();
  };
  overlay.onpointerup = event => {
    if (!drawing || !event.isPrimary) return;
    const box = drawing.box;
    drawing = null;
    if (box && box[2] > 0.2 && box[3] > 0.2) addMask(box);
    else showFrame();
  };
  overlay.onpointercancel = () => { drawing = null; showFrame(); };
  $("reviewed").onchange = () => {
    current().reviewed = $("reviewed").checked && Boolean(stillURL) && !problems(current()).length;
    render();
  };

  function download(items, draft = false) {
    const input = $("youtube").value.trim(), youtube = youtubeId(input);
    if ((!file || input) && !youtube) return status("Enter a valid YouTube video link.");
    if (!draft) {
      const invalid = items.find(c => !c.reviewed || problems(c).length);
      if (invalid) return status(`Recheck clip #${clips.indexOf(invalid) + 1} before exporting.`);
    }
    const rows = items.map(c => draft ? { ...entry(c, source()), reviewed: c.reviewed }
      : { ...entry(c, source()), still: "stills/" + stillName(c) });
    const json = JSON.stringify(rows, null, 2);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    link.download = draft ? "clip-drafts.json" : "clip-ranges.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  $("import").onchange = async () => {
    const input = $("import").files[0];
    if (!input) return;
    const original = file;
    try {
      const json = JSON.parse(await input.text());
      if (file !== original || $("workspace").disabled) return;
      const rows = json.rows ?? json;
      const imported = parseDrafts(rows, duration());
      const selected = { file: encodeURIComponent(file.name) };
      if (rows.some(row => row.clip.file && !checks.sameSource(row.clip, selected))) {
        throw new Error("The draft names a different video. Open the matching file.");
      }
      if (json.duration && Math.abs(json.duration - duration()) > 0.01) {
        throw new Error("The video duration differs from this scan.");
      }
      if (!confirm("Replace the current ranges and masks with the selected drafts?")) return;
      const source = rows[0].clip;
      $("youtube").value = /^[\w-]{11}$/.test(source.youtube) ? "https://www.youtube.com/watch?v=" + source.youtube : "";
      $("credit").value = source.credit || "";
      clips = imported;
      // A play may have been scheduled since the draft was saved.
      for (const c of clips) if (c.reviewed && problems(c).length) c.reviewed = false;
      select(0);
      status(`Loaded ${clips.length} clip(s). Check the timing against the selected video.`);
    } catch (error) {
      status("Could not load drafts. " + error.message);
    } finally { $("import").value = ""; }
  };
  $("draft").onclick = () => download(clips, true);
  $("save").onclick = () => download(clips.filter(c => c.reviewed));
  $("youtube").oninput = () => {
    if (!current() || $("workspace").disabled) return;
    for (const c of clips) c.reviewed = false;
    render();
  };
  $("compilation").onclick = () => {
    $("youtube").value = "https://www.youtube.com/watch?v=RIk9HWTy_9w";
    $("youtube").oninput();
  };
  $("range").onclick = () => {
    const a = round($("manualStart").valueAsNumber), b = round($("manualEnd").valueAsNumber);
    if (!(a >= 0 && b > a)) return status("Choose a valid start and end time.");
    download([slice(a, b, [])], true);
  };
})();
