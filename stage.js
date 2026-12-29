/**
 * Photorealistic 35mm Midnight Bedroom Stage (60fps Canvas).
 * - Lamp-centered radial lighting falloff: composites pixel-aligned room-lit.webp
 *   onto room-off.webp through an offscreen radial light-cone mask centered on the
 *   actual bulb, expanding/contracting continuously with remaining caffeine (mg).
 * - Planckian warm-filament shift + walnut tabletop light spill + cone-bounded dust motes.
 * - Interactive Braun-style minimal bedside desk clock resting physically on the walnut
 *   tabletop with dynamic cast shadow & warm bezel reflection; tap/click to step time
 *   (left edge -1h, center/right +1h) and watch the lamp physically dim and turn off.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.BedroomStage = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function caffeineToIntensity(remMg, { unknownMg = false, overLimit = false, peakMg = 150 } = {}) {
    if (unknownMg) return 0.48;
    const mg = typeof remMg === "number" && Number.isFinite(remMg) ? Math.max(0, remMg) : 0;
    if (mg < 25) {
      return overLimit ? 0.52 : 0.0;
    }
    // Log-scale mapping matches exponential caffeine decay: each +1h step dims visibly even at 300~700mg+
    const ceilMg = Math.min(900, Math.max(150, typeof peakMg === "number" && peakMg > 0 ? peakMg : 150));
    const u = Math.min(1, Math.max(0, Math.log2(mg / 25) / Math.log2(ceilMg / 25)));
    return 0.22 + 0.78 * Math.pow(u, 0.9);
  }

  function roundedRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  function createStage(canvas, opts = {}) {
    let curShowClock = true;
    const ctx = canvas.getContext("2d");
    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const onClockStep = opts.onClockStep || function () {};
    const plainClock = !!opts.plainClock; // only tells the time: no arrows, no hint, cannot be pressed

    // Offscreen canvas for physical radial lamp-centered masking
    const maskCanvas = document.createElement("canvas");
    const maskCtx = maskCanvas.getContext("2d");

    let width = 640;
    let height = 270;
    let dpr = Math.min(window.devicePixelRatio || 1, window.innerWidth <= 520 ? 3 : 2);

    let targetIntensity = 0.55;
    let curIntensity = 0.55;
    let curStatus = "dim";
    let curRemMg = null;
    let curUnknownMg = false;
    let curClockStr = "23:30";
    let curDayNote = "오늘";
    let curOffsetMin = 0;
    let curHudLabel = "";
    let curDawnLabel = "";
    let curNightstand = []; // [{ container, label }]

    // Interactive desk clock geometry & pointer state
    let clockRect = { x: 0, y: 0, w: 150, h: 62 };
    let clockPulse = 0;
    let clockPress = 0;
    let hoverZone = null; // null | "prev" | "next"
    let downPt = null;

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

    // Cache studio thumbnail images for logged items sitting on the table
    const thumbCache = {};
    function getThumbImg(container) {
      if (!container) return null;
      if (!thumbCache[container]) {
        const im = new Image();
        im.onload = () => draw(performance.now());
        im.src = `./img/${container}-cut.webp`;
        thumbCache[container] = im;
      }
      const im = thumbCache[container];
      return im.complete && im.naturalWidth > 0 ? im : null;
    }

    // Floating dust motes around the right-side lamp cone
    const motes = Array.from({ length: 28 }, (_, i) => ({
      nx: 0.56 + Math.abs((Math.sin(i * 45.1) * 9991) % 1) * 0.40,
      ny: 0.16 + Math.abs((Math.sin(i * 91.7) * 5113) % 1) * 0.64,
      vy: 0.00013 + (i % 4) * 0.00006,
      vx: ((i % 5) - 2) * 0.000045,
      r: 0.85 + (i % 3) * 0.5,
      ph: i * 1.15,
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
      const dx = (boxW - dw) * (boxW / boxH < 1.3 ? 0.9 : 0.58); // tall phone view: keep the lamp in frame
      const dy = (boxH - dh) * 0.48;
      return { dx, dy, dw, dh };
    }

    function computeClockRect(rect, w, h) {
      const isNarrow = w < 520;
      const cw = isNarrow ? Math.min(118, Math.max(104, w * 0.31)) : Math.min(168, Math.max(146, rect.dw * 0.17));
      const ch = isNarrow ? 48 : 68;
      const centerX = rect.dx + rect.dw * (isNarrow ? 0.47 : 0.5);
      const x = Math.round(Math.max(14, Math.min(w - cw - 14, centerX - cw * 0.5)));
      const tableBottomY = rect.dy + rect.dh * 0.805;
      const y = Math.round(Math.max(18, Math.min(h - ch - 34, tableBottomY - ch)));
      const box = { x, y, w: Math.round(cw), h: Math.round(ch) };
      const key = `${box.x},${box.y},${box.w},${box.h}`;
      if (canvas.dataset.clockBox !== key) {
        canvas.dataset.clockBox = key;
      }
      return box;
    }

    function resize() {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width) return;
      width = Math.round(rect.width);
      height = Math.round(rect.height || 268);
      dpr = Math.min(window.devicePixelRatio || 1, window.innerWidth <= 520 ? 3 : 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      maskCanvas.width = canvas.width;
      maskCanvas.height = canvas.height;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      maskCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(performance.now());
    }

    let curDrink = null;
    let curLineup = null;
    let drinkSince = 0;
    function setState({
      drinkItem,
      lineup,
      status,
      remMg,
      peakMg,
      unknownMg,
      overLimit,
      clockStr,
      showClock,
      dayNote,
      offsetMin,
      hudLabel,
      dawnLabel,
      nightstandItems,
      pulseClock,
      snap,
    }) {
      curStatus = status || curStatus;
      curRemMg = typeof remMg === "number" ? remMg : curRemMg;
      curUnknownMg = !!unknownMg;
      if (clockStr) curClockStr = clockStr;
      curShowClock = showClock !== false;
      if (typeof dayNote === "string") curDayNote = dayNote;
      if (typeof offsetMin === "number") curOffsetMin = offsetMin;
      curHudLabel = typeof hudLabel === "string" ? hudLabel : "";
      curDawnLabel = typeof dawnLabel === "string" && width >= 520 ? dawnLabel : "";

      targetIntensity = caffeineToIntensity(curRemMg, {
        unknownMg: curUnknownMg,
        overLimit: !!overLimit,
        peakMg: typeof peakMg === "number" ? peakMg : 150,
      });

      if (Array.isArray(nightstandItems)) {
        curNightstand = nightstandItems.slice(-11);
        curNightstand.forEach((it) => getThumbImg(it.container));
      }
      if (lineup !== undefined) {
        curLineup = lineup && lineup.map((it, i) => ({ ...it, now: curLineup?.[i] && !snap && !reduced ? curLineup[i].now : it.level }));
        curLineup?.forEach((it) => getThumbImg(it.container));
      }
      if (drinkItem !== undefined && drinkItem !== curDrink) {
        curDrink = drinkItem;
        drinkSince = performance.now();
        getThumbImg(curDrink);
      }
      if (pulseClock) {
        clockPulse = 1.0;
        clockPress = 1.0;
      }
      if (snap || reduced) {
        curIntensity = targetIntensity;
        draw(performance.now());
      }
    }

    function hitClockZone(px, py) {
      if (!curShowClock || plainClock) return null;
      const pad = 8;
      if (
        px >= clockRect.x - pad &&
        px <= clockRect.x + clockRect.w + pad &&
        py >= clockRect.y - pad &&
        py <= clockRect.y + clockRect.h + pad
      ) {
        return curOffsetMin > 0 && px < clockRect.x + clockRect.w * 0.28 ? "prev" : "next";
      }
      return null;
    }

    // Touch-scroll safe tap detection & hover cursor
    canvas.addEventListener("pointermove", (e) => {
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const z = hitClockZone(px, py);
      if (z !== hoverZone) {
        hoverZone = z;
        canvas.style.cursor = z ? "pointer" : "default";
      }
    });
    canvas.addEventListener("pointerleave", () => {
      hoverZone = null;
      canvas.style.cursor = "default";
    });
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
      const zone = hitClockZone(px, py);
      if (zone) {
        clockPulse = 1.0;
        clockPress = 1.0;
        onClockStep(zone === "prev" ? -60 : 60);
      }
    });
    canvas.addEventListener("pointercancel", () => {
      downPt = null;
    });

    function drawRadialLitRoom(rect, w, h, b, lampX, lampY) {
      if (!litReady || b <= 0.005) return;

      // Clear offscreen mask buffer and draw full lit photograph
      maskCtx.save();
      maskCtx.globalCompositeOperation = "source-over";
      maskCtx.clearRect(0, 0, w, h);
      maskCtx.drawImage(imgLit, rect.dx, rect.dy, rect.dw, rect.dh);

      // Physical lamp-centered radial light cone mask:
      // Low intensity -> tight warm pool around the linen shade only (far wall & window stay dark!)
      // High intensity -> expansive warm tungsten flood reaching across the wall and walnut console
      maskCtx.globalCompositeOperation = "destination-in";
      const outerR = rect.dw * (0.115 + Math.pow(b, 1.65) * 1.15);
      const innerR = outerR * (0.14 + b * 0.24);
      const peakAlpha = Math.min(1.0, 0.36 + b * 0.72);

      maskCtx.save();
      // Slight vertical stretch mimics open top/bottom cylinder lampshade throw
      maskCtx.translate(lampX, lampY);
      maskCtx.scale(1.0, 1.14);
      const grad = maskCtx.createRadialGradient(0, 0, Math.max(2, innerR * 0.35), 0, 0, Math.max(12, outerR));
      grad.addColorStop(0.0, `rgba(255, 255, 255, ${peakAlpha.toFixed(3)})`);
      grad.addColorStop(0.30, `rgba(255, 255, 255, ${(peakAlpha * (0.64 + b * 0.30)).toFixed(3)})`);
      grad.addColorStop(0.62, `rgba(255, 255, 255, ${(peakAlpha * (0.14 + b * 0.44)).toFixed(3)})`);
      grad.addColorStop(0.86, `rgba(255, 255, 255, ${(peakAlpha * Math.pow(b, 2.0) * 0.24).toFixed(3)})`);
      grad.addColorStop(1.0, "rgba(255, 255, 255, 0)");
      maskCtx.fillStyle = grad;
      maskCtx.fillRect(-w * 2, -h * 2, w * 4, h * 4);
      maskCtx.restore();
      maskCtx.restore();

      // Composite masked lit room onto dark base room
      ctx.drawImage(maskCanvas, 0, 0, w, h);

      // Warm incandescent filament core & Planckian color-temp shift (warmer amber when dim, golden when bright)
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      const gCol = Math.round(152 + b * 52);
      const bCol = Math.round(64 + b * 62);
      const coreR = rect.dw * (0.09 + b * 0.16);
      const core = ctx.createRadialGradient(lampX, lampY, 4, lampX, lampY, coreR);
      core.addColorStop(0, `rgba(255, ${gCol}, ${bCol}, ${(0.12 + b * 0.22).toFixed(3)})`);
      core.addColorStop(0.45, `rgba(255, ${Math.round(gCol * 0.85)}, ${Math.round(bCol * 0.65)}, ${(b * 0.10).toFixed(3)})`);
      core.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = core;
      ctx.fillRect(0, 0, w, h);

      // Soft directional tungsten light pool reflecting on the walnut tabletop right under the brass lamp
      const tableX = rect.dx + rect.dw * 0.805;
      const tableY = rect.dy + rect.dh * 0.775;
      const poolRx = rect.dw * (0.08 + b * 0.22);
      const poolRy = rect.dh * (0.035 + b * 0.055);
      ctx.save();
      ctx.translate(tableX, tableY);
      ctx.scale(1, poolRy / Math.max(1, poolRx));
      const pool = ctx.createRadialGradient(0, 0, 2, 0, 0, poolRx);
      pool.addColorStop(0, `rgba(255, 198, 122, ${(b * 0.19).toFixed(3)})`);
      pool.addColorStop(0.6, `rgba(235, 148, 72, ${(b * 0.07).toFixed(3)})`);
      pool.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = pool;
      ctx.beginPath();
      ctx.arc(0, 0, poolRx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.restore();

      return outerR;
    }

    // One drink standing on the table: shaded at night, warm on the lamp side, shadow falling away from the lamp
    // A lit drink is painted once per size and light level, then reused every frame
    const litCache = new Map();
    function litDrink(container, im, iw, ih, b) {
      const lv = Math.round(b * 25) / 25;
      const key = `${container}|${Math.ceil(iw * dpr)}|${lv}`;
      let cv = litCache.get(key);
      if (cv) return cv;
      if (litCache.size > 160) litCache.clear();
      cv = document.createElement("canvas");
      cv.width = Math.ceil(iw * dpr);
      cv.height = Math.ceil(ih * dpr);
      const ic = cv.getContext("2d");
      ic.drawImage(im, 0, 0, cv.width, cv.height);
      ic.globalCompositeOperation = "source-atop";
      ic.fillStyle = `rgba(9, 14, 26, ${(0.5 * (1 - lv)).toFixed(3)})`;
      ic.fillRect(0, 0, cv.width, cv.height);
      const warm = ic.createLinearGradient(cv.width, 0, 0, 0);
      warm.addColorStop(0, `rgba(255, 196, 112, ${(0.5 * lv).toFixed(3)})`);
      warm.addColorStop(0.55, `rgba(255, 180, 90, ${(0.12 * lv).toFixed(3)})`);
      warm.addColorStop(1, `rgba(12, 8, 4, ${(0.3 * lv).toFixed(3)})`);
      ic.fillStyle = warm;
      ic.fillRect(0, 0, cv.width, cv.height);
      litCache.set(key, cv);
      return cv;
    }
    function drawStanding(container, cx, baseY, maxW, maxH, b, alpha = 1) {
      const im = getThumbImg(container);
      if (!im) return;
      // Bottles and tea cups are smaller than cans and takeout cups in real life
      const real = { bottle: 0.8, "herbal-cup": 0.62, mug: 0.7, "dark-choc": 0.55, "soda-can": 0.86, can: 0.94, "can-tall": 1, "b-coffeemug": 0.7, "b-monster": 0.94, "b-theking": 0.94 }[container] || (container.startsWith("b-") ? 0.8 : 1);
      const k = Math.min((maxH * real) / im.naturalHeight, maxW / im.naturalWidth);
      const iw = im.naturalWidth * k;
      const ih = im.naturalHeight * k;
      const lit = litDrink(container, im, iw, ih, b);

      ctx.save();
      ctx.globalAlpha = alpha;
      const reach = iw * (0.35 + b * 0.75);
      const sh = ctx.createLinearGradient(cx + iw / 2, 0, cx - iw / 2 - reach, 0);
      sh.addColorStop(0, "rgba(0, 0, 0, 0.72)");
      sh.addColorStop(0.5, `rgba(0, 0, 0, ${(0.4 + b * 0.15).toFixed(2)})`);
      sh.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = sh;
      ctx.beginPath();
      ctx.ellipse(cx - reach / 2, baseY - 1, iw / 2 + reach / 2, Math.max(3, iw * 0.075), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.drawImage(lit, cx - iw / 2, baseY - ih, iw, ih);
      ctx.restore();
    }

    // The table fills from the middle to the right, four in a row. The drink being looked at stands in the next free place at the same size, so drinking it leaves it where it is
    function drawNightstandItems(rect, w, b, now) {
      const unit = clockRect.h;
      const baseY = clockRect.y + clockRect.h;
      if (curLineup) {
        const from = rect.dx + rect.dw * 0.4;
        const slot = (rect.dx + rect.dw * 0.75 - from) / curLineup.length;
        curLineup.forEach((it, i) => {
          it.now += (it.level - it.now) * 0.14;
          drawStanding(it.container, from + slot * (i + 0.5), baseY + 2, slot * 0.92, Math.max(unit * 1.25, slot * 2), it.now, 0.4 + 0.6 * Math.min(1, it.now * 2.4));
        });
      }
      const p = reduced ? 1 : Math.min(1, (now - drinkSince) / 260), ease = 1 - Math.pow(1 - p, 3);
      const all = curDrink ? [...curNightstand, { container: curDrink, ease }] : curNightstand;
      const slot = unit * 0.52, left = clockRect.x + clockRect.w + 8, mid = left + (rect.dx + rect.dw * 0.745 - left) / 2;
      const deep = Math.min(unit * 0.26, rect.dy + rect.dh * 0.842 - baseY); // never past the edge of the table
      all.forEach((it, i) => {
        const row = Math.floor(i / 4), e = it.ease ?? 1;
        drawStanding(it.container, mid + slot * ((i % 4) + (row === 1 ? 0.5 : row === 2 ? -0.25 : 0)), baseY + deep * [0.3, 0.65, 1][row] - (1 - e) * 14, unit * 0.9, unit * 1.3, b, e);
      });
    }

    function drawDeskClock(t, b) {
      const { x, y: rawY, w: cw, h: ch } = clockRect;
      const y = rawY + clockPress * 1.4;
      const isOff = b < 0.05 && !curUnknownMg;
      const isCompact = cw < 140;

      ctx.save();

      // 1. Dynamic cast shadow on walnut tabletop stretching LEFT away from the lamp on the right
      const shadowReach = 10 + b * 24;
      const castGrad = ctx.createLinearGradient(x + cw, y + ch, x - shadowReach, y + ch);
      castGrad.addColorStop(0, `rgba(0, 0, 0, ${(0.55 + b * 0.25).toFixed(2)})`);
      castGrad.addColorStop(0.7, `rgba(0, 0, 0, ${(0.22 + b * 0.22).toFixed(2)})`);
      castGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = castGrad;
      ctx.beginPath();
      ctx.moveTo(x - shadowReach, y + ch + 5);
      ctx.lineTo(x + cw + 4, y + ch + 5);
      ctx.lineTo(x + cw + 2, y + ch - 4);
      ctx.lineTo(x, y + ch - 2);
      ctx.closePath();
      ctx.fill();

      // Grounded contact shadow directly underneath the casing
      ctx.fillStyle = "rgba(0, 0, 0, 0.78)";
      ctx.beginPath();
      ctx.ellipse(x + cw * 0.5, y + ch + 2, cw * 0.51, 4.2, 0, 0, Math.PI * 2);
      ctx.fill();

      // Subtle LED reflection on glossy walnut tabletop right in front of the clock
      const refColor = isOff ? "126, 184, 160" : "240, 186, 108";
      const refGrad = ctx.createRadialGradient(x + cw * 0.5, y + ch + 5, 2, x + cw * 0.5, y + ch + 6, cw * 0.48);
      refGrad.addColorStop(0, `rgba(${refColor}, ${(isOff ? 0.14 : 0.12 + b * 0.08).toFixed(3)})`);
      refGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = refGrad;
      ctx.fillRect(x, y + ch, cw, 14);

      // 2. Thin top perspective chamfer catching warm tungsten light from the lamp on the right
      ctx.beginPath();
      ctx.moveTo(x + 6, y - 4);
      ctx.lineTo(x + cw - 6, y - 4);
      ctx.lineTo(x + cw - 1, y + 1);
      ctx.lineTo(x + 1, y + 1);
      ctx.closePath();
      const topGrad = ctx.createLinearGradient(x, y - 4, x + cw, y - 4);
      topGrad.addColorStop(0, "#1c1d22");
      topGrad.addColorStop(0.55, `rgb(${Math.round(34 + b * 36)}, ${Math.round(33 + b * 24)}, ${Math.round(36 + b * 10)})`);
      topGrad.addColorStop(1, `rgb(${Math.round(48 + b * 74)}, ${Math.round(44 + b * 50)}, ${Math.round(44 + b * 22)})`);
      ctx.fillStyle = topGrad;
      ctx.fill();

      // 3. Matte anodized Braun charcoal casing
      const bodyGrad = ctx.createLinearGradient(x, y, x + cw, y + ch);
      bodyGrad.addColorStop(0, "#191a1f");
      bodyGrad.addColorStop(1, "#0c0d10");
      roundedRectPath(ctx, x, y, cw, ch, 5);
      ctx.fillStyle = bodyGrad;
      ctx.fill();

      // Crisp bezel rim with subtle tungsten specular highlight on right edge + hover/pulse highlight
      const rimAlpha = hoverZone ? 0.65 : 0.22 + b * 0.28 + clockPulse * 0.45;
      const rimGrad = ctx.createLinearGradient(x, y, x + cw, y);
      rimGrad.addColorStop(0, `rgba(242, 237, 228, ${(hoverZone ? 0.35 : 0.14).toFixed(2)})`);
      rimGrad.addColorStop(1, isOff ? `rgba(126, 184, 160, ${rimAlpha.toFixed(2)})` : `rgba(242, 196, 126, ${rimAlpha.toFixed(2)})`);
      ctx.strokeStyle = rimGrad;
      ctx.lineWidth = hoverZone || clockPulse > 0.1 ? 1.3 : 1.0;
      ctx.stroke();

      // 4. Recessed dark smoked-glass OLED face
      const pad = 4;
      roundedRectPath(ctx, x + pad, y + pad, cw - pad * 2, ch - pad * 2, 3);
      ctx.fillStyle = "#06070a";
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
      ctx.lineWidth = 0.8;
      ctx.stroke();

      // Subtle glass sheen diagonal
      ctx.save();
      roundedRectPath(ctx, x + pad, y + pad, cw - pad * 2, ch - pad * 2, 3);
      ctx.clip();
      const sheen = ctx.createLinearGradient(x, y, x + cw * 0.65, y + ch);
      sheen.addColorStop(0, "rgba(255, 255, 255, 0.045)");
      sheen.addColorStop(0.5, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = sheen;
      ctx.fillRect(x + pad, y + pad, cw - pad * 2, ch - pad * 2);
      ctx.restore();

      // 5. Top micro status row inside glass (day/offset + LED status dot)
      const topMetaY = y + (isCompact ? 13 : 16);
      ctx.font = `600 ${isCompact ? 8 : 9.5}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.fillStyle = curOffsetMin !== 0 ? "rgba(240, 203, 139, 0.9)" : "rgba(182, 175, 164, 0.72)";
      ctx.textAlign = "left";
      const offsetTag =
        curOffsetMin === 0
          ? curDayNote
          : `${curDayNote} ${curOffsetMin > 0 ? "+" : ""}${Math.round(curOffsetMin / 60)}h`;
      ctx.fillText(offsetTag, x + 9, topMetaY);

      // LED indicator dot top-right
      const dotColor = isOff ? "#7eb8a0" : curStatus === "dim" ? "#dfa554" : "#d4694a";
      ctx.fillStyle = dotColor;
      ctx.beginPath();
      ctx.arc(x + cw - 11, topMetaY - 3, 2.3, 0, Math.PI * 2);
      ctx.fill();

      // 6. Crisp glowing digital clock numerals (23:30)
      const digitY = y + (isCompact ? 32 : 44);
      ctx.save();
      ctx.font = `700 ${isCompact ? 18 : 26}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textAlign = "center";
      ctx.fillStyle = isOff ? "#9ecdb9" : "#f6d294";
      ctx.shadowColor = isOff ? "rgba(126, 184, 160, 0.55)" : "rgba(240, 178, 92, 0.65)";
      ctx.shadowBlur = 7 + clockPulse * 6;
      ctx.fillText(curClockStr, x + cw * 0.5, digitY);
      ctx.restore();

      if (plainClock) {
        ctx.restore();
        return;
      }

      // 7. Subtle left/right interactive chevrons (< only appears once stepped past bedtime)
      const nextAlpha = hoverZone === "next" ? 0.95 : 0.44 + 0.16 * (0.5 + 0.5 * Math.sin(t * 2.4));
      ctx.font = `700 ${isCompact ? 12 : 14}px sans-serif`;
      ctx.textAlign = "center";
      if (curOffsetMin > 0) {
        const prevAlpha = hoverZone === "prev" ? 0.95 : 0.38;
        ctx.fillStyle = `rgba(242, 237, 228, ${prevAlpha.toFixed(2)})`;
        ctx.fillText("‹", x + 14, digitY - (isCompact ? 2 : 3));
      }
      ctx.fillStyle = isOff
        ? `rgba(158, 205, 185, ${nextAlpha.toFixed(2)})`
        : `rgba(246, 210, 148, ${nextAlpha.toFixed(2)})`;
      ctx.fillText("›", x + cw - 14, digitY - (isCompact ? 2 : 3));

      // 8. Quiet bottom micro-label inside glass
      ctx.font = `500 ${isCompact ? 8 : 9}px sans-serif`;
      ctx.textAlign = "center";
      ctx.fillStyle = hoverZone ? "rgba(242, 237, 228, 0.9)" : "rgba(202, 195, 184, 0.62)";
      const microHint =
        isOff && curOffsetMin > 0
          ? isCompact ? "" : "소등 · 눌러서 되돌리기"
          : isCompact
          ? ""
          : "시계를 눌러 +1시간";
      ctx.fillText(microHint, x + cw * 0.5, y + ch - 7);
      ctx.textAlign = "left";

      ctx.restore();
    }

    function draw(now) {
      const t = now * 0.001;
      const w = width;
      const h = height;
      const b = Math.max(0, Math.min(1, curIntensity));

      ctx.fillStyle = "#0a0e18";
      ctx.fillRect(0, 0, w, h);

      const rect = coverRect(1280, 720, w, h);
      clockRect = computeClockRect(rect, w, h);

      // 1. Dark night bedroom base
      if (offReady) {
        ctx.drawImage(imgOff, rect.dx, rect.dy, rect.dw, rect.dh);
      }

      // 2. Lamp-centered radial lighting falloff (expands/contracts physically from bulb)
      const lampX = rect.dx + rect.dw * 0.808;
      const lampAt = `${(lampX / w).toFixed(3)},${((rect.dy + rect.dh * 0.36) / h).toFixed(3)}`;
      if (canvas.dataset.lamp !== lampAt) canvas.dataset.lamp = lampAt; // wall.js lights the page from here
      const lampY = rect.dy + rect.dh * 0.348;
      const activeOuterR = drawRadialLitRoom(rect, w, h, b, lampX, lampY) || 0;

      // 3. Subtle dust motes strictly within the active radial light cone
      if (b > 0.08 && activeOuterR > 0) {
        for (const m of motes) {
          const mx = rect.dx + m.nx * rect.dw;
          const my = rect.dy + m.ny * rect.dh;
          const dist = Math.hypot(mx - lampX, (my - lampY) * 0.88);
          if (dist > activeOuterR * 0.82) continue;
          const falloff = 1 - dist / (activeOuterR * 0.82);
          const alpha = b * falloff * (0.14 + 0.22 * Math.sin(t * 1.9 + m.ph));
          ctx.fillStyle = `rgba(255, 232, 184, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(mx, my, m.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 4. Twinkling stars inside the Seoul apartment window (brighter when lamp is dim/off)
      const nightVis = 1 - b * 0.85;
      if (nightVis > 0.12) {
        for (const s of stars) {
          const sx = rect.dx + s.nx * rect.dw;
          const sy = rect.dy + s.ny * rect.dh;
          const tw = 0.45 + 0.55 * Math.sin(t * 2.4 + s.ph);
          ctx.fillStyle = `rgba(225, 240, 255, ${(nightVis * tw * 0.68).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 5. Logged items resting beside the bedside clock on the walnut table
      drawNightstandItems(rect, w, b, now);

      // 6. Interactive Braun-style bedside desk clock physically grounded on the table
      if (curShowClock) drawDeskClock(t, b);

      // 7. Clean top-left hairline badge only when 25mg clear time crosses Seoul sunrise
      if (curDawnLabel) {
        ctx.save();
        ctx.font = w < 460 ? "600 10.5px sans-serif" : "600 11.5px sans-serif";
        const tw = ctx.measureText(curDawnLabel).width;
        const bx = 14;
        const by = 14;
        const bw = Math.min(w - 28, tw + 22);
        const bh = 26;
        ctx.fillStyle = "rgba(11, 11, 14, 0.82)";
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = "rgba(223, 165, 84, 0.55)";
        ctx.lineWidth = 1;
        ctx.strokeRect(bx, by, bw, bh);
        ctx.fillStyle = "#f0cb8b";
        ctx.fillText(curDawnLabel, bx + 11, by + 17, bw - 20);
        ctx.restore();
      }

      // 8. Restrained cinema bottom vignette & crisp hairline readout
      const scrim = ctx.createLinearGradient(0, h - 54, 0, h);
      scrim.addColorStop(0, "rgba(7, 8, 11, 0)");
      scrim.addColorStop(1, "rgba(7, 8, 11, 0.3)");
      ctx.fillStyle = scrim;
      ctx.fillRect(0, h - 54, w, 54);

      ctx.font = "600 12px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillStyle =
        curStatus === "off" ? "#7eb8a0" : curStatus === "dim" ? "#dfa554" : "#d4694a";
      const tag =
        curHudLabel; // the caption right below already says how much is left
      ctx.fillText(tag, 16, h - 14);

    }

    let rafId = 0;
    function tick(now) {
      curIntensity += (targetIntensity - curIntensity) * 0.095;
      if (Math.abs(targetIntensity - curIntensity) < 0.001) curIntensity = targetIntensity;
      clockPulse *= 0.86;
      if (clockPulse < 0.01) clockPulse = 0;
      clockPress *= 0.78;
      if (clockPress < 0.02) clockPress = 0;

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
    // 창 크기는 그대로인데 방 높이만 바뀔 때도(어젯밤 기록이 나온 아침) 그림이 눌리지 않게 다시 맞춘다
    const watch = window.ResizeObserver && new ResizeObserver(() => { const r = canvas.getBoundingClientRect(); if (Math.abs(r.width - width) > 0.5 || Math.abs(r.height - height) > 0.5) resize(); });
    if (watch) watch.observe(canvas);
    if (!reduced) {
      rafId = requestAnimationFrame(tick);
    }

    return {
      setState,
      getClockHitBox() {
        return { ...clockRect };
      },
      resize,
      destroy() {
        cancelAnimationFrame(rafId);
        window.removeEventListener("resize", resize);
        if (watch) watch.disconnect();
      },
    };
  }

  return { createStage, caffeineToIntensity };
});
