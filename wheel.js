(() => {
  "use strict";

  // Fixed sprite order, independent of the puzzle roster. Six 320px portraits per row.
  const portraits = "Astra Breach Brimstone Chamber Clove Cypher Deadlock Fade Gekko Harbor Hush Iso Jett KAY/O Killjoy Miks Neon Omen Phoenix Raze Reyna Sage Skye Sova Tejo Veto Viper Vyse Waylay Yoru".split(" ");
  const sheet = new Image();
  sheet.src = "icons/agents.jpg";
  // Never queue missed audio for later if autoplay is blocked on a direct link.
  let audio;
  function tone(from, to, seconds, volume) {
    if (audio?.state !== "running") return;
    const t = audio.currentTime;
    const osc = audio.createOscillator(), gain = audio.createGain();
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + seconds);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(volume, t + .003);
    gain.gain.exponentialRampToValueAtTime(.0001, t + seconds);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + seconds);
  }

  window.spinIntel = (stage, names, agent) => {
    const noop = () => {};
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return noop;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return noop;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "intel-wheel";
    button.setAttribute("aria-label", "Skip agent reveal");
    const backdrop = document.createElement("span");
    backdrop.className = "wheel-backdrop";
    const map = stage.querySelector(".intel-map");
    if (map) backdrop.append(map.cloneNode());
    button.append(backdrop, canvas);
    stage.classList.add("spinning");
    document.body.append(button);
    let unit, halfWidth, halfHeight, pixels;
    let radius, step, rows;
    function resize() {
      const w = button.clientWidth, h = button.clientHeight;
      const ratio = Math.min(devicePixelRatio, 3072 / Math.max(w, h));
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
      // Let spinning portraits use half the width on tall phones.
      unit = Math.min(h / 480, w / 270);
      halfWidth = w / (2 * unit);
      halfHeight = h / (2 * unit);
      // On tall screens, show more of the roster at the same portrait spacing.
      radius = Math.max(276, halfHeight * 1.4);
      step = 135 / radius;
      rows = Math.ceil(Math.asin(halfHeight / radius) / step) + 1;
      pixels = unit * ratio;
      ctx.setTransform(pixels, 0, 0, pixels, canvas.width / 2, canvas.height / 2);
      ctx.textAlign = "center";
    }
    resize();
    window.addEventListener("resize", resize);
    const selected = names.indexOf(agent);
    // DOM order is the agent on the left, then the right column from top to bottom.
    const details = stage.querySelectorAll(".intel-agent, .intel-text > *");
    const fadeStart = 1490, fadeDuration = 160;
    const stagger = (2000 - fadeStart - fadeDuration) / Math.max(1, details.length - 1);
    const motion = (t, start, duration) => {
      const x = Math.max(0, Math.min(1, (t - start) / duration));
      return x * x * (3 - 2 * x);
    };
    function portrait(name, x, y, scale, tilt, opacity, highlight) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale * tilt);
      ctx.globalAlpha = opacity;
      ctx.fillStyle = "#0d1b25";
      const color = highlight ? "#68ffdf" : "#7895a6";
      ctx.strokeStyle = color;
      ctx.lineWidth = highlight ? 3 : 1.5;
      ctx.beginPath();
      ctx.moveTo(-68, -56);
      ctx.lineTo(54, -56);
      ctx.lineTo(68, -42);
      ctx.lineTo(68, 56);
      ctx.lineTo(-54, 56);
      ctx.lineTo(-68, 42);
      ctx.closePath();
      if (highlight) {
        ctx.shadowColor = color;
        ctx.shadowBlur = 24 * pixels;
      }
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.clip();
      const slot = portraits.indexOf(name);
      if (slot >= 0 && sheet.naturalWidth && sheet.complete) {
        ctx.drawImage(sheet, (slot % 6) * 320, Math.floor(slot / 6) * 320, 320, 320,
          -68, -62, 136, 136);
        const shade = ctx.createLinearGradient(0, 10, 0, 56);
        shade.addColorStop(0, "#09121b00");
        shade.addColorStop(1, "#09121bf5");
        ctx.fillStyle = shade;
        ctx.fillRect(-68, 10, 136, 46);
      }
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.font = "20px Anton, sans-serif";
      ctx.fillText(name.toUpperCase(), 0, 48, 120);
      ctx.restore();
    }

    function unlock() {
      try {
        audio ??= new AudioContext();
        if (audio.state === "suspended") audio.resume().catch(noop);
      } catch { /* Audio is optional. */ }
    }
    unlock();
    window.addEventListener("pointerdown", unlock, { once: true });
    const start = performance.now();
    let frame, lastTick = -Infinity, previous, landed = false;
    function finish() {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", onKey);
      button.remove();
      stage.classList.remove("spinning");
      details.forEach(item => item.style.removeProperty("--intel-opacity"));
    }
    button.addEventListener("click", finish);
    function onKey(event) {
      if (event.key === "Escape" || event.key === "Tab" || event.target.matches("#player")) finish();
    }
    window.addEventListener("keydown", onKey);
    function draw(now) {
      const t = now - start;
      if (t >= 2000) return finish();
      frame = requestAnimationFrame(draw);
      if (t < 180) return;
      const enter = motion(t, 180, 120);
      const zoom = motion(t, 900, 220);
      const slide = motion(t, 1270, 270);
      const fade = motion(t, fadeStart, fadeDuration);
      backdrop.style.opacity = 1 - motion(t, 1020, 450);
      if (t >= 1470) button.style.pointerEvents = "none";
      if (t >= fadeStart) {
        details.forEach((item, i) => {
          item.style.setProperty("--intel-opacity", motion(t, fadeStart + i * stagger, fadeDuration));
        });
      }
      ctx.clearRect(-halfWidth, -halfHeight, halfWidth * 2, halfHeight * 2);
      if (fade === 1) return;
      // Rotate one full roster downwards. Project just the visible arc of the drum.
      const remaining = names.length * Math.max(0, (1020 - t) / 840) ** 2;
      const center = Math.round(remaining);
      if (center !== previous && center && t - lastTick > 52) {
        tone(1500, 510, .034, .026);
        lastTick = t;
      }
      previous = center;
      if (!landed && t >= 1020) {
        landed = true;
        tone(230, 75, .19, .078);
        tone(720, 1080, .16, .046);
        tone(1440, 1440, .32, .022);
      }
      ctx.globalAlpha = enter * (1 - zoom);
      ctx.fillStyle = "#06131dbb";
      ctx.fillRect(-100, -halfHeight, 200, halfHeight * 2);
      ctx.fillStyle = "#68ffdf";
      for (const sign of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(sign * 81, 0);
        ctx.lineTo(sign * 99, -12);
        ctx.lineTo(sign * 99, 12);
        ctx.fill();
      }
      // Move from viewport center to the agent's actual position in the Intel panel.
      const target = slide ? stage.getBoundingClientRect() : null;
      const x = target ? ((target.left + target.width * .24) / unit - halfWidth) * slide : 0;
      const y = target ? ((target.top + target.height / 2) / unit - halfHeight) * slide : 0;
      const endSize = target ? target.width * .16 / (136 * unit) : 1;
      // Keep the landed portrait within 84% of the viewport width.
      const zoomSize = Math.min(2.35, halfWidth * 2 * .84 / 136);
      for (let i = center - rows; i <= center + rows; i++) {
        const angle = (i - remaining) * step;
        const depth = Math.cos(angle);
        if (depth <= 0 || (zoom === 1 && i !== 0)) continue;
        const focus = i === 0 ? zoom : 0;
        const size = .7 + depth * .3 + focus * (zoomSize - 1 + slide * (endSize - zoomSize));
        const alpha = enter * depth * (i === 0 ? 1 - fade : 1 - zoom);
        portrait(names[(selected + i + names.length) % names.length],
          x, y + Math.sin(angle) * radius, size, depth, alpha, i === 0 && landed);
      }
    }
    frame = requestAnimationFrame(draw);
    return finish;
  };
})();
