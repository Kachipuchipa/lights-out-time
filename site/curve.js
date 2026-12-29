/* 내 해독 곡선: 시각마다 남은 카페인을 빛 막대와 선으로 그린다. 문지르면 그 시각의 양이 보인다. */
(function () {
  "use strict";
  const Calc = window.CaffeineCalc;
  const state = { bedtimeMin: 1410, showGhostCurve: false };
  let hlNow = 5;
  const effectiveHL = () => hlNow;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const clearAt = (items, target, now) => Calc.clearTime(items, state.bedtimeMin, hlNow, target, now);
  const showMg = (mg) => (mg < 25 ? Math.min(24, Math.round(mg)) : mg < 50 ? Math.min(49, Math.round(mg)) : Math.round(mg));
  function mountInteractiveDecayChart(hostEl, { items, startMin, bedRem, status, title = "", hint = "", showCompare = true }) {
    if (!hostEl) return;
    const hl = effectiveHL();
    const compareHl = hl >= 6.0 ? 5.0 : 6.5;
    const compareLabel = hl >= 6.0 ? "보통 5h 비교" : "민감 6.5h 비교";

    // Earliest intake to show full multi-cup ramp-up cleanly!
    const validItems = (items || []).filter((it) => it && it.mg > 0);
    const now = new Date();
    const dated = (validItems.length > 0 ? validItems : [{ mg: 0, timeMin: Calc.normClockMin(startMin) }]).map((it) => ({
      ...it,
      loggedAtMs: Number.isFinite(it.loggedAtMs) ? it.loggedAtMs : Calc.drinkEpochMs(it.timeMin, state.bedtimeMin, now),
    }));
    const startEpoch = Math.min(...dated.map((it) => it.loggedAtMs));
    const startDate = new Date(startEpoch);
    const graphStartAxis = startDate.getHours() * 60 + startDate.getMinutes();
    const hrsFromStartToBed = (Calc.bedtimeEpochMs(state.bedtimeMin, now) - startEpoch) / 3600000;
    const startPastBed = hrsFromStartToBed <= 0;
    const clear50 = clearAt(dated, Calc.CAUTION_MG, now);
    const clear25 = clearAt(dated, Calc.SAFE_MG, now);
    const offsetLatestH = (Math.max(...dated.map((it) => it.loggedAtMs)) - startEpoch) / 3600000;
    const clear50FromStartH = clear50.alreadyClear ? null : (clear50.clearEpochMs - startEpoch) / 3600000;
    const clear25FromStartH = clear25.alreadyClear ? null : (clear25.clearEpochMs - startEpoch) / 3600000;
    const seriesFor = (halfLife, stepMin) => {
      const pts = [];
      for (let m = 0; m <= dur * 60; m += stepMin) {
        const at = startEpoch + m * 60000;
        pts.push({ offsetH: m / 60, atMs: at, timeMin: (graphStartAxis + m) % 1440, mg: Calc.remainingAtTime(dated, 0, halfLife, at) });
      }
      return pts;
    };

    const targetEndH = Math.max(
      10,
      hrsFromStartToBed + 3,
      clear25FromStartH !== null ? clear25FromStartH + 1.5 : offsetLatestH + 8
    );
    const dur = Math.max(10, Math.min(60, Math.ceil(targetEndH)));

    const series = seriesFor(hl, 10);
    const ghostSeries = state.showGhostCurve
      ? seriesFor(compareHl, 15)
      : null;

    // Drawn at its real width, so labels are real 13px text on a phone too
    const W = Math.round(Math.max(280, Math.min(1112, hostEl.clientWidth || innerWidth - 36)));
    const H = 290;
    const padL = 2;
    const padR = 2;
    const padT = 58;
    const padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const rawMax = Math.max(
      60,
      ...series.map((p) => p.mg),
      ...(ghostSeries ? ghostSeries.map((p) => p.mg) : [0])
    );
    const maxMg = Math.ceil((rawMax * 1.06) / 10) * 10;

    const xOf = (h) => padL + (Math.max(0, Math.min(dur, h)) / dur) * plotW;
    const yOf = (mg) => padT + (1 - Math.min(Math.max(0, mg), maxMg) / maxMg) * plotH;

    const pathD = series
      .map((p, i) => `${i === 0 ? "M" : "L"}${xOf(p.offsetH).toFixed(1)},${yOf(p.mg).toFixed(1)}`)
      .join(" ");
    const areaD = `${pathD} L${xOf(dur).toFixed(1)},${yOf(0).toFixed(1)} L${xOf(0).toFixed(1)},${yOf(0).toFixed(1)} Z`;
    const ghostPathD = ghostSeries
      ? ghostSeries
          .map((p, i) => `${i === 0 ? "M" : "L"}${xOf(p.offsetH).toFixed(1)},${yOf(p.mg).toFixed(1)}`)
          .join(" ")
      : "";

    const y50 = yOf(50);
    const y25 = yOf(25);
    const y0 = yOf(0);
    const strokeCol = status === "off" ? "#7eb8a0" : status === "dim" ? "#dfa554" : "#f0866a";
    const uid = `cg${Math.random().toString(36).slice(2, 7)}`;

    // X ticks
    const tickStep = [2, 3, 4, 6, 8, 12, 24].find((t) => (t / dur) * plotW >= 62) || 24;
    let xTicks = "";
    for (let h = 0; h <= dur; h += tickStep) {
      const x = xOf(h);
      const tLbl = Calc.formatTime24(graphStartAxis + h * 60);
      xTicks += `<text x="${x.toFixed(1)}" y="${H - 10}" fill="#8e8980" font-size="13" text-anchor="${h === 0 ? "start" : x > W - 24 ? "end" : "middle"}" font-family="inherit">${tLbl}</text>`;
    }

    // One slim bar of light per step of time: tall and red while the lamp would stay on, low and green once it can go out
    const tierCol = (mg) => (mg < Calc.SAFE_MG ? "#7eb8a0" : mg < Calc.CAUTION_MG ? "#dfa554" : "#f0866a");
    const barCount = Math.floor(plotW / 7);
    let bars = "";
    for (let k = 0; k < barCount; k++) {
      const h = ((k + 0.5) / barCount) * dur;
      const mg = Calc.remainingAtTime(dated, 0, hl, startEpoch + h * 3600000);
      const y = yOf(mg);
      if (y0 - y < 1.5) continue;
      bars += `<rect x="${(xOf(h) - 1.7).toFixed(1)}" y="${y.toFixed(1)}" width="3.4" height="${(y0 - y).toFixed(1)}" rx="1.7" fill="${tierCol(mg)}" style="--i:${k}"/>`;
    }

    // Each cup: a small lit point where it was drunk
    let spikePins = "";
    if (validItems.length > 0) {
      dated.forEach((it) => {
        const ih = (it.loggedAtMs - startEpoch) / 3600000;
        if (ih < 0 || ih > dur) return;
        const pt = series.reduce((best, p) => (Math.abs(p.offsetH - ih) < Math.abs(best.offsetH - ih) ? p : best), series[0]);
        spikePins += `<circle cx="${Math.max(6, xOf(ih)).toFixed(1)}" cy="${yOf(pt.mg).toFixed(1)}" r="4.5" fill="#f2ede4" stroke="#14110f" stroke-width="2"/>`;
      });
    }

    // Bedtime: the night starts here
    const bedX = !startPastBed && hrsFromStartToBed <= dur ? xOf(hrsFromStartToBed) : null;
    const bedY = yOf(bedRem);
    const anchorAt = (x) => (x < 64 ? "start" : x > W - 64 ? "end" : "middle");
    const bedMarker =
      bedX !== null
        ? `<line x1="${bedX.toFixed(1)}" y1="46" x2="${bedX.toFixed(1)}" y2="${y0.toFixed(1)}" stroke="#f2ede4" stroke-width="1" stroke-opacity="0.55"/>
           <circle cx="${bedX.toFixed(1)}" cy="${bedY.toFixed(1)}" r="12" fill="${strokeCol}" fill-opacity="0.28"/>
           <circle cx="${bedX.toFixed(1)}" cy="${bedY.toFixed(1)}" r="5.5" fill="${strokeCol}" stroke="#f2ede4" stroke-width="2"/>
           <text x="${bedX.toFixed(1)}" y="16" fill="#b9b1a6" font-size="13" text-anchor="${anchorAt(bedX)}" font-family="inherit">잘 때 ${Calc.formatTime24(state.bedtimeMin)}</text>
           <text x="${bedX.toFixed(1)}" y="39" fill="#f2ede4" font-size="21" font-weight="700" text-anchor="${anchorAt(bedX)}" font-family="inherit">${showMg(bedRem)}mg</text>`
        : "";

    // The minute the lamp can go out; steps down a line when it would run into the bedtime label
    const c25X = clear25FromStartH !== null && clear25FromStartH <= dur ? xOf(clear25FromStartH) : null;
    const c25Low = c25X !== null && bedX !== null && Math.abs(c25X - bedX) < 112;
    const c25Top = c25Low ? Math.max(82, y25 - 62) : 16;
    const c25At = c25Low && c25X >= bedX ? "start" : c25Low ? "end" : c25X !== null ? anchorAt(c25X) : "middle";
    const c25Tx = c25X === null ? 0 : c25Low ? c25X + (c25X >= bedX ? 8 : -8) : c25X;
    const c25Marker =
      c25X !== null
        ? `<line x1="${c25X.toFixed(1)}" y1="${c25Low ? c25Top - 12 : 46}" x2="${c25X.toFixed(1)}" y2="${y0.toFixed(1)}" stroke="#7eb8a0" stroke-width="1" stroke-opacity="0.75"/>
           <circle cx="${c25X.toFixed(1)}" cy="${y25.toFixed(1)}" r="5.5" fill="#14110f" stroke="#7eb8a0" stroke-width="2.4"/>
           <text x="${c25Tx.toFixed(1)}" y="${c25Top}" fill="#b9b1a6" font-size="13" text-anchor="${c25At}" font-family="inherit">불 꺼질 시간</text>
           <text x="${c25Tx.toFixed(1)}" y="${c25Top + 23}" fill="#f2ede4" font-size="21" font-weight="700" text-anchor="${c25At}" font-family="inherit">${Calc.formatTime24(clear25.clearMin)}</text>`
        : "";
    const chartKey = `${dated.map((it) => `${it.mg}@${it.loggedAtMs}`).join()}|${hl}`;
    const drawIn = hostEl.dataset.drawn !== chartKey;
    hostEl.dataset.drawn = chartKey;

    const defaultHint =
      clear25.alreadyClear
        ? "이미 25mg 아래입니다 · 곡선을 문지르면 시각마다 보입니다"
        : `25mg 아래로: ${clear25.dayPrefix}${Calc.formatTime24(clear25.clearMin)} · 곡선을 문지르면 시각마다 보입니다`;

    hostEl.innerHTML = `
      <div class="curve-toolbar">
        <div class="curve-readout" data-curve-readout>
          <span class="curve-readout-dot" data-curve-dot style="background:${strokeCol}"></span>
          <span class="curve-readout-txt" data-curve-txt>${esc(title ? `${title} · ` : "")}${esc(hint || defaultHint)}</span>
        </div>
        ${
          showCompare
            ? `<button type="button" class="curve-ghost-btn${state.showGhostCurve ? " is-active" : ""}" data-toggle-ghost aria-pressed="${state.showGhostCurve ? "true" : "false"}">${esc(compareLabel)}</button>`
            : ""
        }
      </div>
      <div class="curve-svg-wrap">
        <svg class="decay-svg interactive-decay-svg${drawIn ? " is-drawing" : ""}" viewBox="0 0 ${W} ${H}" role="img" aria-label="시간별 체내 잔여 카페인 해독 곡선">
          <defs>
            <linearGradient id="${uid}-tier" gradientUnits="userSpaceOnUse" x1="0" y1="${padT}" x2="0" y2="${y0.toFixed(1)}">
              ${[[maxMg, "#f0866a"], [58, "#f0866a"], [44, "#dfa554"], [30, "#dfa554"], [20, "#7eb8a0"], [0, "#7eb8a0"]].map(([mg, c]) => `<stop offset="${((yOf(mg) - padT) / plotH).toFixed(3)}" stop-color="${c}"/>`).join("")}
            </linearGradient>
            <linearGradient id="${uid}-fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.95"/><stop offset="1" stop-color="#fff" stop-opacity="0.16"/></linearGradient>
            <mask id="${uid}-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect y="${padT}" width="${W}" height="${plotH}" fill="url(#${uid}-fade)"/></mask>
            <filter id="${uid}-glow" filterUnits="userSpaceOnUse" x="-20" y="0" width="${W + 40}" height="${H}"><feGaussianBlur stdDeviation="9"/></filter>
          </defs>
          ${xTicks}
          <path d="${areaD}" fill="url(#${uid}-tier)" opacity="0.3" filter="url(#${uid}-glow)"/>
          <g class="curve-bars" mask="url(#${uid}-mask)">${bars}</g>
          <line x1="${padL}" y1="${y25.toFixed(1)}" x2="${W - padR}" y2="${y25.toFixed(1)}" stroke="#7eb8a0" stroke-opacity="0.5"/>
          <text x="${(c25X !== null && c25X > W - 60 ? c25X - 12 : W - padR).toFixed(1)}" y="${(c25X !== null && c25X > W - 60 ? y25 + 17 : y25 - 7).toFixed(1)}" fill="#d8d0c4" stroke="#14110f" stroke-width="3" paint-order="stroke" font-size="13" text-anchor="end" font-family="inherit">25mg</text>
          <line x1="${padL}" y1="${y0.toFixed(1)}" x2="${W - padR}" y2="${y0.toFixed(1)}" stroke="rgba(242,237,228,0.2)"/>
          ${ghostPathD ? `<path d="${ghostPathD}" fill="none" stroke="rgba(242,237,228,0.42)" stroke-width="1.5" stroke-dasharray="4 4" stroke-linejoin="round"/>` : ""}
          <path class="curve-line is-halo" pathLength="1" d="${pathD}" fill="none" stroke="url(#${uid}-tier)" stroke-width="9" stroke-opacity="0.55" filter="url(#${uid}-glow)"/>
          <path class="curve-line" pathLength="1" d="${pathD}" fill="none" stroke="url(#${uid}-tier)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
          <g class="curve-marks">
          ${spikePins}
          ${c25Marker}
          ${bedMarker}
          </g>
          <g class="curve-crosshair" data-crosshair style="display:none">
            <line data-ch-line x1="0" y1="${padT}" x2="0" y2="${y0.toFixed(1)}" stroke="#f2ede4" stroke-width="1" stroke-opacity="0.65"/>
            <circle data-ch-halo cx="0" cy="0" r="8" fill="${strokeCol}" fill-opacity="0.24"/>
            <circle data-ch-dot cx="0" cy="0" r="4.2" fill="#f2ede4" stroke="#0b0b0c" stroke-width="1.8"/>
          </g>
        </svg>
      </div>
    `;

    // Ghost comparison toggle
    const ghostBtn = hostEl.querySelector("[data-toggle-ghost]");
    if (ghostBtn) {
      ghostBtn.addEventListener("click", () => {
        state.showGhostCurve = !state.showGhostCurve;
        mountInteractiveDecayChart(hostEl, { items, startMin, bedRem, status, title, showCompare });
      });
    }

    // Live mouse + touch crosshair scrub
    const svg = hostEl.querySelector("svg");
    const chGroup = hostEl.querySelector("[data-crosshair]");
    const chLine = hostEl.querySelector("[data-ch-line]");
    const chHalo = hostEl.querySelector("[data-ch-halo]");
    const chDot = hostEl.querySelector("[data-ch-dot]");
    const txtEl = hostEl.querySelector("[data-curve-txt]");
    const dotEl = hostEl.querySelector("[data-curve-dot]");

    const updateScrub = (clientX) => {
      if (!svg || !chGroup || series.length === 0) return;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0) return;
      const svgX = ((clientX - rect.left) / rect.width) * W;
      const frac = Math.max(0, Math.min(1, (svgX - padL) / plotW));
      const idx = Math.round(frac * (series.length - 1));
      const pt = series[idx];
      if (!pt) return;
      const px = xOf(pt.offsetH);
      const py = yOf(pt.mg);
      const pSt = Calc.lampStatus(pt.mg);
      const pCol = pSt === "off" ? "#7eb8a0" : pSt === "dim" ? "#dfa554" : "#d4694a";
      const pWord = pSt === "off" ? "괜찮음 (25mg 미만)" : pSt === "dim" ? "주의 (25~50mg)" : "위험 (잠들기 어려울 수 있음)";
      const dayOff = Calc.dayDiff(pt.atMs, now);
      const dPrefix = dayOff < 0 ? "어제 " : dayOff === 0 ? "오늘 " : dayOff === 1 ? "내일 " : dayOff === 2 ? "모레 " : `${dayOff}일 뒤 `;

      chGroup.style.display = "";
      chLine.setAttribute("x1", px.toFixed(1));
      chLine.setAttribute("x2", px.toFixed(1));
      chHalo.setAttribute("cx", px.toFixed(1));
      chHalo.setAttribute("cy", py.toFixed(1));
      chHalo.setAttribute("fill", pCol);
      chDot.setAttribute("cx", px.toFixed(1));
      chDot.setAttribute("cy", py.toFixed(1));
      if (dotEl) dotEl.style.background = pCol;
      if (txtEl) {
        txtEl.textContent = `${dPrefix}${Calc.formatTime24(pt.timeMin)} · 체내 추정 잔량 ${Math.round(pt.mg)}mg · ${pWord}`;
      }
    };

    const resetScrub = () => {
      if (chGroup) chGroup.style.display = "none";
      if (dotEl) dotEl.style.background = strokeCol;
      if (txtEl) txtEl.textContent = `${title ? `${title} · ` : ""}${defaultHint}`;
    };

    if (svg) {
      let dragging = false;
      svg.addEventListener("pointerdown", (e) => {
        dragging = true;
        updateScrub(e.clientX);
      });
      svg.addEventListener("pointermove", (e) => {
        if (e.pointerType === "mouse" || dragging) updateScrub(e.clientX);
      });
      svg.addEventListener("pointerup", () => {
        dragging = false;
      });
      svg.addEventListener("pointerleave", () => {
        dragging = false;
        resetScrub();
      });
    }
  }
  window.NightCurve = {
    showMg,
    draw(host, { items, bedMin, halfLife, title }) {
      state.bedtimeMin = bedMin; hlNow = halfLife;
      const now = new Date(), bedRem = Calc.totalRemainingAtBedtime(items, bedMin, halfLife, now);
      mountInteractiveDecayChart(host, { items, startMin: items[0]?.timeMin ?? 960, bedRem, status: Calc.lampStatus(bedRem), title, showCompare: false });
    },
  };
})();
