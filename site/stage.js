/**
 * Photorealistic 35mm Midnight Bedroom Cross-Fade Stage (60fps Canvas).
 * - Cross-fades pixel-aligned room-off.webp & room-lit.webp in real time.
 * - Renders Seoul astronomical dawn & sunrise outside the apartment window
 *   whenever 25mg lights-out time crosses tomorrow's twilight/sunrise.
 * - Places tonight's stacked nightstand items gently beside the lamp.
 * - Interactive spring-pulse hotspot directly on the real brass pull-chain.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.BedroomStage = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function createStage(canvas, opts = {}) {
    const ctx = canvas.getContext("2d");
    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const onPullCord = opts.onPullCord || function () {};

    let width = 640;
    let height = 270;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    let targetBright = 1.0;
    let curBright = 1.0;
    let targetDawn = 0.0;
    let curDawn = 0.0;
    let curStatus = "off";
    let curRemMg = 0;
    let curBedStr = "23:30";
    let curHudLabel = "";
    let curDawnLabel = "";
    let curNightstand = []; // [{ container, label }]
    let downPt = null;

    // Spring-pulse ripple on the real brass pull-chain bead
    let cordPulse = 0;
    let cordHit = { x: 0, y: 0, r: 34 };

    // Load pixel-aligned 1280x720 WebP room pair
    const imgLit = new Image();
    const imgOff = new Image();
    let litReady = false;
    let offReady = false;

    imgLit.onload = () => {
      litReady = true;
      draw(performance.now());
    };
    imgOff.onload = () => {
      offReady = true;
      draw(performance.now());
    };
    imgLit.src = "./img/room-lit.webp";
    imgOff.src = "./img/room-off.webp";

    // Cache studio thumbnail images for nightstand stack display
    const thumbCache = {};
    function getThumbImg(container) {
      if (!container) return null;
      if (!thumbCache[container]) {
        const im = new Image();
        im.onload = () => draw(performance.now());
        im.src = `./img/${container}.webp`;
        thumbCache[container] = im;
      }
      const im = thumbCache[container];
      return im.complete && im.naturalWidth > 0 ? im : null;
    }

    // Subtle floating dust motes in lamp cone (right side)
    const motes = Array.from({ length: 26 }, (_, i) => ({
      nx: 0.54 + Math.abs((Math.sin(i * 45.1) * 9991) % 1) * 0.42,
      ny: 0.18 + Math.abs((Math.sin(i * 91.7) * 5113) % 1) * 0.62,
      vy: 0.00014 + (i % 4) * 0.00007,
      vx: ((i % 5) - 2) * 0.00005,
      r: 0.9 + (i % 3) * 0.55,
      ph: i * 1.1,
    }));

    // Subtle twinkling stars inside the Seoul apartment window (left third)
    const stars = Array.from({ length: 18 }, (_, i) => ({
      nx: 0.13 + Math.abs((Math.sin(i * 19.3) * 43758.5) % 1) * 0.22,
      ny: 0.05 + Math.abs((Math.sin(i * 73.1) * 19341.2) % 1) * 0.28,
      r: 0.7 + (i % 3) * 0.45,
      ph: i * 0.85,
    }));

    function coverRect(imgW, imgH, boxW, boxH) {
      const scale = Math.max(boxW / imgW, boxH / imgH);
      const dw = imgW * scale;
      const dh = imgH * scale;
      const dx = (boxW - dw) * 0.58;
      const dy = (boxH - dh) * 0.48;
      return { dx, dy, dw, dh };
    }

    function resize() {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width) return;
      width = Math.round(rect.width);
      height = Math.round(rect.height || 268);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(performance.now());
    }

    function setState({ status, remMg, bedStr, hudLabel, dawnLevel, dawnLabel, nightstandItems, snap }) {
      const prev = curStatus;
      curStatus = status;
      curRemMg = typeof remMg === "number" ? remMg : curRemMg;
      curBedStr = bedStr || curBedStr;
      curHudLabel = typeof hudLabel === "string" ? hudLabel : "";
      targetBright = status === "on" ? 1.0 : status === "dim" ? 0.44 : 0.0;
      targetDawn = typeof dawnLevel === "number" ? Math.max(0, Math.min(1, dawnLevel)) : 0;
      curDawnLabel = typeof dawnLabel === "string" ? dawnLabel : "";
      if (Array.isArray(nightstandItems)) {
        curNightstand = nightstandItems.slice(-4);
        curNightstand.forEach((it) => getThumbImg(it.container));
      }
      if (prev !== status) {
        cordPulse = 1.0;
      }
      if (snap || reduced) {
        curBright = targetBright;
        curDawn = targetDawn;
        draw(performance.now());
      }
    }

    function tugCord() {
      cordPulse = 1.0;
      onPullCord();
    }

    // Touch-scroll safe tap detection
    canvas.addEventListener("pointerdown", (e) => {
      const rect = canvas.getBoundingClientRect();
      downPt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    });
    canvas.addEventListener("pointerup", (e) => {
      if (!downPt) return;
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const moved = Math.hypot(px - downPt.x, py - downPt.y);
      downPt = null;
      if (moved > 10) return;
      const dx = px - cordHit.x;
      const dy = py - cordHit.y;
      if (dx * dx + dy * dy <= 48 * 48) {
        tugCord();
      }
    });
    canvas.addEventListener("pointercancel", () => {
      downPt = null;
    });

    function drawWindowDawn(rect, d) {
      if (d <= 0.02) return;
      // Pixel-verified apartment window glass bounds inside room-off.webp (nx: 0..0.363, ny: 0..0.680)
      const winX = rect.dx + rect.dw * 0.0;
      const winY = rect.dy + rect.dh * 0.0;
      const winW = rect.dw * 0.363;
      const winH = rect.dh * 0.68;

      ctx.save();
      ctx.beginPath();
      ctx.rect(winX, winY, winW, winH);
      ctx.clip();

      // Atmospheric pre-dawn indigo -> morning horizon peach/gold
      ctx.globalCompositeOperation = "screen";
      const sky = ctx.createLinearGradient(winX, winY, winX, winY + winH);
      const sunAmt = Math.max(0, (d - 0.35) / 0.65);
      sky.addColorStop(0, `rgba(62, 114, 188, ${(d * 0.48).toFixed(3)})`);
      sky.addColorStop(0.58, `rgba(${Math.round(118 + sunAmt * 114)}, ${Math.round(146 + sunAmt * 46)}, ${Math.round(204 - sunAmt * 66)}, ${(d * 0.54).toFixed(3)})`);
      sky.addColorStop(1, `rgba(${Math.round(166 + sunAmt * 84)}, ${Math.round(150 + sunAmt * 42)}, ${Math.round(164 - sunAmt * 70)}, ${(d * 0.64).toFixed(3)})`);
      ctx.fillStyle = sky;
      ctx.fillRect(winX, winY, winW, winH);

      // Rising morning sun orb glow just above the Seoul skyline when past sunrise
      if (sunAmt > 0.05) {
        const sunX = winX + winW * 0.66;
        const sunY = winY + winH * (0.86 - sunAmt * 0.16);
        const sunGlow = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, winW * 0.72);
        sunGlow.addColorStop(0, `rgba(255, 244, 214, ${(sunAmt * 0.66).toFixed(3)})`);
        sunGlow.addColorStop(0.35, `rgba(255, 188, 114, ${(sunAmt * 0.36).toFixed(3)})`);
        sunGlow.addColorStop(1, "rgba(255, 160, 90, 0)");
        ctx.fillStyle = sunGlow;
        ctx.fillRect(winX, winY, winW, winH);
      }
      ctx.restore();

      // Soft feathered sunlight spill across the pillow edge (radial, zero hard box edges)
      if (d > 0.45) {
        const spill = (d - 0.45) / 0.55;
        ctx.save();
        ctx.globalCompositeOperation = "screen";
        const beamX = winX + winW * 0.55;
        const beamY = winY + winH * 0.96;
        const beam = ctx.createRadialGradient(beamX, beamY, 8, beamX, beamY, winW * 1.05);
        beam.addColorStop(0, `rgba(255, 214, 168, ${(spill * 0.16).toFixed(3)})`);
        beam.addColorStop(1, "rgba(255, 214, 168, 0)");
        ctx.fillStyle = beam;
        ctx.fillRect(rect.dx, rect.dy, rect.dw, rect.dh);
        ctx.restore();
      }
    }

    function drawNightstandItems(rect, w, h) {
      if (!curNightstand || curNightstand.length === 0) return;
      const items = curNightstand;
      const size = w < 460 ? 34 : 42;
      const gap = w < 460 ? 6 : 8;
      const totalW = items.length * size + (items.length - 1) * gap;
      const startX = Math.max(14, Math.min(w - totalW - 14, rect.dx + rect.dw * 0.49 - totalW * 0.25));
      const baseY = h - size - 44;

      ctx.save();
      items.forEach((it, idx) => {
        const x = startX + idx * (size + gap);
        const y = baseY;
        // Subtle contact shadow on nightstand wood
        ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
        ctx.beginPath();
        ctx.ellipse(x + size / 2, y + size + 2, size * 0.44, 4, 0, 0, Math.PI * 2);
        ctx.fill();

        // Crisp hairline circular studio token sitting on the nightstand
        ctx.save();
        ctx.beginPath();
        ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
        ctx.closePath();
        ctx.fillStyle = "#0d0d10";
        ctx.fill();
        ctx.clip();

        const im = getThumbImg(it.container);
        if (im) {
          ctx.drawImage(im, x, y, size, size);
        }
        ctx.restore();

        ctx.strokeStyle = curStatus === "off" ? "rgba(126, 184, 160, 0.55)" : "rgba(223, 165, 84, 0.55)";
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
        ctx.stroke();
      });
      ctx.restore();
    }

    function draw(now) {
      const t = now * 0.001;
      const w = width;
      const h = height;
      const b = curBright;
      const d = curDawn;

      ctx.fillStyle = "#0a0e18";
      ctx.fillRect(0, 0, w, h);

      const rect = coverRect(1280, 720, w, h);

      // 1. Pixel-aligned photorealistic cross-fade (room-off base + room-lit alpha blend)
      if (offReady) {
        ctx.drawImage(imgOff, rect.dx, rect.dy, rect.dw, rect.dh);
      }
      if (litReady && b > 0.005) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, b));
        ctx.drawImage(imgLit, rect.dx, rect.dy, rect.dw, rect.dh);
        ctx.restore();
      }

      // 2. Real astronomical Seoul dawn/sunrise outside the apartment window
      drawWindowDawn(rect, d);

      // 3. Subtle warm cinematic bloom around lamp when brightly ON
      const lampX = rect.dx + rect.dw * 0.808;
      const lampY = rect.dy + rect.dh * 0.36;
      if (b > 0.05) {
        const bloom = ctx.createRadialGradient(lampX, lampY, 8, lampX, lampY, rect.dw * 0.28);
        bloom.addColorStop(0, `rgba(255, 195, 110, ${(b * 0.22).toFixed(3)})`);
        bloom.addColorStop(0.5, `rgba(255, 130, 68, ${(b * 0.07).toFixed(3)})`);
        bloom.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = bloom;
        ctx.fillRect(0, 0, w, h);

        for (const m of motes) {
          const mx = rect.dx + m.nx * rect.dw;
          const my = rect.dy + m.ny * rect.dh;
          const alpha = b * (0.14 + 0.22 * Math.sin(t * 1.9 + m.ph));
          ctx.fillStyle = `rgba(255, 232, 184, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(mx, my, m.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 4. Twinkling stars inside the window when dark (fade out as dawn breaks!)
      const nightVis = (1 - b) * (1 - d * 0.95);
      if (nightVis > 0.12) {
        for (const s of stars) {
          const sx = rect.dx + s.nx * rect.dw;
          const sy = rect.dy + s.ny * rect.dh;
          const tw = 0.45 + 0.55 * Math.sin(t * 2.4 + s.ph);
          ctx.fillStyle = `rgba(225, 240, 255, ${(nightVis * tw * 0.65).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 5. Nightstand stacked items (when user has items on tonight's nightstand)
      drawNightstandItems(rect, w, h);

      // 6. Minimal precision hairline circle right on the real brass pull-chain bead
      const chainX = rect.dx + rect.dw * 0.791;
      const chainY = rect.dy + rect.dh * 0.564;
      cordHit = { x: chainX, y: chainY, r: 36 };

      const breathe = 0.5 + 0.5 * Math.sin(t * 2.4);
      const ringR = 12 + breathe * 3.5 + cordPulse * 20;
      ctx.strokeStyle =
        curStatus === "off"
          ? `rgba(126, 184, 160, ${(0.55 + cordPulse * 0.4).toFixed(2)})`
          : `rgba(223, 165, 84, ${(0.6 + cordPulse * 0.35).toFixed(2)})`;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(chainX, chainY, ringR, 0, Math.PI * 2);
      ctx.stroke();

      // 7. Top-left dawn glass badge when 25mg clear time crosses Seoul dawn/sunrise
      if (d > 0.18 && curDawnLabel) {
        ctx.save();
        ctx.font = w < 460 ? "600 10.5px sans-serif" : "600 11.5px sans-serif";
        const tw = ctx.measureText(curDawnLabel).width;
        const bx = 14;
        const by = 14;
        const bw = Math.min(w - 28, tw + 22);
        const bh = 26;
        ctx.fillStyle = d >= 0.6 ? "rgba(18, 14, 12, 0.78)" : "rgba(11, 16, 28, 0.78)";
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = d >= 0.6 ? "rgba(255, 198, 124, 0.58)" : "rgba(130, 174, 232, 0.5)";
        ctx.lineWidth = 1;
        ctx.strokeRect(bx, by, bw, bh);
        ctx.fillStyle = d >= 0.6 ? "#ffd9a0" : "#bfd7f7";
        ctx.fillText(curDawnLabel, bx + 11, by + 17, bw - 20);
        ctx.restore();
      }

      // 8. Restrained cinema bottom vignette & crisp hairline readout
      const scrim = ctx.createLinearGradient(0, h - 62, 0, h);
      scrim.addColorStop(0, "rgba(7, 8, 11, 0)");
      scrim.addColorStop(1, "rgba(7, 8, 11, 0.88)");
      ctx.fillStyle = scrim;
      ctx.fillRect(0, h - 62, w, 62);

      ctx.font = "600 12px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillStyle =
        curStatus === "off" ? "#7eb8a0" : curStatus === "dim" ? "#dfa554" : "#d4694a";
      const tag = curHudLabel || `${curBedStr} · 추정 잔량 ${Math.round(curRemMg)}mg`;
      ctx.fillText(tag, 16, h - 16);

      if (w >= 460) {
        ctx.font = "500 11px sans-serif";
        ctx.fillStyle = "rgba(242, 237, 228, 0.72)";
        ctx.textAlign = "right";
        ctx.fillText(curStatus === "off" ? "램프 줄을 눌러 원재료 확인" : "램프 줄을 눌러 불 끄기", w - 16, h - 16);
        ctx.textAlign = "left";
      }
    }

    let rafId = 0;
    function tick(now) {
      curBright += (targetBright - curBright) * 0.085;
      curDawn += (targetDawn - curDawn) * 0.065;
      cordPulse *= 0.88;
      if (cordPulse < 0.01) cordPulse = 0;

      for (const m of motes) {
        m.ny -= m.vy * 14;
        m.nx += m.vx * 14;
        if (m.ny < 0.14) m.ny = 0.8;
        if (m.nx < 0.52) m.nx = 0.96;
        if (m.nx > 0.97) m.nx = 0.54;
      }

      draw(now);
      if (!reduced) {
        rafId = requestAnimationFrame(tick);
      }
    }

    resize();
    window.addEventListener("resize", resize);
    if (!reduced) {
      rafId = requestAnimationFrame(tick);
    }

    return {
      setState,
      tugCord,
      resize,
      destroy() {
        cancelAnimationFrame(rafId);
        window.removeEventListener("resize", resize);
      },
    };
  }

  return { createStage };
});
