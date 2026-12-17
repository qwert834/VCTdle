(() => {
  "use strict";

  const make = (tag, props = {}) => Object.assign(document.createElement(tag), props);
  const button = (textContent, onclick) => make("button", { type: "button", className: "pill", textContent, onclick });
  const clock = (time) => `${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, "0")}`;

  // A track is one appearance of a moving name, sampled at keyframes in source time.
  function position(track, time) {
    if (!track.length || time < track[0][0]) return null;
    const i = track.findIndex(([at]) => at >= time);
    if (i < 0) return null;
    if (i === 0) return track[0].slice(1);
    const a = track[i - 1], b = track[i];
    const fraction = (time - a[0]) / (b[0] - a[0]);
    return a.slice(1).map((value, j) => value + (b[j + 1] - value) * fraction);
  }

  function localPlayer(host, src, { clip, blurs = [], tags = [], hide = [], canUnmute = false }, fail) {
    // Only the composited frame is visible. The original cannot flash through on a seek.
    const video = make("video", { muted: true, playsInline: true, preload: "auto" });
    const frame = make("canvas", { className: "clip-frame" });
    frame.setAttribute("aria-label", "Tournament clip");
    const ctx = frame.getContext("2d", { alpha: false });
    const start = clip.start ?? 0;
    let end, finished = false, revealed = false, unmuteAllowed = Boolean(canUnmute), animation;

    const play = button("Play", toggle);
    const sound = button("Unmute", () => {
      if (!unmuteAllowed) return;
      video.muted = !video.muted;
      sound.textContent = video.muted ? "Unmute" : "Mute";
    });
    sound.hidden = !unmuteAllowed;
    const big = button("", toggle);
    big.className = "clip-play";
    big.hidden = true;
    big.tabIndex = -1; // the controls have a Play button for the keyboard
    big.setAttribute("aria-label", "Play");
    const seek = make("input", { type: "range", min: 0, step: 0.01, value: 0 });
    seek.setAttribute("aria-label", "Clip position");
    const time = make("span", { textContent: "Loading…" });
    const controls = make("div", { className: "clip-controls" });
    play.disabled = seek.disabled = true;
    controls.append(play, seek, time, sound);
    host.replaceChildren(frame, big, controls);

    function block([x, y, w, h]) {
      const sx = frame.width / 100, sy = frame.height / 100;
      ctx.fillRect(Math.floor(x * sx), Math.floor(y * sy), Math.ceil(w * sx) + 1, Math.ceil(h * sy) + 1);
    }

    function draw(at) {
      if (video.seeking || video.readyState < 2 || at < start || at >= end) return;
      if (!revealed && hide.some(([from, to]) => at >= from && at < to)) {
        ctx.clearRect(0, 0, frame.width, frame.height);
        return;
      }
      ctx.drawImage(video, 0, 0, frame.width, frame.height);
      if (revealed) return;
      for (const box of blurs) {
        if (box.length === 4 || (at >= box[4] && at < box[5])) block(box);
      }
      for (const track of tags) {
        const box = position(track, at);
        if (box) block(box);
      }
    }

    function progress(value) {
      seek.value = value;
      time.textContent = `${clock(value)} / ${clock(end - start)}`;
      seek.setAttribute("aria-valuetext", time.textContent);
    }

    function finish() {
      video.pause();
      finished = true;
      play.textContent = "Replay";
      progress(end - start);
    }

    function tick(_, metadata) {
      if (video.paused) return;
      const at = metadata?.mediaTime ?? video.currentTime;
      if (at >= end || video.currentTime >= end) return finish();
      draw(at);
      progress(Math.max(0, video.currentTime - start));
      animation = video.requestVideoFrameCallback?.(tick) ?? requestAnimationFrame(tick);
    }

    function jump(value) {
      finished = false;
      play.textContent = video.paused ? "Play" : "Pause";
      video.currentTime = start + value;
      progress(value);
    }

    async function toggle() {
      if (play.disabled) return;
      if (!video.paused) return video.pause();
      if (finished) jump(0);
      try {
        await video.play();
      } catch (error) {
        if (error.name !== "AbortError") fail("Playback failed. Try a browser-compatible video file.");
      }
    }

    frame.onclick = toggle;
    seek.oninput = () => seek.valueAsNumber >= end - start ? finish() : jump(seek.valueAsNumber);
    video.onloadedmetadata = () => {
      end = Math.min(clip.end ?? Infinity, video.duration);
      if (!(start >= 0 && start < end && Number.isFinite(end))) {
        return fail("This file does not contain the requested clip. Choose the original video.");
      }
      frame.width = video.videoWidth;
      frame.height = video.videoHeight;
      seek.max = end - start;
      play.disabled = seek.disabled = big.hidden = false;
      jump(0);
    };
    video.onloadeddata = video.onseeked = () => draw(video.currentTime);
    video.onplay = () => {
      big.hidden = true;
      play.textContent = "Pause";
      tick();
    };
    video.onpause = () => {
      if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(animation);
      else cancelAnimationFrame(animation);
      big.hidden = false;
      if (!finished) play.textContent = "Play";
    };
    video.onvolumechange = () => {
      if (!unmuteAllowed && !video.muted) video.muted = true;
      sound.textContent = video.muted ? "Unmute" : "Mute";
    };
    video.onended = finish;
    video.onerror = () => fail("Couldn’t play this file. Choose a local copy of the original video.");
    video.src = src;

    return {
      canReveal: Boolean(blurs.length || tags.length || hide.length),
      showNames(on) {
        revealed = on;
        ctx.clearRect(0, 0, frame.width, frame.height);
        draw(video.currentTime);
      },
      setCanUnmute(allowed) {
        unmuteAllowed = Boolean(allowed);
        sound.hidden = !unmuteAllowed;
        if (!unmuteAllowed) {
          video.muted = true;
          sound.textContent = "Unmute";
        }
      },
      pause() { video.pause(); },
      reset() {
        video.pause();
        video.muted = true;
        sound.textContent = "Unmute";
        if (end) jump(0);
      },
      dispose() {
        video.pause();
        video.onerror = null;
        video.removeAttribute("src");
        video.load();
      },
    };
  }

  // YouTube embeds must remain unobstructed. Load the native player only on request.
  // Until sound is allowed, YouTube's own controls are left out, because they can unmute and show captions.
  function youtubePlayer(host, clip, fail, canUnmute = true) {
    const slot = make("div", { className: "clip-message", textContent: "Loading YouTube…" });
    host.replaceChildren(slot);
    let player;
    const message = "YouTube couldn’t load this clip. Check your connection or use a local copy.";
    const timeout = setTimeout(() => fail(message), 12000);
    function load() {
      if (!slot.isConnected) return;
      player = new YT.Player(slot, {
        videoId: clip.youtube, width: "100%", height: "100%",
        playerVars: { origin: location.origin, playsinline: 1, rel: 0, ...(!canUnmute && { controls: 0, disablekb: 1 }) },
        events: {
          onReady({ target }) {
            clearTimeout(timeout);
            target.mute();
            target.cueVideoById({ videoId: clip.youtube, startSeconds: clip.start ?? 0, endSeconds: clip.end });
          },
          onStateChange({ target }) { if (!canUnmute) target.mute(); },
          onError: () => fail(message),
        },
      });
    }
    if (window.YT?.Player) load();
    else {
      window.onYouTubeIframeAPIReady = load;
      document.head.append(make("script", {
        src: "https://www.youtube.com/iframe_api",
        onerror: () => { if (slot.isConnected) fail(message); },
      }));
    }
    return {
      canUnmute,
      pause() { player?.pauseVideo?.(); },
      dispose() { clearTimeout(timeout); player?.destroy(); },
    };
  }

  window.createPlayer = (host, options) => {
    const { clip } = options;
    let current, objectURL, revealed = false;
    let solved = Boolean(options.solved), unmuteAllowed = solved || Boolean(options.canUnmute);

    function select(player) {
      current?.dispose();
      if (objectURL) {
        URL.revokeObjectURL(objectURL);
        objectURL = undefined;
      }
      current = player();
      current?.showNames?.(revealed);
      current?.setCanUnmute?.(unmuteAllowed);
      host.dispatchEvent(new Event("maskchange"));
    }

    const youtube = () => select(() => youtubePlayer(host, clip, sources, unmuteAllowed));
    // YouTube can't apply our masks, so it waits for the answer unless the video itself is censored.
    const youtubeAllowed = () => Boolean(clip.youtube && (solved || clip.censored));

    function sources(message) {
      select(() => {
        const panel = make("div", { className: "clip-message" });
        const prompt = youtubeAllowed()
          ? "Use your own copy or watch the original on YouTube."
          : "Choose the original video file to watch with names hidden, or keep guessing without the clip.";
        const text = make("p", { textContent: message || prompt });
        text.setAttribute("role", "status");
        const picker = make("input", { type: "file", accept: "video/*", hidden: true });
        picker.onchange = () => {
          const file = picker.files[0];
          if (!file) return;
          select(() => {
            objectURL = URL.createObjectURL(file);
            return localPlayer(host, objectURL, { ...options, canUnmute: unmuteAllowed }, sources);
          });
        };
        const local = button("Use local copy", () => picker.click());
        local.classList.add("filled");
        panel.append(text, picker, local);
        if (youtubeAllowed()) {
          panel.append(button("Load YouTube clip", youtube));
        }
        host.replaceChildren(panel);
      });
    }

    if (clip.file) select(() => localPlayer(host, clip.file, { ...options, canUnmute: unmuteAllowed }, sources));
    else if (clip.censored && clip.youtube) youtube();
    else sources();
    return {
      get canReveal() { return solved && Boolean(current?.canReveal); },
      showNames(on) {
        if (!solved) return;
        revealed = on;
        current?.showNames?.(on);
      },
      setAccess(access) {
        const newlySolved = !solved && access.solved;
        solved = Boolean(access.solved);
        unmuteAllowed = solved || Boolean(access.canUnmute);
        // Its controls are fixed when it loads, so load it again once they change.
        if (current && "canUnmute" in current && current.canUnmute !== unmuteAllowed) return youtube();
        current?.setCanUnmute?.(unmuteAllowed);
        // A YouTube iframe can't apply our name masks. Only offer it once the
        // answer is known, even if sound became available several turns ago.
        if (newlySolved && !current && clip.youtube) sources();
      },
      pause() { current?.pause?.(); },
      reset() {
        if (current?.reset) current.reset();
        else sources();
      },
    };
  };
})();
