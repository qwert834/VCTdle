(() => {
  "use strict";

  const make = (tag, props = {}) => Object.assign(document.createElement(tag), props);
  const button = (className, onclick) => make("button", { type: "button", className, onclick });
  const clock = (time) => `${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, "0")}`;

  // iPhones and iPads only change the volume with their own buttons, so the slider is left out there.
  // They can seem to accept a new volume and then put it back, hence the wait.
  const probe = make("video");
  probe.volume = 0.5;
  const setsVolume = new Promise((done) => setTimeout(() => done(probe.volume === 0.5)));

  // Firefox on Android can't draw a video on a canvas: it stays black (bugzilla.mozilla.org/show_bug.cgi?id=1526207).
  const drawsVideo = !/Android.*Firefox\//.test(globalThis.navigator?.userAgent ?? "");

  // The volume is remembered for the next clip. Clips still start muted.
  const VOLUME = "guess-the-pro:volume";
  function savedVolume() {
    try {
      const saved = Number(localStorage.getItem(VOLUME));
      return saved > 0 && saved <= 1 ? saved : 1;
    } catch { return 1; }
  }

  // Draws a reveal snippet on a see-through canvas. The top half of the snippet's picture is the
  // color and the bottom half is how solid each pixel is, since MP4 can't store transparency.
  function snippetCanvas(film) {
    const canvas = make("canvas", { className: "clip-snippet", width: film.videoWidth, height: film.videoHeight / 2 });
    const gl = canvas.getContext("webgl", { premultipliedAlpha: true });
    if (!gl) return;
    const program = gl.createProgram();
    for (const [type, code] of [
      [gl.VERTEX_SHADER, "attribute vec2 p; varying vec2 at; void main() { at = vec2(p.x + 1., 1. - p.y) / 2.; gl_Position = vec4(p, 0., 1.); }"],
      [gl.FRAGMENT_SHADER, `precision mediump float; varying vec2 at; uniform sampler2D film;
        void main() {
          float y = clamp(at.y, .002, .998) / 2.;
          float solid = smoothstep(.02, .98, texture2D(film, vec2(at.x, y + .5)).r);
          gl_FragColor = vec4(min(texture2D(film, vec2(at.x, y)).rgb, vec3(solid)), solid);
        }`],
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, code);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, "p");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [name, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
    return {
      canvas,
      draw() {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, film);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      },
      free() { gl.getExtension("WEBGL_lose_context")?.loseContext(); },
    };
  }

  function clipPlayer(host, src, { clip, canUnmute = false, transition }, fail) {
    // The uploaded file already covers names. The canvas holds the last frame during reveals.
    const video = make("video", { muted: true, playsInline: true, preload: "auto" });
    const frame = make("canvas");
    const direct = !drawsVideo;
    const shown = direct ? video : frame;
    shown.className = "clip-frame";
    shown.setAttribute("aria-label", "Tournament clip");
    const ctx = frame.getContext("2d", { alpha: false });
    const start = clip.start ?? 0;
    let end, finished = false, revealed = false, unmuteAllowed = Boolean(canUnmute), animation;
    // clip.reveal is the same clip with the names showing. It only loads once names are shown.
    let loaded = src, resume = { at: 0, playing: false }, wipe = false, revealBroken = false;
    // transition is the snippet that plays over the swap: { file, cover }, where cover is the
    // second at which it hides the whole picture. While holding, the blurred picture stays up.
    let holding = false, run = 0, snippetFile, stopSnippet;

    const play = button("clip-toggle", toggle);
    // The speaker mutes and unmutes. Its slider stands above it while it's pointed at (player.css).
    // On a touch screen the first tap opens the slider, so it only mutes once the slider is up.
    let opening = false;
    const sound = button("", () => {
      if (!unmuteAllowed || (opening && slides && !video.muted)) return;
      setMuted(!video.muted);
    });
    sound.onpointerdown = (event) => {
      opening = event.pointerType === "touch" && !speaker.contains(document.activeElement);
    };
    sound.onkeydown = () => { opening = false; };
    const speaker = make("div", { className: "clip-sound" });
    let kept = video.volume = savedVolume(); // what Unmute goes back to
    let slides = false;
    const volume = make("input", { type: "range", min: 0, max: 1, step: 0.05 });
    volume.setAttribute("aria-label", "Volume");
    const level = make("div", { className: "clip-level" });
    volume.oninput = () => {
      if (!unmuteAllowed) return;
      const loud = volume.valueAsNumber;
      if (loud) video.volume = loud;
      video.muted = !loud;
      showVolume();
    };
    volume.onchange = () => { // let go of
      if (!unmuteAllowed || !volume.valueAsNumber) return;
      kept = volume.valueAsNumber;
      try { localStorage.setItem(VOLUME, kept); } catch { /* not remembered */ }
    };
    setsVolume.then((can) => {
      slides = can;
      showVolume();
    });
    const big = button("clip-play", toggle);
    big.hidden = true;
    big.tabIndex = -1; // the controls have a Play button for the keyboard
    function showAction(action) {
      play.setAttribute("aria-label", action);
      play.title = action;
      big.setAttribute("aria-label", action);
    }
    showAction("Play");
    const seek = make("input", { type: "range", className: "clip-seek", min: 0, step: 0.01, value: 0 });
    seek.setAttribute("aria-label", "Clip position");
    const time = make("span", { textContent: "Loading…" });
    const controls = make("div", { className: "clip-controls" });
    play.disabled = seek.disabled = true;
    level.append(volume);
    speaker.append(sound, level);
    const fullscreen = button("clip-fullscreen", toggleFullscreen);
    const iphone = /iPhone|iPod/.test(globalThis.navigator?.userAgent ?? "");
    let expanded = false, native = false;
    function syncFullscreen() {
      const active = native || expanded || document.fullscreenElement === host;
      fullscreen.title = active ? "Exit fullscreen" : "Enter fullscreen";
      fullscreen.setAttribute("aria-label", fullscreen.title);
    }
    function expandInPage(on) {
      expanded = on;
      host.classList.toggle("clip-expanded", on);
      if (on) document.addEventListener("keydown", escapeExpanded);
      else document.removeEventListener("keydown", escapeExpanded);
      syncFullscreen();
    }
    function escapeExpanded(event) {
      if (event.key === "Escape") expandInPage(false);
    }
    function nativeEnded() {
      native = false;
      syncFullscreen();
      draw(video.currentTime);
      showVolume();
      showControls();
    }
    if (iphone) {
      video.addEventListener("webkitendfullscreen", nativeEnded);
      // The locked player has no system dismissal gesture. Keep the seek bar free for scrubbing.
      let swipe;
      shown.onpointerdown = e => {
        swipe = expanded && e.isPrimary ? e : null;
      };
      shown.onpointerup = e => {
        const from = swipe;
        swipe = null;
        if (!from || e.pointerId !== from.pointerId) return;
        const dy = e.clientY - from.clientY;
        if (dy > 70 && dy > Math.abs(e.clientX - from.clientX)) expandInPage(false);
      };
      shown.onpointercancel = () => { swipe = null; };
    }
    async function toggleFullscreen() {
      if (expanded) return expandInPage(false);
      if (native) return video.webkitExitFullscreen?.();
      if (iphone) {
        // System controls can unmute independently, so only offer them after sound unlocks.
        if (unmuteAllowed && !holding && video.readyState >= 1 && video.webkitEnterFullscreen) {
          try {
            if (!host.contains(video)) {
              video.className = "clip-source";
              host.insertBefore(video, shown);
            }
            if (video.webkitSupportsFullscreen === false) return expandInPage(true);
            if (finished) jump(0);
            video.webkitEnterFullscreen();
            native = true;
            syncFullscreen();
            return;
          } catch { /* Embedded browsers can refuse native playback. */ }
        }
        return expandInPage(true);
      }
      if (document.fullscreenElement === host) {
        await document.exitFullscreen().catch(syncFullscreen);
        return;
      }
      if (host.requestFullscreen && document.fullscreenEnabled !== false) {
        try {
          await host.requestFullscreen();
          return;
        } catch {
          // Some embedded browsers deny fullscreen even on a button click.
        }
      }
      if (host.contains(controls)) expandInPage(true);
    }
    host.onfullscreenchange = syncFullscreen;
    syncFullscreen();
    controls.append(play, seek, time, speaker, fullscreen);
    showVolume();
    host.replaceChildren(shown, big, controls);

    let firstReveal = true;
    function unmuteOnFirstReveal() {
      if (!firstReveal || !unmuteAllowed) return;
      firstReveal = false;
      setMuted(false);
    }

    function setMuted(muted) {
      if (!muted && video.muted) video.volume = kept;
      video.muted = muted;
      showVolume();
    }

    function showVolume() {
      speaker.hidden = !unmuteAllowed;
      level.hidden = !slides;
      const loud = video.muted ? 0 : video.volume;
      sound.className = `clip-speaker ${!loud ? "off" : loud < 0.5 ? "low" : "high"}`;
      sound.setAttribute("aria-label", video.muted ? "Unmute" : "Mute");
      volume.value = loud;
      volume.setAttribute("aria-valuetext", `${Math.round(loud * 100)}%`);
    }

    function draw(at) {
      if (direct || holding || video.seeking || video.readyState < 2 || at < start || at >= end) return;
      ctx.drawImage(video, 0, 0, frame.width, frame.height);
      if (wipe) {
        wipe = false;
        host.querySelector(".clip-wipe")?.classList.add("go");
      }
    }

    // Swaps the blurred and the unblurred video. The last picture stays up until the new one draws.
    function load(next, at, playing) {
      loaded = next;
      resume = { at, playing };
      video.pause();
      play.disabled = seek.disabled = true;
      video.src = next;
      if (next === clip.reveal) unmuteOnFirstReveal();
    }

    // Fetched whole, so it can't stall halfway and works in browsers that need byte ranges.
    function loadSnippet() {
      if (!transition || matchMedia("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();
      return snippetFile ??= fetch(transition.file)
        .then((response) => response.ok ? response.blob() : undefined).catch(() => undefined);
    }

    const pictureReady = () => video.readyState >= 2 && !video.seeking;
    const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

    // How fast the snippet plays at this second of it
    const paceAt = (at) => (transition.pace ?? []).reduce((speed, [from, next]) => at >= from ? next : speed, 1);

    // Plays the snippet over the blurred picture and swaps to the unblurred clip while it's covered.
    async function revealWithSnippet() {
      cancelReveal();
      const mine = ++run;
      const file = await Promise.race([loadSnippet(), sleep(4000)]);
      // After a first-guess win the blurred clip has only just started loading.
      for (let i = 0; i < 60 && !pictureReady() && mine === run; i++) await sleep(50);
      if (mine !== run) return;
      if (pictureReady()) draw(video.currentTime);
      const film = make("video", { muted: true, playsInline: true });
      const address = file && URL.createObjectURL(file);
      let picture;
      if (file) {
        film.src = address;
        const loaded = await Promise.race([film.play().then(() => true, () => false), sleep(3000)]);
        if (loaded && mine === run) picture = snippetCanvas(film);
      }
      const stop = () => {
        film.pause();
        picture?.canvas.remove();
        picture?.free();
        film.removeAttribute("src");
        if (address) URL.revokeObjectURL(address);
      };
      if (mine !== run) return stop();
      if (!picture) { // no snippet: use the plain wipe
        stop();
        coverForWipe();
        return load(clip.reveal, 0, true);
      }
      stopSnippet = stop;
      holding = true;
      // The video itself goes black while it swaps, so if that's what shows, wait until it's covered.
      if (direct) video.pause();
      else load(clip.reveal, 0, false);
      big.hidden = true;
      // Playing it got the first picture loaded (iPhones need that). Start over now it can be seen.
      film.pause();
      film.currentTime = 0;
      await Promise.race([new Promise((done) => { film.onseeked = done; }), sleep(500)]);
      if (mine !== run) return;
      picture.draw();
      shown.after(picture.canvas);
      film.playbackRate = paceAt(0);
      film.play().catch(() => { if (mine === run) cancelReveal(); });
      let waitingSince;
      (function step(now) {
        if (mine !== run) return;
        picture.draw();
        const pace = paceAt(film.currentTime);
        if (film.playbackRate !== pace) film.playbackRate = pace;
        if (holding && film.currentTime >= transition.cover) {
          waitingSince ??= now;
          if (direct && loaded === src && !revealBroken) load(clip.reveal, 0, false);
          if (pictureReady() || now - waitingSince > 8000) {
            release();
            if (!revealBroken) video.play().catch(() => {});
            if (film.paused && !film.ended) film.play().catch(() => cancelReveal());
          } else film.pause(); // stay covered until the unblurred clip is in
        }
        if (film.ended && !holding) { // its last picture fades away over the unblurred clip
          picture.canvas.addEventListener("animationend", () => { if (mine === run) cancelReveal(); });
          picture.canvas.classList.add("done");
          return;
        }
        requestAnimationFrame(step);
      })(performance.now());
    }

    function release() {
      holding = false;
      if (direct && revealed && loaded === src && !revealBroken) return load(clip.reveal, 0, false); // stopped before the swap
      if (video.readyState >= 1) play.disabled = seek.disabled = false;
      big.hidden = !video.paused || play.disabled;
      draw(video.currentTime);
    }

    function cancelReveal() {
      run++;
      stopSnippet?.();
      stopSnippet = undefined;
      if (holding) release();
    }

    // A copy of the blurred picture slides away over the unblurred one.
    function coverForWipe() {
      host.querySelector(".clip-wipe")?.remove();
      if (direct || video.readyState < 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const cover = make("div", { className: "clip-wipe" });
      const copy = make("canvas", { width: frame.width, height: frame.height });
      copy.getContext("2d").drawImage(frame, 0, 0);
      cover.append(copy);
      cover.addEventListener("animationend", (e) => { if (e.target === cover) cover.remove(); });
      frame.after(cover);
      wipe = true;
    }

    function progress(value) {
      seek.value = value;
      seek.style.setProperty("--at", Math.min(1, value / (end - start)) || 0); // where the dot is (player.css)
      time.textContent = `${clock(value)} / ${clock(end - start)}`;
      seek.setAttribute("aria-valuetext", time.textContent);
    }

    function finish() {
      video.pause();
      finished = true;
      showAction("Replay");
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
      showAction(video.paused ? "Play" : "Pause");
      video.currentTime = start + value;
      progress(value);
    }

    async function toggle() {
      if (play.disabled || holding) return;
      if (!video.paused) return video.pause();
      if (finished) jump(0);
      try {
        await video.play();
      } catch (error) {
        if (error.name !== "AbortError") fail();
      }
    }

    // A click on the clip plays or pauses it. A finger can't point at the clip to bring up the controls,
    // so there a tap shows or hides them instead, and their button plays and pauses. They also hide
    // by themselves while the clip plays, 3 seconds after they were last used.
    const touch = matchMedia("(hover: none)");
    let hiding;
    function showControls(on = true) {
      clearTimeout(hiding);
      host.classList.toggle("clip-bare", !on);
      if (on && touch.matches && !video.paused) hiding = setTimeout(showControls, 3000, false);
    }
    showControls();
    shown.onclick = () => {
      if (touch.matches) showControls(host.classList.contains("clip-bare"));
      else toggle();
    };
    controls.onpointerdown = () => clearTimeout(hiding); // not under a finger
    controls.onpointerup = controls.onpointercancel = controls.oninput = () => showControls();
    seek.oninput = () => seek.valueAsNumber >= end - start ? finish() : jump(seek.valueAsNumber);
    video.onloadedmetadata = () => {
      end = Math.min(clip.end ?? Infinity, video.duration);
      if (!(start >= 0 && start < end && Number.isFinite(end))) {
        return fail();
      }
      // Setting a canvas size clears it, so only do it when the size changes.
      if (frame.width !== video.videoWidth) frame.width = video.videoWidth;
      if (frame.height !== video.videoHeight) frame.height = video.videoHeight;
      seek.max = end - start;
      play.disabled = seek.disabled = big.hidden = holding;
      jump(Math.min(resume.at, end - start - 0.05));
      if (resume.playing) video.play().catch(() => {}); // autoplay can be refused; Play still works
    };
    video.onloadeddata = video.onseeked = () => draw(video.currentTime);
    // Native seeking and replay can move outside the puzzle's selected time range.
    video.onseeking = video.ontimeupdate = () => {
      if (!native || !end) return;
      if (video.currentTime < start) return jump(0);
      if (video.currentTime >= end) {
        if (video.currentTime > end) video.currentTime = end;
        if (!finished || !video.paused) finish();
        return;
      }
      if (finished) showAction(video.paused ? "Play" : "Pause");
      finished = false;
      progress(video.currentTime - start);
    };
    video.onplay = () => {
      if (native && (finished || video.currentTime < start)) jump(0);
      big.hidden = true;
      showAction("Pause");
      showControls();
      tick();
    };
    video.onpause = () => {
      if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(animation);
      else cancelAnimationFrame(animation);
      big.hidden = holding;
      showControls();
      if (!finished) showAction("Play");
    };
    video.onvolumechange = () => {
      if (!unmuteAllowed && !video.muted) video.muted = true;
      showVolume();
    };
    video.onended = finish;
    video.onerror = () => {
      if (loaded === src) return fail();
      // The unblurred clip is missing: go back to the blurred one.
      revealBroken = true;
      revealed = wipe = false;
      host.querySelector(".clip-wipe")?.remove();
      load(src, resume.at, false);
      host.dispatchEvent(new Event("maskchange"));
    };
    video.src = src;

    return {
      get canReveal() {
        return Boolean(clip.reveal && !revealBroken);
      },
      // replay starts the clip over and plays it, for the reveal after a win.
      showNames(on, replay = false) {
        revealed = on;
        if (clip.reveal && !revealBroken) {
          const next = on ? clip.reveal : src;
          if (on && replay) return void revealWithSnippet();
          cancelReveal();
          if (loaded === next) return;
          if (on) coverForWipe();
          const at = finished ? 0 : Math.max(0, video.currentTime - start);
          load(next, at, !video.paused);
          return;
        }
        if (on) unmuteOnFirstReveal();
      },
      setCanUnmute(allowed) {
        unmuteAllowed = Boolean(allowed);
        if (!unmuteAllowed) {
          video.muted = true;
          if (native) video.webkitExitFullscreen?.();
        }
        showVolume();
      },
      loadSnippet,
      pause() {
        cancelReveal();
        if (revealed && clip.reveal && !revealBroken && loaded === src) load(clip.reveal, 0, false);
        video.pause();
      },
      dispose() {
        clearTimeout(hiding);
        if (iphone) video.removeEventListener("webkitendfullscreen", nativeEnded);
        if (native) video.webkitExitFullscreen?.();
        host.onfullscreenchange = null;
        if (expanded) expandInPage(false);
        if (document.fullscreenElement === host) document.exitFullscreen().catch(() => {});
        cancelReveal();
        video.pause();
        video.onerror = null;
        video.removeAttribute("src");
        video.load();
      },
    };
  }

  window.createPlayer = (host, options) => {
    let current;
    let solved = Boolean(options.solved);

    function fail() {
      current?.dispose();
      current = undefined;
      const message = make("div", { className: "clip-message", textContent: "Unable to load video." });
      message.setAttribute("role", "status");
      host.replaceChildren(message);
      host.dispatchEvent(new Event("maskchange"));
    }

    if (options.clip?.file) {
      current = clipPlayer(host, options.clip.file, options, fail);
      current.setCanUnmute(solved || options.canUnmute);
    } else {
      fail();
    }

    return {
      get canReveal() { return solved && Boolean(current?.canReveal); },
      showNames(on, replay) { if (solved) current?.showNames(on, replay); },
      setAccess(access) {
        // Get the reveal snippet while the player card is up.
        if (access.solved && !solved && options.clip?.reveal) current?.loadSnippet();
        solved = Boolean(access.solved);
        current?.setCanUnmute(solved || access.canUnmute);
      },
      pause() { current?.pause(); },
    };
  };
})();
