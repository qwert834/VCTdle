// Shared by the clip editor and the published puzzle checks. Times are source seconds.
globalThis.ClipChecks = (() => {
  "use strict";

  const vlrId = id => typeof id === "string" && /^[1-9]\d*$/.test(id);
  const mapName = map => typeof map === "string" ? map.trim().toLowerCase() : "";
  const videoId = id => typeof id === "string" && /^[\w-]{11}$/.test(id);
  const interval = (a, b) => Number.isFinite(a) && Number.isFinite(b) && a >= 0 && a < b;

  // An editor export uses encodeURIComponent(file.name). Published clips may use a folder.
  function filename(file) {
    if (typeof file !== "string") return "";
    try {
      const path = decodeURIComponent(file.trim().split(/[?#]/)[0]).replaceAll("\\", "/");
      if (/^(?:\w+:|\/\/)/.test(path)) return "";
      const name = path.split("/").pop().normalize().toLowerCase();
      return /^.+\.(mp4|webm|mov|m4v|ogv)$/.test(name) ? name : "";
    } catch { return ""; }
  }

  function sameSource(a, b) {
    const file = filename(a?.file);
    return (file !== "" && file === filename(b?.file)) ||
      (videoId(a?.youtube) && a.youtube === b?.youtube);
  }

  // Coverage can only be lost at the start or when a covering interval ends.
  // Apply the same check to time, then to x and y for combined full-frame blackouts.
  function covered(ranges, [start, end], ...axes) {
    const cuts = new Set([start]);
    for (const [, stop] of ranges) if (start < stop && stop < end) cuts.add(stop);
    for (const at of cuts) {
      const active = ranges.filter(([a, b]) => a <= at && at < b);
      if (!active.length || (axes.length && !covered(active.map(r => r.slice(2)), ...axes))) return false;
    }
    return true;
  }

  function masks({ blurs = [], hide = [], tags = [] }, start, end) {
    if (![blurs, hide, tags].every(Array.isArray)) return "Use lists for masks, blackouts and moving tags.";
    const boxes = [], tracks = [];
    const valid = ([x, y, w, h]) => [x, y, w, h].every(Number.isFinite) &&
      x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 100.001 && y + h <= 100.001;
    for (const box of blurs) {
      if (!Array.isArray(box) || ![4, 6].includes(box.length) || !valid(box) ||
          (box.length === 6 && !interval(box[4], box[5]))) return "Check mask coordinates and times.";
      const [x, y, w, h, a = start, b = end] = box;
      boxes.push([a, b, x, x + w, y, y + h]);
    }
    for (const span of hide) {
      if (!Array.isArray(span) || span.length !== 2 || !interval(...span)) return "Check blackout times.";
      boxes.push([...span, 0, 100, 0, 100]);
    }
    for (const track of tags) {
      if (!Array.isArray(track) || track.length < 2) return "Give each moving tag at least two keyframes.";
      let previous;
      for (const point of track) {
        if (!Array.isArray(point) || point.length !== 5 || !valid(point.slice(1)) ||
            !Number.isFinite(point[0]) || point[0] < 0 || (previous && point[0] <= previous[0])) {
          return "Check moving tag coordinates and put keyframes in increasing time order.";
        }
        if (previous && point.slice(1).every((n, i) => n === previous[i + 1])) {
          const [t, x, y, w, h] = point;
          boxes.push([previous[0], t, x, x + w, y, y + h]);
        }
        previous = point;
      }
      tracks.push([track[0][0], track.at(-1)[0]]);
    }
    if (!covered([...boxes, ...tracks], [start, end])) return "Cover the entire clip with masks or blackouts. Some time is unmasked.";
    if (covered(boxes, [start, end], [0, 100], [0, 100])) return "The entire clip is blacked out.";
  }

  function issues(candidate, others = []) {
    const problems = [];
    const { matchId, map, round, player, clip } = candidate ?? {};
    const { start, end, file, youtube, censored } = clip ?? {};
    const timed = interval(start, end);
    if (!vlrId(matchId)) problems.push("Enter the numeric VLR match ID.");
    if (!mapName(map)) problems.push("Choose the map.");
    if (!Number.isSafeInteger(round) || round < 1) problems.push("Enter a positive whole round number.");
    if (!vlrId(player?.id)) problems.push("Choose a player with a numeric VLR ID.");
    const identified = !problems.length;
    if (!file && !youtube) problems.push("Choose a local video or YouTube video.");
    if (file && !filename(file)) problems.push("Check the local video filename.");
    if (youtube && !videoId(youtube)) problems.push("Use an 11-character YouTube video ID.");
    if (!timed) problems.push("Start at or after zero and end after the start.");
    for (const other of others) {
      const label = other.id == null ? "another clip" : "puzzle #" + other.id;
      if (identified && matchId === other.matchId && mapName(map) === mapName(other.map) &&
          round === other.round && player.id === other.player?.id) {
        problems.push("This player’s play in that round is already in " + label + ".");
      }
      const source = other.clip;
      if (timed && sameSource(clip, source) && interval(source.start, source.end) &&
          start < source.end && source.start < end) problems.push("The footage overlaps " + label + ".");
    }
    // A censored video has its names covered in the picture itself.
    const maskIssue = timed && censored !== true && masks(candidate, start, end);
    if (maskIssue) problems.push(maskIssue);
    return problems;
  }

  return { issues, sameSource };
})();

if (typeof module !== "undefined" && module.exports) module.exports = globalThis.ClipChecks;
