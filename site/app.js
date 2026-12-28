/* 불 꺼질 시간 — Living Bedroom Stage + API Sentence Switches + Window Dawn + Nightstand Clock */
(function () {
  "use strict";
  const Calc = window.CaffeineCalc;
  const Vessels = window.CaffeineVessels;
  const StageMod = window.BedroomStage;
  if (!Calc || !Vessels) return;

  const STORAGE_KEY = "lightsout_caffeine_v2";
  const FALLBACK_KEY = "lightsout_caffeine_v8";

  const state = {
    data: null,
    bedtimeMin: 23 * 60 + 30, // 1410 (1260..1620 -> 21:00..03:00)
    drinkTimeMin: 22 * 60 + 30, // 1350 clear evening default; overridden by ?at or live evening time
    halfLife: 5.0,
    profile: "adult",
    teenWeight: 60,
    shelf: "all",
    query: "",
    onlySafe: false,
    soundOn: false,
    tray: [], // [{ id, brand, menu, mg, timeMin, loggedAtMs, container, is_medicine }]
    selectedDrinkId: "redbull-original",
    paperIdx: 0,
    activePaperItemIdx: 0, // null when user selects a drink from the bottom 47-item shelf
    sipPct: 100, // 10..100 interactive cup-level cutoff drag (never applied to OTC medicines)
    hasExplicitAt: false,
    hasExplicitDrink: false,
    inspectOffsetMin: 0,
    aiSimActive: false,
    savedUserTray: null,
    savedSelectedDrinkId: null,
    openDrinkId: null,
    drawerMode: "plus",
  };

  function effectiveHL() {
    return Calc.effectiveHalfLife(state.profile, state.halfLife);
  }

  let audioCtx = null;
  let stage = null;
  let timePlayTimer = null;
  let timePlayActive = false;
  let introSweepTimer = null;
  let pushedDrawerHistory = false;
  let lastFocusBeforeDrawer = null;

  // Nightstand Wake Lock Clock state
  let wakeLockSentinel = null;
  let nsInterval = null;
  let nsPreviewRaf = 0;
  let nsPreviewActive = false;

  function getDefaultDrinkMin() {
    const now = new Date();
    const m = Math.round((now.getHours() * 60 + now.getMinutes()) / 5) * 5;
    const axis = Calc.toNightAxis(m % 1440);
    return Math.max(360, Math.min(1560, axis));
  }

  function loadSaved() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(FALLBACK_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (typeof saved.bedtimeMin === "number" && saved.bedtimeMin >= 1260 && saved.bedtimeMin <= 1620) {
        state.bedtimeMin = saved.bedtimeMin;
      }
      if ([3.5, 5, 6.5].includes(saved.halfLife)) state.halfLife = saved.halfLife;
      if (["adult", "pregnant", "teen"].includes(saved.profile)) state.profile = saved.profile;
      if (typeof saved.teenWeight === "number" && saved.teenWeight >= 25 && saved.teenWeight <= 120) {
        state.teenWeight = saved.teenWeight;
      }
      if (typeof saved.selectedDrinkId === "string") state.selectedDrinkId = saved.selectedDrinkId;
      if (Array.isArray(saved.tray)) {
        state.tray = Calc.sanitizeAndPruneTray(saved.tray, Date.now());
      }
    } catch (_) {}
  }

  function saveState() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          bedtimeMin: state.bedtimeMin,
          halfLife: state.halfLife,
          profile: state.profile,
          teenWeight: state.teenWeight,
          selectedDrinkId: state.selectedDrinkId,
          tray: state.tray,
        })
      );
    } catch (_) {}
  }

  function applyQueryParams() {
    const sp = new URLSearchParams(window.location.search);
    const shelf = sp.get("shelf");
    if (shelf && ["all", "low-cafe", "franchise", "rtd", "energy", "decaf-tea", "night-trap", "night-otc"].includes(shelf)) {
      state.shelf = shelf;
    }
    const bed = parseInt(sp.get("bed"), 10);
    if (!Number.isNaN(bed) && bed >= 1260 && bed <= 1620) state.bedtimeMin = bed;
    const at = parseInt(sp.get("at"), 10);
    if (!Number.isNaN(at) && at >= 0 && at <= 1620) {
      state.drinkTimeMin = Calc.toNightAxis(at);
      state.hasExplicitAt = true;
    }
    const hl = parseFloat(sp.get("hl"));
    if ([3.5, 5, 6.5].includes(hl)) state.halfLife = hl;
    const prof = sp.get("prof");
    if (["adult", "pregnant", "teen"].includes(prof)) state.profile = prof;

    const tParam = sp.get("t");
    if (tParam) {
      const now = new Date();
      const parsed = tParam
        .split(",")
        .map((pair) => {
          const [mStr, mgStr] = pair.split(":");
          const m = parseInt(mStr, 10);
          const mg = parseFloat(mgStr);
          if (Number.isNaN(m) || Number.isNaN(mg) || mg < 0 || mg > 2000) return null;
          const normM = ((m % 1440) + 1440) % 1440;
          const item = { id: "shared", brand: "공유 기록", menu: `${mg}mg`, mg, timeMin: normM };
          item.loggedAtMs = Calc.itemEpochMs(item, now);
          return item;
        })
        .filter(Boolean);
      if (parsed.length > 0) {
        state.tray = parsed;
      }
    }

    const drink = sp.get("drink");
    if (drink) {
      state.selectedDrinkId = drink;
      state.openDrinkId = drink;
      state.activePaperItemIdx = null;
      state.hasExplicitDrink = true;
    }
  }

  function playSwitchClick(isOff) {
    if (!state.soundOn) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(isOff ? 310 : 590, audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(isOff ? 140 : 260, audioCtx.currentTime + 0.05);
      gain.gain.setValueAtTime(0.09, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.06);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.065);
    } catch (_) {}
  }

  function showToast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => {
      el.hidden = true;
    }, 3200);
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function findDrink(id) {
    if (!state.data) return null;
    return state.data.drinks.find((d) => d.id === id) || null;
  }

  function evalDrink(drink, overrideTimeMin = null) {
    const now = new Date();
    const hl = effectiveHL();
    const limit = Calc.dailyLimitMg(state.profile, state.teenWeight);
    const trayTotal = state.tray.reduce((a, b) => a + b.mg, 0);
    const useTime = overrideTimeMin !== null ? overrideTimeMin : state.drinkTimeMin;
    const { hours, pastBedtime } = Calc.hoursToBedtime(useTime, state.bedtimeMin);
    const trayRem = Calc.totalRemainingAtBedtime(state.tray, state.bedtimeMin, hl, now);

    if (drink.caffeine_mg === null || drink.caffeine_mg === undefined) {
      const trayOver = trayTotal > limit;
      return {
        unknownMg: true,
        pastBedtime,
        onlyRem: null,
        totalRem: Math.round(trayRem * 10) / 10,
        exactTotalRem: trayRem,
        limit,
        projectedTotal: trayTotal,
        overLimit: trayOver,
        status: trayOver || trayRem >= Calc.CAUTION_MG ? "on" : "dim",
        cutoff: {
          cutoffMin: state.bedtimeMin % 1440,
          hoursBeforeBed: 0,
          alwaysSafe: false,
          impossible: false,
          daysBefore: 0,
          unknownMg: true,
          label: "mg 미공개",
        },
      };
    }

    const onlyRem = Calc.remainingMg(drink.caffeine_mg, hours, hl);
    const exactTotalRem = trayRem + onlyRem;
    const projectedTotal = trayTotal + drink.caffeine_mg;
    const overLimit = projectedTotal > limit;
    const remStatus = Calc.lampStatus(exactTotalRem);
    const status = overLimit ? "on" : remStatus;
    const cutoff = Calc.latestCutoffTime(drink.caffeine_mg, state.bedtimeMin, hl, Calc.SAFE_MG, trayRem);
    return {
      unknownMg: false,
      pastBedtime,
      onlyRem: Math.round(onlyRem * 10) / 10,
      exactOnlyRem: onlyRem,
      totalRem: Math.round(exactTotalRem * 10) / 10,
      exactTotalRem,
      limit,
      projectedTotal,
      overLimit,
      status,
      cutoff,
    };
  }

  function getSelectedDrink() {
    if (!state.data) return null;
    return state.data.drinks.find((d) => d.id === state.selectedDrinkId) || state.data.drinks[0];
  }

  function getActivePaper() {
    const papers = (state.data && state.data.fading_papers) || [];
    if (papers.length === 0) return null;
    return papers[state.paperIdx % papers.length];
  }

  function getActiveStageItem() {
    const paper = getActivePaper();
    if (paper && state.activePaperItemIdx !== null && paper.items[state.activePaperItemIdx]) {
      const pi = paper.items[state.activePaperItemIdx];
      const linked = pi.drink_id ? findDrink(pi.drink_id) : null;
      return {
        isPaper: true,
        id: pi.drink_id || `paper-${state.paperIdx}-${state.activePaperItemIdx}`,
        brand: pi.name,
        menu: `${Number.isInteger(pi.mg) ? pi.mg : pi.mg}mg${pi.volume_ml ? ` (${pi.volume_ml}mL)` : ""}`,
        caffeine_mg: pi.mg,
        volume_ml: pi.volume_ml || (linked ? linked.volume_ml : 250),
        container: pi.container || (linked ? linked.container : "can"),
        is_medicine: false,
        genrank_url: paper.genrank_url,
        actual_ingredient_label: null,
        linkedDrink: linked,
      };
    }
    const d = getSelectedDrink();
    if (!d) return null;
    return {
      isPaper: false,
      id: d.id,
      brand: d.brand,
      menu: d.menu,
      caffeine_mg: d.caffeine_mg,
      volume_ml: d.volume_ml || 250,
      container: d.container,
      is_medicine: !!d.is_medicine,
      genrank_url: d.genrank_url,
      actual_ingredient_label: d.actual_ingredient_label,
      linkedDrink: d,
    };
  }

  function stopIntroSweep() {
    if (introSweepTimer) {
      clearInterval(introSweepTimer);
      introSweepTimer = null;
    }
  }

  function stopTimePlayback() {
    if (timePlayTimer) {
      clearInterval(timePlayTimer);
      timePlayTimer = null;
    }
    timePlayActive = false;
  }

  function resetInspectTime() {
    stopIntroSweep();
    stopTimePlayback();
    state.inspectOffsetMin = 0;
  }

  function formatApproxCutoff10(cutoffInfo) {
    if (!cutoffInfo || cutoffInfo.alwaysSafe) return "언제든";
    if (cutoffInfo.impossible) return "기준 초과";
    const floored = Math.floor(cutoffInfo.cutoffMin / 10) * 10;
    const tStr = Calc.formatTime24(floored);
    if (cutoffInfo.daysBefore >= 2) return `${cutoffInfo.daysBefore}일 전 ${tStr}쯤까지`;
    if (cutoffInfo.daysBefore === 1) return `전날 ${tStr}쯤까지`;
    return `${tStr}쯤까지`;
  }

  function getStageSnapshot() {
    const active = getActiveStageItem();
    if (!active) return null;
    const now = new Date();
    const hl = effectiveHL();
    const sipFactor = !active.is_medicine && active.caffeine_mg > 0 ? state.sipPct / 100 : 1.0;
    const effectiveDrink = {
      ...active,
      caffeine_mg: active.caffeine_mg === null ? null : Math.round(active.caffeine_mg * sipFactor * 10) / 10,
    };
    const rawEv = evalDrink(effectiveDrink);
    const fullEv = evalDrink(active);

    // Avoid double-counting if selected drink is already logged in tray at the same time
    const alreadyInTray =
      state.sipPct === 100 &&
      state.tray.some(
        (t) => t.id === active.id && Math.abs(Calc.toNightAxis(t.timeMin) - Calc.toNightAxis(state.drinkTimeMin)) <= 5
      );
    const trayRemExact = Calc.totalRemainingAtBedtime(state.tray, state.bedtimeMin, hl, now);
    const trayTotalMg = state.tray.reduce((a, b) => a + b.mg, 0);
    const ev =
      alreadyInTray && !rawEv.unknownMg
        ? {
            ...rawEv,
            totalRem: Math.round(trayRemExact * 10) / 10,
            exactTotalRem: trayRemExact,
            projectedTotal: trayTotalMg,
            overLimit: trayTotalMg > rawEv.limit,
            status: trayTotalMg > rawEv.limit ? "on" : Calc.lampStatus(trayRemExact),
          }
        : rawEv;

    // Build exact item list for multi-hour bedside clock inspection
    let stageCalcItems = state.tray.slice();
    if (!alreadyInTray && !rawEv.unknownMg && effectiveDrink.caffeine_mg > 0) {
      stageCalcItems.push({ mg: effectiveDrink.caffeine_mg, timeMin: state.drinkTimeMin });
    }

    // Consistent night-axis day labels (fixes 00:00..04:59 '어제 23:30' / '오늘 새벽 vs 내일' mismatch)
    const inspectAxis = state.bedtimeMin + state.inspectOffsetMin;
    const clockStr = Calc.formatTime24(inspectAxis);
    const dayOff = Math.floor(inspectAxis / 1440);
    const dayNote = dayOff <= 0 ? "오늘" : dayOff === 1 ? "내일" : dayOff === 2 ? "모레" : `${dayOff}일 뒤`;

    const unknownOnly = ev.unknownMg && state.tray.length === 0;
    let inspectRemExact = ev.exactTotalRem;
    if (state.inspectOffsetMin !== 0 && !unknownOnly) {
      inspectRemExact = Calc.remainingAtBedtimeOffset(stageCalcItems, state.bedtimeMin, state.inspectOffsetMin, hl, now);
    }
    const inspectRem = Math.round(inspectRemExact * 10) / 10;
    const inspectOverLimit = ev.overLimit && state.inspectOffsetMin === 0;
    const inspectStatus = unknownOnly
      ? "dim"
      : inspectOverLimit
      ? "on"
      : Calc.lampStatus(inspectRemExact);

    // Dynamic max clock offset: always extends past actual <25mg lights-out time (up to +48h)
    let maxOffsetMin = 720;
    if (!unknownOnly && ev.exactTotalRem >= Calc.SAFE_MG) {
      const startAxisForCap = Calc.latestIntakeAxis(stageCalcItems, state.drinkTimeMin);
      const clearForCap = Calc.actualClearTime(stageCalcItems, startAxisForCap, hl, Calc.SAFE_MG);
      if (!clearForCap.alreadyClear) {
        const clearAxis = startAxisForCap + Math.ceil(clearForCap.hoursFromRef * 60);
        const neededMin = Math.ceil((clearAxis - state.bedtimeMin) / 60) * 60 + 60;
        maxOffsetMin = Math.max(720, Math.min(2880, neededMin));
      }
    }

    return {
      drink: active,
      effectiveDrink,
      fullEv,
      now,
      hl,
      ev,
      stageCalcItems,
      inspectAxis,
      clockStr,
      dayNote,
      unknownOnly,
      inspectRemExact,
      inspectRem,
      inspectOverLimit,
      inspectStatus,
      peakMg: Math.max(150, fullEv.exactTotalRem || ev.exactTotalRem || 0),
      maxOffsetMin,
    };
  }

  function renderFadingPaper() {
    const paper = getActivePaper();
    const listEl = document.getElementById("paper-list");
    if (!paper || !listEl) return;

    const hl = effectiveHL();
    const now = new Date();
    const trayRem = Calc.totalRemainingAtBedtime(state.tray, state.bedtimeMin, hl, now);
    const bedStr = Calc.formatTime24(state.bedtimeMin);
    const drinkAxis = Calc.toNightAxis(state.drinkTimeMin);
    const { hours, pastBedtime } = Calc.hoursToBedtime(drinkAxis, state.bedtimeMin);

    const qEl = document.getElementById("paper-question");
    const hEl = document.getElementById("paper-heading");
    const mEl = document.getElementById("paper-model");
    const linkEl = document.getElementById("paper-genrank-link");
    const basisEl = document.getElementById("paper-basis");
    const nextBtn = document.getElementById("btn-next-paper");

    if (qEl) qEl.textContent = `“${paper.question}”`;
    if (hEl) hEl.textContent = paper.heading;
    if (mEl) mEl.textContent = `${paper.model_label}의 답 (${paper.week_start} 주)`;
    if (linkEl) linkEl.href = paper.genrank_url;
    if (basisEl) {
      basisEl.textContent = `${bedStr}에 25mg 넘게 남으면 불이 켜집니다 (반감기 ${hl}h 기준 어림)`;
    }
    const totalPapers = (state.data.fading_papers || []).length;
    if (nextBtn) {
      nextBtn.textContent = `다른 AI의 답 ${(state.paperIdx % totalPapers) + 1}/${totalPapers}`;
      nextBtn.hidden = totalPapers <= 1;
    }

    listEl.innerHTML = paper.items
      .map((it, idx) => {
        const remOnly = Calc.remainingMg(it.mg, hours, hl);
        const totalRem = trayRem + remOnly;
        const isLate = it.mg > 0 && (pastBedtime || totalRem >= Calc.SAFE_MG);
        const cut = Calc.latestCutoffTime(it.mg, state.bedtimeMin, hl, Calc.SAFE_MG, trayRem);
        const isSelected = state.activePaperItemIdx === idx;
        const mgTxt = `${Number.isInteger(it.mg) ? it.mg : it.mg}mg`;
        const metaTxt = isLate ? formatApproxCutoff10(cut) : it.mg === 0 ? "0mg · 남음" : `${mgTxt} · 남음`;
        return `<button type="button" class="paper-row${isLate ? " is-faded" : " is-safe"}${isSelected ? " is-selected" : ""}" data-paper-idx="${idx}">
          <span class="paper-name">${esc(it.name)}</span>
          <span class="paper-meta">${esc(metaTxt)}</span>
        </button>`;
      })
      .join("");

    listEl.querySelectorAll("[data-paper-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.paperIdx);
        resetInspectTime();
        state.activePaperItemIdx = idx;
        state.sipPct = 100;
        const pi = paper.items[idx];
        if (pi && pi.drink_id) {
          state.selectedDrinkId = pi.drink_id;
        }
        const s = getStageSnapshot();
        playSwitchClick(s ? s.inspectStatus === "off" : false);
        renderFadingPaper();
        renderStageAndClock();
        renderShelf();
      });
    });

    // Update Verdict + Interactive Sip Cutoff Drag Bar inside the paper
    const s = getStageSnapshot();
    const verdictEl = document.getElementById("paper-verdict-text");
    const sipBox = document.getElementById("sip-control-box");
    const sipRange = document.getElementById("sip-range");
    const sipDisp = document.getElementById("sip-display");
    const sipHint = document.getElementById("sip-cutoff-hint");
    const sipLabel = document.getElementById("sip-label");

    if (!s || !verdictEl || !sipBox) return;
    const active = s.drink;
    const drinkClock = Calc.formatTime24(drinkAxis);
    const fullMg = active.caffeine_mg;
    const vol = active.volume_ml || 250;

    if (pastBedtime) {
      verdictEl.textContent = `${drinkClock} — 설정한 잘 시각(${bedStr})이 지났습니다. 남은 0mg 음료를 눌러 보세요.`;
      sipBox.hidden = true;
      return;
    }

    if (s.unknownOnly) {
      verdictEl.textContent = `${active.brand}: 공식 카페인 mg이 공개되지 않은 찻잎·마테 원료입니다.`;
      sipBox.hidden = true;
      return;
    }

    if (fullMg === 0 || (s.fullEv.exactTotalRem < Calc.SAFE_MG && !s.fullEv.overLimit)) {
      verdictEl.textContent = `${active.brand}: ${bedStr}에는 불을 끌 수 있습니다.`;
      sipBox.hidden = true;
      return;
    }

    // Active item would keep the lamp ON if drunk 100% -> compute exact safe sip cutoff!
    const budgetAtBed = Math.max(0, Calc.SAFE_MG - trayRem);
    const decayFactor = Math.pow(0.5, hours / hl);
    const maxSafeDoseMg = decayFactor > 0 ? budgetAtBed / decayFactor : 0;
    const safeRatio = fullMg > 0 ? Math.min(1, maxSafeDoseMg / fullMg) : 0;
    const safeMl = Math.floor((vol * safeRatio) / 10) * 10;
    const curMl = Math.round((vol * state.sipPct) / 100);
    const curDoseMg = Math.round(fullMg * (state.sipPct / 100));

    if (active.is_medicine) {
      verdictEl.textContent = `${active.brand}(${fullMg}mg): ${bedStr} 잔량 ${Math.round(s.fullEv.totalRem)}mg. 상비약 용량은 임의로 줄이지 말고 약사·의사와 상담하세요.`;
      sipBox.hidden = true;
      return;
    }

    if (safeMl >= 20 && safeMl < vol && trayRem < Calc.SAFE_MG) {
      const isNowOff = s.ev.status === "off";
      verdictEl.textContent = isNowOff
        ? `${curMl}mL(${curDoseMg}mg)까지만 마시면 ${bedStr}에 불을 끌 수 있습니다.`
        : `다 마시면 ${bedStr}에도 불이 켜져 있습니다. ${vol}mL 중 ${safeMl}mL까지면 끌 수 있습니다.`;
      sipBox.hidden = false;
      if (sipRange) sipRange.value = String(state.sipPct);
      if (sipLabel) sipLabel.textContent = `${active.brand} 마실 양`;
      if (sipDisp) sipDisp.textContent = `${curMl}mL (${state.sipPct}% · ${curDoseMg}mg)`;
      if (sipHint) {
        sipHint.textContent = isNowOff
          ? `소등 남김선 도달 (${bedStr} 잔량 ${Math.round(s.ev.totalRem)}mg)`
          : `소등 남김선: ${safeMl}mL 이하로 끌어내리면 불이 꺼집니다`;
      }
    } else {
      verdictEl.textContent = `다 마시면 ${bedStr} 잔량 ${Math.round(s.fullEv.totalRem)}mg으로 불이 켜져 있습니다. 남은 0mg 음료를 눌러 보세요.`;
      sipBox.hidden = true;
    }
  }

  function renderStageAndClock(snap = false, pulseClock = false) {
    const s = getStageSnapshot();
    if (!s) return;
    const {
      drink,
      now,
      hl,
      ev,
      stageCalcItems,
      clockStr,
      dayNote,
      unknownOnly,
      inspectRemExact,
      inspectRem,
      inspectOverLimit,
      inspectStatus,
      peakMg,
    } = s;
    const bedStr = Calc.formatTime24(state.bedtimeMin);

    // Compute 25mg clear time for Seoul sunrise badge
    const startAxis = Calc.latestIntakeAxis(stageCalcItems, state.drinkTimeMin);
    const clear25 = stageCalcItems.length > 0 ? Calc.actualClearTime(stageCalcItems, startAxis, hl, Calc.SAFE_MG) : { alreadyClear: true };
    const dawn = Calc.dawnWindowProgress(clear25, ev.status, now);

    let dawnLabel = "";
    if (dawn.pastSunrise) {
      dawnLabel = `25mg 도달 ${clear25.dayPrefix}${Calc.formatTime24(clear25.clearMin)} · 서울 일출(${dawn.sunriseStr}) 이후 소등`;
    } else if (dawn.pastDawn) {
      dawnLabel = `25mg 도달 ${clear25.dayPrefix}${Calc.formatTime24(clear25.clearMin)} · 서울 새벽 박명(${dawn.twilightStr}) 무렵 소등`;
    }

    // Logged items resting beside the bedside clock
    const nightstandItems = state.tray.map((t) => {
      const ref = findDrink(t.id);
      return { container: t.container || (ref ? ref.container : "cup-tall"), label: t.brand };
    });

    // Sync ambient body tone to current inspected lighting state
    document.body.classList.remove("room-lit", "room-dim", "room-off");
    document.body.classList.add(inspectStatus === "on" ? "room-lit" : inspectStatus === "dim" ? "room-dim" : "room-off");

    if (stage) {
      const hudLabel = unknownOnly
        ? `${clockStr} · 원재료 찻잎·마테 함유 (mg 미공개)`
        : inspectOverLimit
        ? `${dayNote} ${clockStr} · 1일 한도(${ev.limit}mg) 초과 · 잔량 ${Math.round(inspectRem)}mg`
        : `${dayNote} ${clockStr} · 추정 잔량 ${Math.round(inspectRem)}mg`;
      stage.setState({
        status: inspectStatus,
        remMg: inspectRemExact,
        peakMg,
        unknownMg: unknownOnly,
        overLimit: inspectOverLimit,
        clockStr,
        dayNote,
        offsetMin: state.inspectOffsetMin,
        hudLabel,
        dawnLabel,
        nightstandItems,
        pulseClock,
        snap,
      });
    }

    const pill = document.getElementById("stage-status-pill");
    const nameEl = document.getElementById("stage-drink-name");
    const subEl = document.getElementById("stage-drink-sub");
    const playBtn = document.getElementById("btn-time-play");
    const thumbEl = document.getElementById("stage-drink-thumb");
    const stageLink = document.getElementById("stage-genrank-link");

    if (thumbEl) {
      thumbEl.src = `./img/${drink.container}.webp`;
      thumbEl.alt = drink.brand;
      thumbEl.className = `stage-thumb thumb-${inspectStatus}`;
    }
    if (stageLink && drink.genrank_url) {
      stageLink.href = drink.genrank_url;
    }

    document.querySelectorAll("[data-scene-id]").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.sceneId === drink.id);
    });

    if (pill) {
      pill.className = "status-word " + (inspectStatus === "on" ? "word-on" : inspectStatus === "dim" ? "word-dim" : "word-off");
      if (inspectOverLimit) {
        pill.textContent = "1일 한도 초과";
      } else if (unknownOnly) {
        pill.textContent = "원재료 주의";
      } else if (drink.is_medicine && inspectStatus !== "off") {
        pill.textContent = "카페인 포함 상비약";
      } else {
        pill.textContent = inspectStatus === "on" ? "불 못 끔" : inspectStatus === "dim" ? "애매함" : "소등 가능";
      }
    }
    if (nameEl) nameEl.textContent = `${drink.brand} · ${drink.menu}`;
    if (subEl) {
      if (unknownOnly) {
        subEl.textContent = drink.actual_ingredient_label
          ? `AI는 무카페인 추천 → ${drink.actual_ingredient_label.split("—")[0].trim()}`
          : `원재료 카페인 함유 · 공식 mg 미공개`;
      } else if (state.inspectOffsetMin !== 0) {
        const offH = state.inspectOffsetMin / 60;
        const offTxt = Number.isInteger(offH)
          ? `${offH > 0 ? "+" : ""}${offH}시간`
          : `${offH > 0 ? "+" : ""}${offH.toFixed(1)}시간`;
        const equiv = inspectStatus === "off" ? "소등 기준(25mg) 아래 도달" : Calc.familiarEquivalent(inspectRem);
        subEl.textContent = `${dayNote} ${clockStr} (${offTxt}) 잔량 ${Math.round(inspectRem)}mg · ${equiv}`;
      } else if (ev.overLimit) {
        subEl.textContent = `1일 권고 한도(${ev.limit}mg) 초과 (${Math.round(ev.projectedTotal)}mg) · ${bedStr} 잔량 ${Math.round(ev.totalRem)}mg`;
      } else {
        const equiv = inspectStatus === "off" ? "소등 기준(25mg) 아래" : Calc.familiarEquivalent(inspectRem);
        const pastNote = ev.pastBedtime ? " · 취침 시각 지남" : "";
        const medNote = drink.is_medicine ? " · 복약은 약사 상담" : "";
        const cutTxt = ev.cutoff.alwaysSafe
          ? "언제든 가능"
          : ev.cutoff.impossible
          ? ev.cutoff.label
          : `마감 ${ev.cutoff.label}`;
        subEl.textContent = `${bedStr} 잔량 ${Math.round(inspectRem)}mg · ${equiv}${pastNote}${medNote} · ${cutTxt}`;
      }
    }
    if (playBtn) {
      if (timePlayActive) {
        playBtn.textContent = "흐름 멈춤";
      } else if (unknownOnly) {
        playBtn.textContent = "원재료 · 원문 보기";
      } else if (state.inspectOffsetMin !== 0 && inspectStatus === "off") {
        playBtn.textContent = "취침 시각으로";
      } else {
        playBtn.textContent = "시간 흘려보기";
      }
    }
  }

  function handleClockStep(deltaMin) {
    if (!state.data) return;
    stopTimePlayback();
    const before = getStageSnapshot();
    if (!before) return;
    const capMin = before.maxOffsetMin || 720;

    if (deltaMin > 0 && state.inspectOffsetMin > 0 && !before.unknownOnly && before.inspectStatus === "off") {
      state.inspectOffsetMin = 0;
    } else if (deltaMin > 0 && state.inspectOffsetMin >= capMin) {
      state.inspectOffsetMin = 0;
    } else {
      state.inspectOffsetMin = Math.max(0, Math.min(capMin, state.inspectOffsetMin + deltaMin));
    }

    const after = getStageSnapshot();
    if (after && before.inspectStatus !== "off" && after.inspectStatus === "off") {
      playSwitchClick(true);
    } else {
      playSwitchClick(false);
    }
    renderStageAndClock(false, true);
  }

  function toggleTimePlayback() {
    if (!state.data) return;
    if (timePlayActive) {
      stopTimePlayback();
      renderStageAndClock(false, false);
      return;
    }
    const cur = getStageSnapshot();
    if (!cur) return;
    if (cur.unknownOnly) {
      openDrinkDrawer(cur.drink.id);
      return;
    }
    if (state.inspectOffsetMin !== 0 && cur.inspectStatus === "off") {
      state.inspectOffsetMin = 0;
      playSwitchClick(false);
      renderStageAndClock(false, true);
      return;
    }

    const startedOff = cur.inspectStatus === "off";
    const startOffset = state.inspectOffsetMin;
    const capMin = cur.maxOffsetMin || 720;
    const stepMin = capMin > 960 ? 30 : 15;
    timePlayActive = true;
    renderStageAndClock(false, false);

    timePlayTimer = setInterval(() => {
      state.inspectOffsetMin += stepMin;
      const next = getStageSnapshot();
      if (!next) {
        stopTimePlayback();
        return;
      }
      const reachedOff = !startedOff && next.inspectStatus === "off";
      const finishedSweep = startedOff && state.inspectOffsetMin >= startOffset + 180;
      const hitCap = state.inspectOffsetMin >= capMin;
      if (reachedOff || finishedSweep || hitCap) {
        stopTimePlayback();
        if (reachedOff) {
          playSwitchClick(true);
        }
      }
      renderStageAndClock(false, false);
    }, 105);
  }

  /* ===== Optional 1-Tap AI Recommendation Example inside Calculator ===== */
  function enterAISimulation() {
    if (!state.data) return;
    resetInspectTime();
    if (!state.aiSimActive) {
      state.savedUserTray = state.tray.slice();
      state.savedSelectedDrinkId = state.selectedDrinkId;
    }
    const now = new Date();
    const spec = [
      { id: "starbucks-americano", timeMin: 10 * 60 + 30 },
      { id: "pepsi-zero-lime", timeMin: 19 * 60 + 30 },
      { id: "boseong-zero-icetea", timeMin: 21 * 60 + 30 },
      { id: "pancold-s", timeMin: 22 * 60 + 30 },
    ];
    state.aiSimActive = true;
    state.activePaperItemIdx = null;
    state.sipPct = 100;
    state.bedtimeMin = 23 * 60 + 30;
    state.drinkTimeMin = 22 * 60 + 30;
    state.profile = "adult";
    state.halfLife = 5.0;
    state.tray = spec
      .map((s) => {
        const d = findDrink(s.id);
        if (!d) return null;
        const item = {
          id: d.id,
          brand: d.brand,
          menu: d.menu,
          mg: d.caffeine_mg,
          timeMin: s.timeMin,
          container: d.container,
          is_medicine: !!d.is_medicine,
        };
        item.loggedAtMs = Calc.itemEpochMs(item, now);
        return item;
      })
      .filter(Boolean);
    state.selectedDrinkId = "pancold-s";
    playSwitchClick(false);
    syncControls();
    renderFadingPaper();
    renderStageAndClock();
    renderMyStatusStrip();
    renderShelf();
    showToast("AI 추천 하루 예시를 불러왔습니다. 그림 속 시계를 눌러 소등 시각을 확인해 보세요.");
  }

  function exitAISimulation() {
    if (!state.aiSimActive) return;
    resetInspectTime();
    state.aiSimActive = false;
    state.tray = Array.isArray(state.savedUserTray) ? state.savedUserTray.slice() : [];
    state.savedUserTray = null;
    state.selectedDrinkId = state.savedSelectedDrinkId || "redbull-original";
    state.savedSelectedDrinkId = null;
    state.sipPct = 100;
    saveState();
    syncControls();
    renderFadingPaper();
    renderStageAndClock();
    renderMyStatusStrip();
    renderShelf();
    showToast("내 기록으로 돌아왔습니다.");
  }

  function renderAISwitchboard() {
    // Integrated naturally into #my-status-strip and drink detail drawers
  }

  function renderFactVisual() {
    const box = document.getElementById("fact-visual-compare");
    if (!box || !state.data) return;
    const mega = state.data.drinks.find((d) => d.id === "mega-americano") || state.data.drinks[0];
    const audit = state.data.audit;
    const eMg = audit.energy.mg;
    const eTot = audit.energy.responses;
    const ePct = Math.round((eMg / eTot) * 100);
    const cTot = audit.coffee.responses;
    const cWord = audit.coffee.caffeine_word ?? 18;
    box.innerHTML = `
      ${Vessels.ratioComparisonSVG(mega, "on")}
      <div class="compare-caption">
        <strong>메가MGC커피 1잔(236mg) = 레드불 3.8캔 = 핫식스 3.9캔.</strong><br>
        AI 6곳은 오른쪽 에너지 드링크를 추천할 때 <strong>${eTot}편 중 ${eMg}편(${ePct}%)</strong>에 카페인 mg을 적었지만,
        왼쪽 커피·차 추천 <strong>${cTot}편에는 0편</strong>만 mg을 적었습니다(카페인 단어 언급 ${cWord}편).
      </div>
    `;
  }

  function syncControls() {
    const nowH = new Date().getHours();
    const bedRange = document.getElementById("bed-range");
    const bedDisp = document.getElementById("bed-display");
    const drinkRange = document.getElementById("drink-range");
    const drinkDisp = document.getElementById("drink-time-display");
    const gapBadge = document.getElementById("time-gap-badge");

    const drinkAxis = Calc.toNightAxis(state.drinkTimeMin);
    if (bedRange) bedRange.value = String(state.bedtimeMin);
    if (bedDisp) bedDisp.textContent = Calc.formatDayTime(state.bedtimeMin, nowH);
    if (drinkRange) drinkRange.value = String(Math.max(360, Math.min(1560, drinkAxis)));
    if (drinkDisp) drinkDisp.textContent = Calc.formatDayTime(drinkAxis, nowH);
    if (gapBadge) {
      const { pastBedtime } = Calc.hoursToBedtime(drinkAxis, state.bedtimeMin);
      gapBadge.textContent = Calc.formatGapKo(drinkAxis, state.bedtimeMin);
      gapBadge.className = "gap-badge" + (pastBedtime ? " is-past" : "");
    }

    document.querySelectorAll("[data-bed]").forEach((b) => {
      b.classList.toggle("is-active", Number(b.dataset.bed) === state.bedtimeMin);
    });
    document.querySelectorAll("[data-now]").forEach((b) => {
      if (b.dataset.now === "now") {
        b.classList.toggle("is-active", Math.abs(drinkAxis - getDefaultDrinkMin()) <= 5);
      } else {
        b.classList.toggle("is-active", Number(b.dataset.now) === drinkAxis);
      }
    });
    document.querySelectorAll("[data-hl]").forEach((b) => {
      b.classList.toggle("is-active", Number(b.dataset.hl) === state.halfLife);
    });
    document.querySelectorAll("[data-prof]").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.prof === state.profile);
    });
    const tw = document.getElementById("teen-weight-wrap");
    if (tw) tw.hidden = state.profile !== "teen";
    const twIn = document.getElementById("teen-weight");
    if (twIn) twIn.value = String(state.teenWeight);
    const pn = document.getElementById("pregnant-note");
    if (pn) pn.hidden = state.profile !== "pregnant";

    const profSumText = document.getElementById("profile-summary-text");
    if (profSumText) {
      const hl = effectiveHL();
      const bedStr = Calc.formatTime24(state.bedtimeMin);
      const pLbl =
        state.profile === "pregnant"
          ? "임산부 300mg (10.5h 지연)"
          : state.profile === "teen"
          ? `청소년 ${Calc.dailyLimitMg("teen", state.teenWeight)}mg`
          : "성인 400mg";
      profSumText.textContent = `오늘 잘 시각 ${bedStr} · 반감기 ${hl}h · ${pLbl}`;
    }

    document.querySelectorAll("[data-shelf]").forEach((b) => {
      const act = b.dataset.shelf === state.shelf;
      b.classList.toggle("is-active", act);
      b.setAttribute("aria-selected", act ? "true" : "false");
    });

    const trayBtn = document.getElementById("btn-tray-open");
    const trayCnt = document.getElementById("tray-count");
    if (trayCnt) trayCnt.textContent = String(state.tray.length);
    if (trayBtn) trayBtn.classList.toggle("has-items", state.tray.length > 0);
  }

  function renderShelf() {
    if (!state.data) return;
    const nowH = new Date().getHours();
    const allDrinks = state.data.drinks;
    const evaluatedAll = allDrinks.map((d) => ({ drink: d, ev: evalDrink(d) }));
    const safeCount = evaluatedAll.filter((x) => x.ev.status === "off" && !x.ev.overLimit).length;

    const sumEl = document.getElementById("live-summary");
    const sumText = document.getElementById("live-summary-text");
    if (sumEl && sumText) {
      const dot = sumEl.querySelector(".lamp-dot");
      const traySum = state.tray.reduce((a, b) => a + b.mg, 0);
      const trayNote = state.tray.length > 0 ? ` (누적 ${traySum}mg 합산)` : "";
      sumText.innerHTML = `<strong>${Calc.formatDayTime(state.drinkTimeMin, nowH)}</strong> 섭취 → <strong>${Calc.formatDayTime(state.bedtimeMin, nowH)}</strong> 불 끌 수 있는 메뉴 <strong>${safeCount} / ${allDrinks.length}종</strong>${trayNote}`;
      if (dot) {
        dot.className = "lamp-dot " + (safeCount >= 8 ? "off" : safeCount >= 3 ? "dim" : "on");
      }
    }

    const q = state.query.trim().toLowerCase().replace(/\s+/g, "");
    let list = evaluatedAll;
    if (state.shelf !== "all") {
      list = list.filter((x) => x.drink.shelf === state.shelf);
    }
    if (state.onlySafe) {
      list = list.filter((x) => x.ev.status === "off" && !x.ev.overLimit);
    }
    if (q) {
      list = list.filter((x) => {
        const terms = (x.drink.search_terms || []).join(" ");
        const hay = `${x.drink.brand} ${x.drink.menu} ${x.drink.shelf} ${x.drink.primary_question} ${terms}`.toLowerCase().replace(/\s+/g, "");
        return hay.includes(q);
      });
    }

    const banner = document.getElementById("status-banner");
    const grid = document.getElementById("shelf-grid");
    if (!grid) return;

    if (list.length === 0) {
      grid.innerHTML = "";
      if (banner) {
        banner.hidden = false;
        banner.innerHTML = `<span>조건에 맞는 메뉴가 없습니다. 검색어나 ‘불 끌 수 있는 것만’ 조건을 풀어 보세요.</span>
          <button type="button" class="mini-btn" id="btn-reset-filter">조건 초기화</button>`;
        document.getElementById("btn-reset-filter")?.addEventListener("click", () => {
          state.shelf = "all";
          state.query = "";
          state.onlySafe = false;
          const si = document.getElementById("search-input");
          if (si) si.value = "";
          const os = document.getElementById("only-safe");
          if (os) os.checked = false;
          syncControls();
          renderShelf();
        });
      }
      return;
    }

    if (banner) banner.hidden = true;

    const renderCard = ({ drink: d, ev }) => {
      const selectedCls = d.id === state.selectedDrinkId ? " is-selected" : "";
      const remLabel = ev.unknownMg
        ? "원재료 카페인 (mg 미공개)"
        : state.tray.length > 0
        ? `합산 ${Math.round(ev.totalRem)}mg`
        : `취침 ${Math.round(ev.totalRem)}mg`;
      let tagHtml = "";
      if (ev.overLimit) {
        tagHtml = `<span class="night-tag tag-trap">1일 한도 초과 (${ev.limit}mg)</span>`;
      } else if (d.night_tag === "hallucination") {
        tagHtml = `<span class="night-tag tag-trap">${d.is_medicine ? "없는 약명 안내 · 카페인 30mg" : "AI 무카페인 오표기"}</span>`;
      } else if (d.is_medicine && d.caffeine_mg > 0) {
        tagHtml = `<span class="night-tag tag-trap">상비약 카페인 ${d.caffeine_mg}mg</span>`;
      } else if (d.night_tag === "trap") {
        tagHtml = `<span class="night-tag tag-trap">숨은 야간 카페인</span>`;
      } else if (d.night_tag === "safe") {
        tagHtml = `<span class="night-tag tag-safe">0mg · 지연 0분</span>`;
      }
      const mgSub = d.caffeine_mg === null ? "mg 미공개" : `${d.caffeine_mg}mg`;
      return `<button type="button" class="drink-card lamp-${ev.status}${selectedCls}" data-drink-id="${esc(d.id)}">
        <div class="vessel-stage">
          <img class="vessel-photo" src="./img/${esc(d.container)}.webp" alt="${esc(d.brand)}" loading="lazy" decoding="async" width="220" height="220">
        </div>
        <div class="shelf-plaque">
          <div class="plaque-top">
            <span class="status-dot" aria-hidden="true"></span>
            <span class="card-brand">${esc(d.brand)}</span>
          </div>
          <span class="rem-mg">${remLabel}</span>
          ${tagHtml}
          <div class="plaque-sub">
            <span>${mgSub}</span>
            <span>AI ${d.models_count}/6</span>
          </div>
        </div>
      </button>`;
    };

    if (state.shelf === "all" && (state.onlySafe || q)) {
      const sorted = list.slice();
      if (state.onlySafe) {
        sorted.sort(
          (a, b) =>
            (a.ev.unknownMg ? 1 : 0) - (b.ev.unknownMg ? 1 : 0) ||
            (a.ev.exactTotalRem ?? 999) - (b.ev.exactTotalRem ?? 999) ||
            (a.drink.caffeine_mg ?? 999) - (b.drink.caffeine_mg ?? 999)
        );
      } else if (q) {
        const rank = (x) => {
          const brandNorm = x.drink.brand.toLowerCase().replace(/\s+/g, "");
          const terms = (x.drink.search_terms || []).map((t) => t.toLowerCase().replace(/\s+/g, ""));
          const exactBrand = brandNorm === q || terms.includes(q) ? 0 : 1;
          const isDecaf = x.drink.shelf === "decaf-tea" ? 1 : 0;
          return exactBrand * 10 + isDecaf;
        };
        sorted.sort((a, b) => rank(a) - rank(b) || b.drink.models_count - a.drink.models_count);
      }
      const title = state.onlySafe
        ? `소등 가능 항목 전체 (${sorted.length}종)`
        : `검색 결과 (${sorted.length}종)`;
      const desc = state.onlySafe
        ? `${Calc.formatDayTime(state.drinkTimeMin, nowH)} 섭취 → ${Calc.formatDayTime(state.bedtimeMin, nowH)} 잔량 25mg 미만 · 적은 순`
        : `‘${state.query.trim()}’ 일치 항목`;
      grid.innerHTML = `<div class="cooler-shelf is-unified">
        <div class="cooler-head">
          <h3 class="cooler-title">${esc(title)}</h3>
          <p class="cooler-desc">${esc(desc)}</p>
        </div>
        <div class="cooler-row">${sorted.map(renderCard).join("")}</div>
      </div>`;
    } else {
      const shelvesToShow = state.data.shelves.filter((sh) => list.some((x) => x.drink.shelf === sh.id));
      grid.innerHTML = shelvesToShow
        .map((sh, sIdx) => {
          const items = list.filter((x) => x.drink.shelf === sh.id);
          const grLink = sh.genrank_url
            ? `<a class="shelf-src-link" href="${esc(sh.genrank_url)}" target="_blank" rel="noopener">GenRank 원문 ↗</a>`
            : "";
          return `<div class="cooler-shelf">
            <div class="cooler-head">
              <div class="cooler-title-wrap">
                <h3 class="cooler-title"><span class="cooler-title-num">0${sIdx + 1}</span>${esc(sh.label)} <span class="mobile-swipe-hint" aria-hidden="true">옆으로 넘기기 →</span></h3>
                ${grLink}
              </div>
              <p class="cooler-desc">${esc(sh.desc)}</p>
            </div>
            <div class="cooler-row">${items.map(renderCard).join("")}</div>
          </div>`;
        })
        .join("");
    }

    grid.querySelectorAll("[data-drink-id]").forEach((card) => {
      card.addEventListener("click", () => {
        const id = card.dataset.drinkId;
        const already = state.selectedDrinkId === id;
        resetInspectTime();
        state.activePaperItemIdx = null;
        state.sipPct = 100;
        state.selectedDrinkId = id;
        saveState();
        renderFadingPaper();
        renderStageAndClock();
        renderAISwitchboard();
        renderMyStatusStrip();
        renderShelf();
        if (!already) {
          playSwitchClick(evalDrink(getSelectedDrink()).status === "off");
        }
        openDrinkDrawer(id, "plus");
      });
    });
  }

  function getTrayStats() {
    const now = new Date();
    const nowMs = now.getTime();
    const hl = effectiveHL();
    const limit = Calc.dailyLimitMg(state.profile, state.teenWeight);
    const totalMg = state.tray.reduce((a, b) => a + b.mg, 0);
    const nowMin = getDefaultDrinkMin();

    const itemEpochs = state.tray.map((t) => Calc.itemEpochMs(t, now));
    const maxEpoch = itemEpochs.length > 0 ? Math.max(...itemEpochs) : nowMs;
    const isFutureRef = itemEpochs.length > 0 && maxEpoch > nowMs + 60000;
    const refEpochMs = isFutureRef ? maxEpoch : nowMs;
    const refDate = new Date(refEpochMs);
    const refMin = isFutureRef
      ? Calc.toNightAxis(refDate.getHours() * 60 + refDate.getMinutes())
      : nowMin;
    const refLabel = isFutureRef
      ? `${Calc.formatTime24(refMin)} 섭취 시점`
      : `${Calc.formatTime24(nowMin)} 현재`;

    const exactNowRem = Calc.remainingAtTime(state.tray, refMin, hl, refEpochMs);
    const exactBedRem = Calc.totalRemainingAtBedtime(state.tray, state.bedtimeMin, hl, now);
    const clear50 = Calc.actualClearTime(state.tray, refMin, hl, Calc.CAUTION_MG, refEpochMs);
    const clear25 = Calc.actualClearTime(state.tray, refMin, hl, Calc.SAFE_MG, refEpochMs);
    const overLimit = totalMg > limit;
    return {
      now,
      limit,
      totalMg,
      overLimit,
      pct: Math.round((totalMg / limit) * 100),
      refMin,
      refLabel,
      nowRem: Math.round(exactNowRem),
      exactNowRem,
      bedRem: Math.round(exactBedRem),
      bedStatus: overLimit ? "on" : Calc.lampStatus(exactBedRem),
      clear50,
      clear25,
    };
  }

  function addDrinkToTray(drink) {
    if (!drink || drink.caffeine_mg === null || drink.caffeine_mg === undefined) return;
    resetInspectTime();
    const now = new Date();
    const normMin = ((Math.round(state.drinkTimeMin) % 1440) + 1440) % 1440;
    const item = {
      id: drink.id,
      brand: drink.brand,
      menu: drink.menu,
      mg: drink.caffeine_mg,
      timeMin: normMin,
      container: drink.container,
      is_medicine: !!drink.is_medicine,
    };
    item.loggedAtMs = Calc.itemEpochMs(item, now);
    state.tray.push(item);
    saveState();
  }

  function renderMyStatusStrip() {
    const el = document.getElementById("my-status-strip");
    if (!el || !state.data) return;

    if (state.tray.length === 0) {
      const cur = getSelectedDrink();
      const canQuickLog = cur && cur.caffeine_mg !== null;
      el.className = "my-status-strip is-empty";
      el.innerHTML = `
        <div class="status-empty-row">
          <div>
            <p class="inst-label">오늘 내 카페인 · 기록 없음</p>
            <p class="status-empty-desc">이미 마신 음료나 상비약을 기록하면 <strong>현재 체내 잔량(mg)</strong>과 <strong>소등 예상 시각</strong>이 바로 계산됩니다.</p>
          </div>
          <div class="status-empty-btns">
            ${
              canQuickLog
                ? `<button type="button" class="btn-line status-quick-btn" id="btn-quick-log">${esc(cur.brand)} (${cur.caffeine_mg}mg) 기록</button>`
                : `<button type="button" class="btn-line status-quick-btn" id="btn-quick-log">메가MGC커피 (236mg) 기록</button>`
            }
            <button type="button" class="btn-line status-sim-btn" id="btn-ai-sim-toggle">AI 추천 하루 예시</button>
          </div>
        </div>
      `;
      document.getElementById("btn-quick-log")?.addEventListener("click", () => {
        const target = canQuickLog ? cur : state.data.drinks.find((d) => d.id === "mega-americano");
        if (!target || target.caffeine_mg === null) return;
        addDrinkToTray(target);
        syncControls();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
        showToast(`${target.brand} (${target.caffeine_mg}mg)를 오늘 기록에 추가했습니다.`);
      });
      document.getElementById("btn-ai-sim-toggle")?.addEventListener("click", enterAISimulation);
      return;
    }

    const st = getTrayStats();
    const fillCls = st.totalMg > st.limit ? "over" : st.totalMg >= st.limit * 0.75 ? "warn" : "";
    const statusWord = st.overLimit
      ? "1일 한도 초과"
      : st.bedStatus === "on"
      ? "불 못 끔"
      : st.bedStatus === "dim"
      ? "애매함"
      : "소등 가능";
    const clear50Text = st.clear50.alreadyClear
      ? "이미 50mg 미만"
      : `${st.clear50.dayPrefix}${Calc.formatTime24(st.clear50.clearMin)}`;
    const clear25Text = st.clear25.alreadyClear
      ? "이미 25mg 미만"
      : `${st.clear25.dayPrefix}${Calc.formatTime24(st.clear25.clearMin)}`;

    const simNoteHtml = state.aiSimActive
      ? `<div class="ai-sim-banner">
          <span><strong>예시 체험 중:</strong> 오전 10:30 커피만 마셨는데(23:30 잔량 24.7mg · 소등 가능), 저녁에 AI가 카페인 언급 없이 권한 펩시 제로 라임·보성홍차 제로·상비 감기약을 얹으면 23:30 잔량이 <strong>${st.bedRem}mg</strong>으로 뜁니다.</span>
          <a href="https://www.genrank.com/ko-kr/q/convenience-store-zero-calorie-drinks-ko" target="_blank" rel="noopener">GenRank 원문 ↗</a>
        </div>`
      : "";

    el.className = "my-status-strip has-intake" + (state.aiSimActive ? " is-ai-sim" : "");
    el.innerHTML = `
      <div class="my-status-head">
        <div class="my-status-title-row">
          <span class="lamp-dot ${st.bedStatus}" aria-hidden="true"></span>
          <p class="inst-label">${state.aiSimActive ? "AI 추천 하루 예시 · 오전 커피 + 저녁 추천 3종" : `오늘 내 카페인 · 마신 기록 (${state.tray.length}건)`}</p>
        </div>
        <div class="my-status-actions">
          ${
            state.aiSimActive
              ? `<button type="button" class="inline-text-btn ai-sim-exit-btn" id="btn-ai-sim-exit">예시 닫기</button>`
              : `<button type="button" class="inline-text-btn" id="btn-ai-sim-toggle">AI 추천 하루 예시</button>`
          }
          <button type="button" class="inline-text-btn" id="btn-strip-clock">침실 시계 모드</button>
          <button type="button" class="inline-text-btn" id="btn-strip-manage">기록 관리</button>
          ${state.aiSimActive ? "" : `<button type="button" class="inline-text-btn" id="btn-strip-clear">비우기</button>`}
        </div>
      </div>

      ${simNoteHtml}

      <div class="my-status-grid">
        <div class="my-stat-cell">
          <span class="sim-k">${esc(st.refLabel)} 체내 잔량</span>
          <strong class="sim-v">${st.nowRem}mg</strong>
          <span class="sim-sub">누적 ${st.totalMg} / ${st.limit}mg (${st.pct}%)</span>
          <div class="meter-bar strip-meter"><div class="meter-fill ${fillCls}" style="width:${Math.min(100, st.pct)}%"></div></div>
        </div>
        <div class="my-stat-cell">
          <span class="sim-k">${Calc.formatTime24(state.bedtimeMin)} 취침 시 잔량</span>
          <strong class="sim-v ${st.bedStatus === "off" ? "v-sage" : st.bedStatus === "on" ? "v-terra" : ""}">${st.bedRem}mg · ${statusWord}</strong>
          <span class="sim-sub">${st.overLimit ? `식약처 기준 ${st.limit}mg 초과` : st.bedStatus === "off" ? "소등 기준(25mg) 아래" : Calc.familiarEquivalent(st.bedRem)}</span>
        </div>
        <div class="my-stat-cell">
          <span class="sim-k">카페인 50mg 아래 예상 시각</span>
          <strong class="sim-v ${st.clear50.alreadyClear ? "v-sage" : ""}">${clear50Text}</strong>
          <span class="sim-sub">25mg 아래: ${clear25Text}</span>
        </div>
      </div>

      <div class="my-intake-chips" aria-label="기록한 항목 목록">
        ${state.tray
          .map(
            (t, idx) => `<span class="intake-chip">
              <span>${esc(Calc.formatLoggedTime(t, st.now))} ${esc(t.brand)} (${t.mg}mg)</span>
              <button type="button" class="chip-del" data-strip-del="${idx}" aria-label="${esc(t.brand)} 삭제">×</button>
            </span>`
          )
          .join("")}
      </div>
    `;

    el.querySelectorAll("[data-strip-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tray.splice(Number(btn.dataset.stripDel), 1);
        if (!state.aiSimActive) saveState();
        syncControls();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
      });
    });
    document.getElementById("btn-ai-sim-toggle")?.addEventListener("click", enterAISimulation);
    document.getElementById("btn-ai-sim-exit")?.addEventListener("click", exitAISimulation);
    document.getElementById("btn-strip-clock")?.addEventListener("click", openNightstandMode);
    document.getElementById("btn-strip-manage")?.addEventListener("click", openTrayDrawer);
    const clearBtn = document.getElementById("btn-strip-clear");
    if (clearBtn) {
      let armClear = false;
      clearBtn.addEventListener("click", () => {
        if (!armClear) {
          armClear = true;
          clearBtn.textContent = "한 번 더 눌러 삭제";
          setTimeout(() => {
            armClear = false;
            if (clearBtn.isConnected) clearBtn.textContent = "비우기";
          }, 3000);
          return;
        }
        state.tray = [];
        saveState();
        syncControls();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
        showToast("오늘 기록을 모두 비웠습니다.");
      });
    }
  }

  function renderDecaySVG(items, startMin, bedRem, status) {
    const hl = effectiveHL();
    const { hours: hrsToBed } = Calc.hoursToBedtime(startMin, state.bedtimeMin);
    const clear50 = Calc.actualClearTime(items, startMin, hl, Calc.CAUTION_MG);
    const targetSpan = clear50.alreadyClear ? hrsToBed + 3 : Math.max(hrsToBed + 3, clear50.hoursFromRef + 2);
    const dur = Math.max(10, Math.min(24, Math.ceil(targetSpan)));
    const series = Calc.buildDecaySeries(items, startMin, dur, hl);

    const W = 560;
    const H = 190;
    const padL = 46;
    const padR = 18;
    const padT = 24;
    const padB = 30;
    const maxMg = Math.max(100, ...series.map((p) => p.mg)) * 1.1;

    const xOf = (h) => padL + (h / dur) * (W - padL - padR);
    const yOf = (mg) => padT + (1 - Math.min(mg, maxMg) / maxMg) * (H - padT - padB);

    const pathD = series
      .map((p, i) => `${i === 0 ? "M" : "L"}${xOf(p.offsetH).toFixed(1)},${yOf(p.mg).toFixed(1)}`)
      .join(" ");
    const areaD = `${pathD} L${xOf(dur).toFixed(1)},${yOf(0).toFixed(1)} L${xOf(0).toFixed(1)},${yOf(0).toFixed(1)} Z`;

    const y25 = yOf(25);
    const y50 = yOf(50);
    const bedX = hrsToBed <= dur ? xOf(hrsToBed) : null;
    const bedY = yOf(bedRem);
    const strokeCol = status === "off" ? "#7eb8a0" : status === "dim" ? "#dfa554" : "#d4694a";

    const tickStep = dur <= 12 ? 2 : dur <= 18 ? 3 : 4;
    let xTicks = "";
    for (let h = 0; h <= dur; h += tickStep) {
      const x = xOf(h);
      const tLbl = Calc.formatTime24(startMin + h * 60);
      xTicks += `<text x="${x.toFixed(1)}" y="${H - 8}" fill="#a8a39a" font-size="11" text-anchor="middle" font-family="ui-monospace,monospace">${tLbl}</text>`;
    }

    const bedMarker =
      bedX !== null
        ? `<line x1="${bedX.toFixed(1)}" y1="${padT}" x2="${bedX.toFixed(1)}" y2="${H - padB}" stroke="#f2ede4" stroke-dasharray="3 3" stroke-width="1"/>
           <circle cx="${bedX.toFixed(1)}" cy="${bedY.toFixed(1)}" r="4.5" fill="${strokeCol}" stroke="#0b0b0c" stroke-width="2"/>
           <text x="${Math.min(W - 68, Math.max(padL + 42, bedX)).toFixed(1)}" y="${Math.max(15, bedY - 10).toFixed(1)}" fill="#f2ede4" font-size="12" font-weight="600" text-anchor="middle">취침 ${Math.round(bedRem)}mg</text>`
        : "";

    const clearX = !clear50.alreadyClear && clear50.hoursFromRef <= dur ? xOf(clear50.hoursFromRef) : null;
    const clearMarker =
      clearX !== null && (bedX === null || Math.abs(clearX - bedX) > 48)
        ? `<line x1="${clearX.toFixed(1)}" y1="${y50.toFixed(1)}" x2="${clearX.toFixed(1)}" y2="${H - padB}" stroke="#dfa554" stroke-dasharray="2 2" stroke-width="1"/>
           <circle cx="${clearX.toFixed(1)}" cy="${y50.toFixed(1)}" r="4" fill="#dfa554" stroke="#0b0b0c" stroke-width="1.8"/>
           <text x="${Math.min(W - 62, Math.max(padL + 52, clearX)).toFixed(1)}" y="${Math.max(15, y50 - 9).toFixed(1)}" fill="#dfa554" font-size="11" font-weight="600" text-anchor="middle" font-family="ui-monospace,monospace">50mg 해제 ${Calc.formatTime24(clear50.clearMin)}</text>`
        : "";

    return `<svg class="decay-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="시간별 체내 잔여 카페인 감소 곡선">
      <line x1="${padL}" y1="${y50.toFixed(1)}" x2="${W - padR}" y2="${y50.toFixed(1)}" stroke="#d4694a" stroke-dasharray="2 3" stroke-opacity="0.5"/>
      <text x="${padL - 5}" y="${(y50 + 4).toFixed(1)}" fill="#d4694a" font-size="11" text-anchor="end">50mg</text>
      <line x1="${padL}" y1="${y25.toFixed(1)}" x2="${W - padR}" y2="${y25.toFixed(1)}" stroke="#7eb8a0" stroke-dasharray="2 3" stroke-opacity="0.55"/>
      <text x="${padL - 5}" y="${(y25 + 4).toFixed(1)}" fill="#7eb8a0" font-size="11" text-anchor="end">25mg</text>
      <path d="${areaD}" fill="${strokeCol}" fill-opacity="0.1"/>
      <path d="${pathD}" fill="none" stroke="${strokeCol}" stroke-width="2" stroke-linejoin="round"/>
      ${clearMarker}
      ${bedMarker}
      ${xTicks}
    </svg>`;
  }

  function pushHistoryForDrawerIfNeeded() {
    const dOpen = !document.getElementById("drawer-backdrop")?.hidden;
    const tOpen = !document.getElementById("tray-backdrop")?.hidden;
    const nOpen = !document.getElementById("nightstand-backdrop")?.hidden;
    if (!dOpen && !tOpen && !nOpen) {
      lastFocusBeforeDrawer = document.activeElement;
      try {
        history.pushState({ lightsoutDrawer: true }, "");
        pushedDrawerHistory = true;
      } catch (_) {}
    }
  }

  function popHistoryOnDrawerClose() {
    if (pushedDrawerHistory) {
      pushedDrawerHistory = false;
      if (history.state && history.state.lightsoutDrawer) {
        try {
          history.back();
        } catch (_) {}
      }
    }
    if (lastFocusBeforeDrawer && typeof lastFocusBeforeDrawer.focus === "function") {
      try {
        lastFocusBeforeDrawer.focus();
      } catch (_) {}
      lastFocusBeforeDrawer = null;
    }
  }

  function openDrinkDrawer(drinkId, mode = null) {
    if (!state.data) return;
    const drink = state.data.drinks.find((d) => d.id === drinkId);
    if (!drink) return;
    pushHistoryForDrawerIfNeeded();

    state.selectedDrinkId = drinkId;
    state.openDrinkId = drinkId;
    if (mode) {
      state.drawerMode = mode;
    } else if (state.tray.length === 0) {
      state.drawerMode = "plus";
    }
    const useTrayOnly = state.tray.length > 0 && state.drawerMode === "tray";
    const ev = evalDrink(drink);
    renderStageAndClock();

    const shelfObj = state.data.shelves.find((s) => s.id === drink.shelf);
    const volTxt = drink.is_medicine ? (drink.volume_ml <= 1 ? "1정" : `${drink.volume_ml}mL`) : `${drink.volume_ml}mL`;
    document.getElementById("drawer-shelf").textContent = `${shelfObj ? shelfObj.label : ""} · 카페인 ${drink.caffeine_display || `${drink.caffeine_mg}mg`} (${volTxt})`;
    document.getElementById("drawer-title").textContent = drink.brand;
    document.getElementById("drawer-menu").textContent = drink.menu;

    const now = new Date();
    const hl = effectiveHL();
    const bedStr = Calc.formatTimeKo(state.bedtimeMin);
    const nowStr = Calc.formatTimeKo(state.drinkTimeMin);
    const limit = Calc.dailyLimitMg(state.profile, state.teenWeight);

    if (drink.caffeine_mg === null || drink.caffeine_mg === undefined) {
      const swaps = state.data.drinks
        .filter((d) => !d.is_medicine && d.caffeine_mg === 0)
        .sort((a, b) => b.models_count - a.models_count)
        .slice(0, 4);
      const cleanQuote = (drink.quote_text || "").replace(/\*\*/g, "").replace(/[\u{1F300}-\u{1FAFF}\u2600-\u26FF]/gu, "").trim();
      const body = document.getElementById("drawer-body");
      body.innerHTML = `
        <div class="verdict-box lamp-dim">
          <p class="verdict-main">AI는 무카페인·소화/휴식용으로 추천했지만, 실제 원재료에 카페인 원료가 들어 있습니다.</p>
          <p class="verdict-sub">공식 카페인 함량(mg)이 미공개이므로 수치를 임의로 추정해 그래프를 그리지 않습니다. 밤에 카페인을 피하려면 진짜 무카페인 허브티·곡물차를 고르세요.</p>
        </div>

        <div class="science-callout">
          <p class="science-kicker">AI 답변 vs 실제 원재료</p>
          <p class="science-main"><strong>AI 답변:</strong> ${esc(drink.ai_claim_label || "무카페인·휴식용 추천")}</p>
          <p class="science-note"><strong>실제 원재료 확인:</strong> ${esc(drink.actual_ingredient_label || drink.source_note)}</p>
        </div>

        <div class="swap-box">
          <h3>진짜 0mg · 카페인 없는 AI 추천 대안으로 바로 바꾸기</h3>
          <div class="swap-list">
            ${swaps
              .map(
                (d) => `<button type="button" class="swap-item" data-swap-id="${esc(d.id)}">
                  <div>
                    <div class="swap-name">${esc(d.brand)} · ${esc(d.menu)}</div>
                    <div style="font-size:12px;color:#a8a39a">AI ${d.models_count}/6 추천 · 천연 무카페인 0mg</div>
                  </div>
                  <span class="swap-meta">0mg · 지연 0분 →</span>
                </button>`
              )
              .join("")}
          </div>
        </div>

        <div>
          <p class="chart-title">GenRank.com AI 원문 근거 (${esc(drink.primary_question)})</p>
          <blockquote class="quote-box">“${esc(cleanQuote)}”
            <cite>— ${esc(drink.quote_model || "Gemini")} · ${esc(state.data.meta.week_start)} 주 · <a href="${esc(drink.quote_genrank_url)}" target="_blank" rel="noopener">GenRank.com 질문 원문 ↗</a></cite>
          </blockquote>
        </div>

        <p class="source-meta">
          원재료 출처: <a href="${esc(drink.source_url)}" target="_blank" rel="noopener">${esc(drink.source_label)}</a>.
          ${esc(drink.source_note)}
        </p>
      `;
      body.querySelectorAll("[data-swap-id]").forEach((btn) => {
        btn.addEventListener("click", () => openDrinkDrawer(btn.dataset.swapId, "plus"));
      });
      document.getElementById("drawer-backdrop").hidden = false;
      document.getElementById("drink-drawer")?.focus();
      return;
    }

    const activeItems = useTrayOnly
      ? state.tray.slice()
      : state.tray.concat([{ mg: drink.caffeine_mg, timeMin: state.drinkTimeMin }]);
    const startAxis = Calc.latestIntakeAxis(activeItems, state.drinkTimeMin);
    const exactActiveRem = Calc.totalRemainingAtBedtime(activeItems, state.bedtimeMin, hl, now);
    const activeRem = Math.round(exactActiveRem * 10) / 10;
    const todayTotal = useTrayOnly
      ? state.tray.reduce((a, b) => a + b.mg, 0)
      : state.tray.reduce((a, b) => a + b.mg, 0) + drink.caffeine_mg;
    const overLimit = todayTotal > limit;
    const activeStatus = overLimit ? "on" : Calc.lampStatus(exactActiveRem);
    const pctLimit = Math.round((todayTotal / limit) * 100);

    const cutoffPhrase = ev.cutoff.impossible
      ? "이미 기록한 잔만으로 25mg 표시선을 넘었습니다."
      : ev.cutoff.alwaysSafe
      ? "언제든 25mg 아래입니다."
      : ev.cutoff.daysBefore >= 1
      ? `${bedStr} 취침 기준 25mg 마감은 ${ev.cutoff.daysBefore === 1 ? "전날" : `${ev.cutoff.daysBefore}일 전`} ${Calc.formatTimeKoWas(ev.cutoff.cutoffMin)}.`
      : `${bedStr} 취침 기준 25mg 마감은 ${Calc.formatTimeKoWas(ev.cutoff.cutoffMin)}.`;

    let verdictMain = "";
    let verdictSub = "";
    if (overLimit) {
      verdictMain = `식약처 1일 최대섭취권고량(${limit}mg)을 넘습니다 (누적 ${todayTotal}mg · ${pctLimit}%).`;
      verdictSub = `${bedStr} 취침 시 추정 잔량은 약 ${Math.round(activeRem)}mg입니다. ${cutoffPhrase}`;
    } else if (useTrayOnly) {
      verdictMain =
        activeStatus === "off"
          ? `기록한 ${state.tray.length}건 기준, ${bedStr}에 불을 끌 수 있습니다 (잔량 약 ${Math.round(activeRem)}mg).`
          : `기록한 ${state.tray.length}건 기준, ${bedStr}에도 약 ${Math.round(activeRem)}mg (${Calc.familiarEquivalent(activeRem)})이 남습니다.`;
      verdictSub = `현재 누적 ${todayTotal}mg / 식약처 기준 ${limit}mg (${pctLimit}%). 한 건 더 얹을 경우를 보려면 아래 탭을 전환하세요.`;
    } else if (ev.pastBedtime && drink.caffeine_mg > 0) {
      verdictMain = `이미 설정한 취침 시각(${bedStr})이 지났습니다. 지금 섭취하면 ${Math.round(activeRem)}mg이 그대로 남습니다.`;
      verdictSub = `누적 ${todayTotal}mg / 식약처 기준 ${limit}mg (${pctLimit}%).`;
    } else if (activeStatus === "off") {
      verdictMain = `${nowStr}에 섭취해도 ${bedStr}에 불을 끌 수 있습니다 (잔량 약 ${Math.round(activeRem)}mg).`;
      verdictSub = `소등 표시선(25mg) 아래입니다. 누적 ${todayTotal}mg / 식약처 기준 ${limit}mg (${pctLimit}%).`;
    } else if (activeStatus === "dim") {
      verdictMain = `${bedStr}에도 약 ${Math.round(activeRem)}mg (${Calc.familiarEquivalent(activeRem)})이 남습니다.`;
      verdictSub = `카페인에 예민하면 뒤척일 수 있습니다. ${cutoffPhrase}`;
    } else {
      verdictMain = `${bedStr}에도 약 ${Math.round(activeRem)}mg (${Calc.familiarEquivalent(activeRem)})이 남습니다.`;
      verdictSub = `${cutoffPhrase} 누적 ${todayTotal}mg / 기준 ${limit}mg (${pctLimit}%).`;
    }

    const clear50 = Calc.actualClearTime(activeItems, startAxis, hl, Calc.CAUTION_MG);
    const clear25 = Calc.actualClearTime(activeItems, startAxis, hl, Calc.SAFE_MG);

    const modeToggleHtml =
      state.tray.length > 0
        ? `<div class="drawer-mode-bar" role="group" aria-label="계산 기준 선택">
            <button type="button" class="seg-btn ${useTrayOnly ? "is-active" : ""}" data-drawer-mode="tray">오늘 마신 기록 기준 (${state.tray.length}건 · ${state.tray.reduce((a, b) => a + b.mg, 0)}mg)</button>
            <button type="button" class="seg-btn ${!useTrayOnly ? "is-active" : ""}" data-drawer-mode="plus">여기에 1건 더할 경우 (+${drink.caffeine_mg}mg)</button>
          </div>`
        : "";

    const medNoticeHtml = drink.is_medicine
      ? `<div class="science-callout">
          <p class="science-kicker">의약품 복약 안내</p>
          <p class="science-main">${esc(drink.medicine_note || "식약처 허가 카페인 함량 참고용입니다.")}</p>
        </div>`
      : "";

    const alreadyDrankHtml =
      activeStatus !== "off"
        ? `<div class="science-callout">
            <p class="science-kicker">이미 마셨다면 · 카페인 감소 예상 시각</p>
            <p class="science-main">체내 카페인이 50mg 아래로 내려가는 시각은 <strong>${clear50.alreadyClear ? "이미 50mg 미만" : `${clear50.dayPrefix}${Calc.formatTime24(clear50.clearMin)}`}</strong>, 25mg 아래는 <strong>${clear25.alreadyClear ? "이미 25mg 미만" : `${clear25.dayPrefix}${Calc.formatTime24(clear25.clearMin)}`}</strong>입니다.</p>
            <p class="science-note">실제 잠드는 시각이 아니라 체내 잔량 기준 예상 시각입니다. 이미 흡수된 카페인을 빠르게 없애는 음식·음료는 없으므로, 밤에 숨은 카페인을 더 얹지 않는 것이 유일한 방법입니다.</p>
          </div>`
        : "";

    // Only show beverage swaps for beverages (never auto-swap OTC medicines!)
    let swapHtml = "";
    if (!drink.is_medicine) {
      const safePool = state.data.drinks
        .filter((d) => !d.is_medicine && d.id !== drink.id && d.caffeine_mg !== null)
        .map((d) => ({ d, ev: evalDrink(d) }))
        .filter((x) => x.ev.exactOnlyRem < Calc.SAFE_MG && (x.d.caffeine_mg === 0 || !x.ev.overLimit));
      const decafSwaps = safePool
        .filter((x) => x.d.caffeine_mg > 0 && x.d.caffeine_mg <= 15)
        .sort((a, b) => b.d.models_count - a.d.models_count)
        .slice(0, 2);
      const zeroSwaps = safePool
        .filter((x) => x.d.caffeine_mg === 0)
        .sort((a, b) => b.d.models_count - a.d.models_count)
        .slice(0, 4 - decafSwaps.length);
      const swaps = decafSwaps.concat(zeroSwaps).slice(0, 4);

      if ((ev.status !== "off" || overLimit) && swaps.length > 0) {
        swapHtml = `<div class="swap-box">
            <h3>${state.tray.length > 0 ? "카페인 추가 지연이 적은 AI 추천 0mg·디카페인 대안" : `지금(${Calc.formatTime24(state.drinkTimeMin)}) 마셔도 부담 적은 AI 추천 대안`}</h3>
            <div class="swap-list">
              ${swaps
                .map(
                  ({ d, ev: sev }) => `<button type="button" class="swap-item" data-swap-id="${esc(d.id)}">
                    <div>
                      <div class="swap-name">${esc(d.brand)} · ${esc(d.menu)}</div>
                      <div style="font-size:12px;color:#a8a39a">AI ${d.models_count}/6 추천 · 원래 ${d.caffeine_mg}mg</div>
                    </div>
                    <span class="swap-meta">${d.caffeine_mg === 0 ? "0mg · 지연 0분 →" : `+${Math.round(sev.onlyRem)}mg →`}</span>
                  </button>`
                )
                .join("")}
            </div>
          </div>`;
      }
    }

    const ratioHtml =
      drink.caffeine_mg >= 60
        ? `<div class="chart-card">
            <p class="chart-title">레드불(62.5mg) 캔 수로 본 실제 카페인 크기</p>
            ${Vessels.ratioComparisonSVG(drink, ev.status)}
          </div>`
        : "";

    const cleanQuote = (drink.quote_text || "").replace(/\*\*/g, "").replace(/[\u{1F300}-\u{1FAFF}\u2600-\u26FF]/gu, "").trim();
    const aiMismatchHtml =
      drink.ai_claim_label
        ? `<div class="science-callout">
            <p class="science-kicker">AI 답변 vs 실제 확인</p>
            <p class="science-main"><strong>AI 답변:</strong> ${esc(drink.ai_claim_label)}</p>
            <p class="science-note"><strong>실제 확인:</strong> ${esc(drink.actual_ingredient_label || drink.source_note)}</p>
          </div>`
        : "";
    const quoteHtml = cleanQuote
      ? `<blockquote class="quote-box">“${esc(cleanQuote)}”
          <cite>— ${esc(drink.quote_model || "AI")} · ${esc(state.data.meta.week_start)} 주 · <a href="${esc(drink.quote_genrank_url)}" target="_blank" rel="noopener">GenRank.com 질문 원문 ↗</a></cite>
        </blockquote>`
      : "";

    const body = document.getElementById("drawer-body");
    body.innerHTML = `
      ${modeToggleHtml}

      <div class="verdict-box lamp-${activeStatus}">
        <p class="verdict-main">${esc(verdictMain)}</p>
        <p class="verdict-sub">${esc(verdictSub)}</p>
      </div>

      ${medNoticeHtml}
      ${aiMismatchHtml}
      ${alreadyDrankHtml}

      <div class="chart-card">
        <p class="chart-title">체내 잔여 카페인 곡선 (반감기 ${hl}시간 · ${useTrayOnly ? `기록한 ${state.tray.length}건 기준` : "섭취할 경우 기준"})</p>
        ${renderDecaySVG(activeItems, startAxis, activeRem, activeStatus)}
      </div>

      ${ratioHtml}

      <div class="action-row">
        <button type="button" class="primary-btn" id="btn-add-tray">오늘 기록에 추가</button>
        <button type="button" class="secondary-btn" id="btn-ics">마감 알람 (.ics)</button>
        <button type="button" class="secondary-btn" id="btn-share">공유하기</button>
      </div>

      ${swapHtml}

      <div>
        <p class="chart-title">GenRank.com AI 추천 근거 (질문: ${esc(drink.primary_question)})</p>
        <p style="margin:0 0 8px;font-size:13px;color:#9ca6ba">
          AI ${drink.models_count}/6 추천 (${esc(drink.models_list.join(", ") || "관련 질문 참조")}) ·
          <a href="${esc(drink.genrank_url)}" target="_blank" rel="noopener">GenRank.com 원문 ↗</a> ·
          <a href="./drink/${esc(drink.id)}/">이 품목 상세 페이지</a>
        </p>
        ${quoteHtml}
      </div>

      <p class="source-meta">
        출처: <a href="${esc(drink.source_url)}" target="_blank" rel="noopener">${esc(drink.source_label)}</a>.
        ${esc(drink.source_note)}
      </p>
    `;

    body.querySelectorAll("[data-drawer-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openDrinkDrawer(drink.id, btn.dataset.drawerMode);
      });
    });

    document.getElementById("btn-add-tray").addEventListener("click", () => {
      addDrinkToTray(drink);
      syncControls();
      renderStageAndClock();
      renderAISwitchboard();
      renderMyStatusStrip();
      renderShelf();
      openDrinkDrawer(drink.id, "tray");
      showToast(`${drink.brand} (${drink.caffeine_mg}mg)를 오늘 기록에 추가했습니다.`);
    });

    document.getElementById("btn-ics").addEventListener("click", () => {
      const ics = Calc.buildCutoffICS(
        `${drink.brand} ${drink.menu}`,
        ev.cutoff,
        state.bedtimeMin,
        new Date()
      );
      const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `cutoff-${drink.id}.ics`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`${ev.cutoff.label} 마감 알람(.ics)을 저장했습니다.`);
    });

    document.getElementById("btn-share").addEventListener("click", async () => {
      const u = new URL(window.location.href);
      u.searchParams.set("drink", drink.id);
      u.searchParams.set("bed", String(state.bedtimeMin));
      u.searchParams.set("at", String(state.drinkTimeMin));
      if (state.tray.length > 0) {
        u.searchParams.set("t", state.tray.map((t) => `${t.timeMin}:${t.mg}`).join(","));
      } else {
        u.searchParams.delete("t");
      }
      if (state.halfLife !== 5) u.searchParams.set("hl", String(state.halfLife));
      else u.searchParams.delete("hl");
      if (state.profile !== "adult") u.searchParams.set("prof", state.profile);
      else u.searchParams.delete("prof");

      const text = `[불 꺼질 시간] ${Calc.formatTime24(state.drinkTimeMin)} ${drink.brand} 섭취 시 ${Calc.formatTime24(state.bedtimeMin)}에도 카페인 ${Math.round(ev.totalRem)}mg(${Calc.familiarEquivalent(ev.totalRem)})이 남아요.\n${u.toString()}`;
      try {
        if (navigator.share) {
          await navigator.share({ title: "불 꺼질 시간", text, url: u.toString() });
        } else if (navigator.clipboard) {
          await navigator.clipboard.writeText(text);
          showToast("공유 문구와 링크를 복사했습니다.");
        } else {
          showToast("링크를 주소창에서 복사해 주세요.");
        }
      } catch (err) {
        if (err && err.name === "AbortError") return;
        if (navigator.clipboard) {
          try {
            await navigator.clipboard.writeText(text);
            showToast("공유 문구와 링크를 복사했습니다.");
          } catch (__) {}
        }
      }
    });

    body.querySelectorAll("[data-swap-id]").forEach((btn) => {
      btn.addEventListener("click", () => openDrinkDrawer(btn.dataset.swapId, "plus"));
    });

    document.getElementById("drawer-backdrop").hidden = false;
    document.getElementById("drink-drawer")?.focus();
  }

  function closeDrinkDrawer(fromPopstate = false) {
    const bd = document.getElementById("drawer-backdrop");
    if (!bd || bd.hidden) return;
    bd.hidden = true;
    state.openDrinkId = null;
    if (!fromPopstate) popHistoryOnDrawerClose();
  }

  function openTrayDrawer() {
    pushHistoryForDrawerIfNeeded();
    const st = getTrayStats();
    const pctBar = Math.min(100, st.pct);
    const fillCls = st.totalMg > st.limit ? "over" : st.totalMg >= st.limit * 0.75 ? "warn" : "";
    const clear50Txt =
      state.tray.length === 0
        ? "-"
        : st.clear50.alreadyClear
        ? "이미 50mg 미만"
        : `${st.clear50.dayPrefix}${Calc.formatTime24(st.clear50.clearMin)}`;
    const clear25Txt =
      state.tray.length === 0
        ? "-"
        : st.clear25.alreadyClear
        ? "이미 25mg 미만"
        : `${st.clear25.dayPrefix}${Calc.formatTime24(st.clear25.clearMin)}`;

    const listHtml =
      state.tray.length === 0
        ? `<p style="margin:0;color:#a8a39a;font-size:14px">아직 기록이 없습니다. 아래 진열대에서 오늘 마신 음료나 복용한 상비약을 눌러 추가해 보세요.</p>`
        : `<div class="tray-list">
            ${state.tray
              .map(
                (t, idx) => `<div class="tray-row">
                  <div class="tray-row-info">
                    <strong>${esc(t.brand)} · ${esc(t.menu)}</strong>
                    <span>${esc(Calc.formatLoggedTime(t, st.now))} 섭취 · ${t.mg}mg</span>
                  </div>
                  <div class="tray-row-btns">
                    <button type="button" class="del-btn" data-shift-idx="${idx}" data-shift-delta="-30" aria-label="30분 앞당기기">−30분</button>
                    <button type="button" class="del-btn" data-shift-idx="${idx}" data-shift-delta="30" aria-label="30분 미루기">+30분</button>
                    <button type="button" class="del-btn" data-del-idx="${idx}">빼기</button>
                  </div>
                </div>`
              )
              .join("")}
          </div>
          <button type="button" class="secondary-btn" id="btn-clear-tray">기록 모두 비우기</button>`;

    const body = document.getElementById("tray-body");
    body.innerHTML = `
      <div class="limit-meter">
        <div class="rem-line">
          <strong style="font-size:15px">누적 ${st.totalMg}mg / 기준 ${st.limit}mg (${st.pct}%)</strong>
          <span style="font-size:13px;color:#a8a39a">${Calc.formatTime24(state.bedtimeMin)} 잔량 ${st.bedRem}mg</span>
        </div>
        <div class="meter-bar"><div class="meter-fill ${fillCls}" style="width:${pctBar}%"></div></div>
        <div class="tray-stat-row">
          <div><span class="sim-k">${esc(st.refLabel)} 체내 잔량</span><strong>${st.nowRem}mg</strong></div>
          <div><span class="sim-k">50mg 아래</span><strong>${clear50Txt}</strong></div>
          <div><span class="sim-k">25mg 표시선 아래</span><strong>${clear25Txt}</strong></div>
        </div>
      </div>
      ${listHtml}
    `;

    body.querySelectorAll("[data-shift-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.shiftIdx);
        const delta = Number(btn.dataset.shiftDelta);
        const item = state.tray[idx];
        if (!item) return;
        item.timeMin = (((item.timeMin + delta) % 1440) + 1440) % 1440;
        if (typeof item.loggedAtMs === "number" && Number.isFinite(item.loggedAtMs)) {
          item.loggedAtMs += delta * 60000;
        }
        saveState();
        syncControls();
        renderStageAndClock();
        renderAISwitchboard();
        renderMyStatusStrip();
        renderShelf();
        openTrayDrawer();
      });
    });

    body.querySelectorAll("[data-del-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tray.splice(Number(btn.dataset.delIdx), 1);
        saveState();
        syncControls();
        renderStageAndClock();
        renderAISwitchboard();
        renderMyStatusStrip();
        renderShelf();
        openTrayDrawer();
      });
    });

    const clearAllBtn = document.getElementById("btn-clear-tray");
    if (clearAllBtn) {
      let armed = false;
      clearAllBtn.addEventListener("click", () => {
        if (!armed) {
          armed = true;
          clearAllBtn.textContent = "한 번 더 누르면 전체 삭제";
          setTimeout(() => {
            armed = false;
            if (clearAllBtn.isConnected) clearAllBtn.textContent = "기록 모두 비우기";
          }, 3000);
          return;
        }
        state.tray = [];
        saveState();
        syncControls();
        renderStageAndClock();
        renderAISwitchboard();
        renderMyStatusStrip();
        renderShelf();
        openTrayDrawer();
        showToast("기록을 모두 비웠습니다.");
      });
    }

    document.getElementById("tray-backdrop").hidden = false;
    document.getElementById("tray-drawer")?.focus();
  }

  function closeTrayDrawer(fromPopstate = false) {
    const bd = document.getElementById("tray-backdrop");
    if (!bd || bd.hidden) return;
    bd.hidden = true;
    if (!fromPopstate) popHistoryOnDrawerClose();
  }

  /* ===== Real Nightstand Bedside Lamp Clock Mode (Screen Wake Lock API) ===== */
  async function requestWakeLock() {
    const statusEl = document.getElementById("ns-wakelock-status");
    try {
      if ("wakeLock" in navigator && navigator.wakeLock) {
        wakeLockSentinel = await navigator.wakeLock.request("screen");
        if (statusEl) statusEl.textContent = "침실 소등 시계 · 화면 꺼짐 방지 켜짐";
        wakeLockSentinel.addEventListener("release", () => {
          if (statusEl && !document.getElementById("nightstand-backdrop")?.hidden) {
            statusEl.textContent = "침실 소등 시계 · 실시간 카운트다운";
          }
        });
      } else if (statusEl) {
        statusEl.textContent = "침실 소등 시계 · 실시간 카운트다운";
      }
    } catch (_) {
      if (statusEl) statusEl.textContent = "침실 소등 시계 · 실시간 카운트다운";
    }
  }

  function releaseWakeLock() {
    if (wakeLockSentinel) {
      try {
        wakeLockSentinel.release();
      } catch (_) {}
      wakeLockSentinel = null;
    }
  }

  function getNightstandBaseline() {
    const now = new Date();
    const hl = effectiveHL();
    if (state.tray.length > 0) {
      const items = state.tray.slice();
      return { items, label: `오늘 기록 ${items.length}건 · 실시간으로 줄어드는 중 (반감기 ${hl}h)` };
    }
    const cur = getSelectedDrink();
    if (cur && cur.caffeine_mg !== null && cur.caffeine_mg > 0) {
      const item = { mg: cur.caffeine_mg, timeMin: state.drinkTimeMin };
      item.loggedAtMs = Calc.itemEpochMs(item, now);
      return { items: [item], label: `선택 기준: ${Calc.formatTime24(state.drinkTimeMin)} ${cur.brand} (${cur.caffeine_mg}mg)` };
    }
    const fallback = { mg: 236, timeMin: 15 * 60 };
    fallback.loggedAtMs = Calc.itemEpochMs(fallback, now);
    return { items: [fallback], label: `예시 기준: 15:00 메가MGC커피 (236mg · 반감기 ${hl}h)` };
  }

  function paintNightstandFrame(remMg, clockStr, statusLine, subLine, isOff) {
    const modal = document.getElementById("nightstand-clock");
    const timeEl = document.getElementById("ns-time-now");
    const mgEl = document.getElementById("ns-title");
    const stEl = document.getElementById("ns-status-line");
    const subEl = document.getElementById("ns-sub-line");
    const halo = document.getElementById("ns-lamp-halo");

    if (timeEl) timeEl.textContent = clockStr;
    if (mgEl) mgEl.innerHTML = `${Math.max(0, remMg).toFixed(2)}<span class="ns-mg-unit">mg</span>`;
    if (stEl) stEl.textContent = statusLine;
    if (subEl) subEl.textContent = subLine;
    if (modal) modal.classList.toggle("is-lights-out", isOff);
    if (halo) {
      const intensity = isOff ? 0 : Math.min(1, Math.max(0.22, remMg / 110));
      halo.style.opacity = intensity.toFixed(3);
      halo.style.transform = `scale(${(0.75 + intensity * 0.35).toFixed(3)})`;
    }
  }

  function updateNightstandRealtime() {
    if (nsPreviewActive) return;
    const now = new Date();
    const hl = effectiveHL();
    const { items, label } = getNightstandBaseline();
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const ss = String(now.getSeconds()).padStart(2, "0");

    // Compute exact floating-point remaining mg at this exact second
    const nowMs = now.getTime();
    let rem = 0;
    for (const it of items) {
      const ep = Calc.itemEpochMs(it, now);
      const elapsedH = (nowMs - ep) / 3600000;
      if (elapsedH >= 0) rem += Calc.remainingMg(it.mg, elapsedH, hl);
      else rem += it.mg; // future planned drink preview
    }
    const isOff = rem < Calc.SAFE_MG;
    let stLine = "";
    if (isOff) {
      stLine = "소등 완료 · 25mg 표시선 아래 도달";
    } else {
      const hrsLeft = hl * Math.log2(rem / Calc.SAFE_MG);
      const minsLeft = Math.ceil(hrsLeft * 60);
      const hL = Math.floor(minsLeft / 60);
      const mL = minsLeft % 60;
      const clearDate = new Date(nowMs + minsLeft * 60000);
      const cH = String(clearDate.getHours()).padStart(2, "0");
      const cM = String(clearDate.getMinutes()).padStart(2, "0");
      stLine = `25mg 소등까지 ${hL}시간 ${mL}분 남음 (예상 ${cH}:${cM} 자동 소등)`;
    }
    paintNightstandFrame(rem, `${hh}:${mm}:${ss}`, stLine, label, isOff);
  }

  function startNightstandPreview() {
    cancelAnimationFrame(nsPreviewRaf);
    nsPreviewActive = true;
    const prevBtn = document.getElementById("btn-ns-preview");
    const resetBtn = document.getElementById("btn-ns-reset");
    if (prevBtn) prevBtn.hidden = true;
    if (resetBtn) resetBtn.hidden = false;

    const hl = effectiveHL();
    const { items } = getNightstandBaseline();
    const now = new Date();
    const nowMs = now.getTime();
    let startMg = 0;
    for (const it of items) {
      const ep = Calc.itemEpochMs(it, now);
      const elapsedH = Math.max(0, (nowMs - ep) / 3600000);
      startMg += Calc.remainingMg(it.mg, elapsedH, hl);
    }
    if (startMg < 35) startMg = 72.6;
    const totalHoursTo22 = hl * Math.log2(startMg / 21.5);
    const t0 = performance.now();
    const durMs = 3000;
    let clickedOff = false;

    function step(nowPerf) {
      if (!nsPreviewActive) return;
      const prog = Math.min(1, (nowPerf - t0) / durMs);
      const simHours = prog * totalHoursTo22;
      const curMg = startMg * Math.pow(0.5, simHours / hl);
      const simDate = new Date(nowMs + simHours * 3600000);
      const clockStr = `${String(simDate.getHours()).padStart(2, "0")}:${String(simDate.getMinutes()).padStart(2, "0")}:00`;
      const isOff = curMg < Calc.SAFE_MG;
      if (isOff && !clickedOff) {
        clickedOff = true;
        playSwitchClick(true);
      }
      const stLine = isOff
        ? "소등 완료 · 25mg 아래가 되면 화면 불빛이 꺼집니다"
        : `빠르게 미리보는 중 · 25mg 아래로 줄어드는 중`;
      paintNightstandFrame(curMg, clockStr, stLine, "3초 미리보기 (실제 밤에는 시간에 맞춰 천천히 꺼집니다)", isOff);
      if (prog < 1) {
        nsPreviewRaf = requestAnimationFrame(step);
      }
    }
    nsPreviewRaf = requestAnimationFrame(step);
  }

  function stopNightstandPreview() {
    nsPreviewActive = false;
    cancelAnimationFrame(nsPreviewRaf);
    const prevBtn = document.getElementById("btn-ns-preview");
    const resetBtn = document.getElementById("btn-ns-reset");
    if (prevBtn) prevBtn.hidden = false;
    if (resetBtn) resetBtn.hidden = true;
    updateNightstandRealtime();
  }

  function openNightstandMode() {
    pushHistoryForDrawerIfNeeded();
    nsPreviewActive = false;
    const prevBtn = document.getElementById("btn-ns-preview");
    const resetBtn = document.getElementById("btn-ns-reset");
    if (prevBtn) prevBtn.hidden = false;
    if (resetBtn) resetBtn.hidden = true;
    document.getElementById("nightstand-backdrop").hidden = false;
    document.getElementById("nightstand-clock")?.focus();
    updateNightstandRealtime();
    clearInterval(nsInterval);
    nsInterval = setInterval(updateNightstandRealtime, 500);
    requestWakeLock();
  }

  function closeNightstandMode(fromPopstate = false) {
    const bd = document.getElementById("nightstand-backdrop");
    if (!bd || bd.hidden) return;
    bd.hidden = true;
    nsPreviewActive = false;
    cancelAnimationFrame(nsPreviewRaf);
    clearInterval(nsInterval);
    releaseWakeLock();
    if (!fromPopstate) popHistoryOnDrawerClose();
  }

  function attachScrollSafeRange(inputEl, onCommit) {
    if (!inputEl) return;
    let startX = 0;
    let startY = 0;
    let prevVal = inputEl.value;
    let lockedScroll = false;
    let lockedDrag = false;
    let touchActive = false;

    inputEl.addEventListener(
      "touchstart",
      (e) => {
        const t = e.touches && e.touches[0];
        if (!t) return;
        touchActive = true;
        startX = t.clientX;
        startY = t.clientY;
        prevVal = inputEl.value;
        lockedScroll = false;
        lockedDrag = false;
      },
      { passive: true }
    );

    inputEl.addEventListener(
      "touchmove",
      (e) => {
        if (!touchActive) return;
        const t = e.touches && e.touches[0];
        if (!t) return;
        const dx = Math.abs(t.clientX - startX);
        const dy = Math.abs(t.clientY - startY);
        if (!lockedDrag && dy > 6 && dy > dx) {
          lockedScroll = true;
          if (inputEl.value !== prevVal) {
            inputEl.value = prevVal;
            onCommit(Number(prevVal));
          }
        } else if (!lockedScroll && dx > 10 && dx > dy * 1.25) {
          lockedDrag = true;
        }
      },
      { passive: true }
    );

    inputEl.addEventListener("input", () => {
      if (lockedScroll) {
        inputEl.value = prevVal;
        return;
      }
      onCommit(Number(inputEl.value));
    });

    const endTouch = () => {
      if (lockedScroll && inputEl.value !== prevVal) {
        inputEl.value = prevVal;
        onCommit(Number(prevVal));
      }
      touchActive = false;
      lockedScroll = false;
      lockedDrag = false;
    };
    inputEl.addEventListener("touchend", endTouch, { passive: true });
    inputEl.addEventListener("touchcancel", endTouch, { passive: true });
  }

  function bindEvents() {
    attachScrollSafeRange(document.getElementById("bed-range"), (val) => {
      resetInspectTime();
      state.bedtimeMin = val;
      saveState();
      syncControls();
      renderFadingPaper();
      renderStageAndClock();
      renderMyStatusStrip();
      renderShelf();
    });

    attachScrollSafeRange(document.getElementById("drink-range"), (val) => {
      resetInspectTime();
      state.drinkTimeMin = val;
      state.sipPct = 100;
      syncControls();
      renderFadingPaper();
      renderStageAndClock();
      renderMyStatusStrip();
      renderShelf();
    });

    attachScrollSafeRange(document.getElementById("sip-range"), (val) => {
      resetInspectTime();
      const prevStatus = getStageSnapshot()?.inspectStatus;
      state.sipPct = Math.max(10, Math.min(100, val));
      renderFadingPaper();
      renderStageAndClock();
      const nextStatus = getStageSnapshot()?.inspectStatus;
      if (prevStatus && nextStatus && prevStatus !== "off" && nextStatus === "off") {
        playSwitchClick(true);
      }
    });

    document.getElementById("btn-log-sip")?.addEventListener("click", () => {
      const s = getStageSnapshot();
      if (!s || !s.drink || s.drink.caffeine_mg === null) return;
      const vol = s.drink.volume_ml || 250;
      const curMl = Math.round((vol * state.sipPct) / 100);
      const curMg = Math.round(s.drink.caffeine_mg * (state.sipPct / 100));
      addDrinkToTray({
        id: s.drink.id,
        brand: s.drink.brand,
        menu: state.sipPct < 100 ? `${curMl}mL만 마심 (${state.sipPct}%)` : s.drink.menu,
        caffeine_mg: curMg,
        container: s.drink.container,
        is_medicine: !!s.drink.is_medicine,
      });
      state.sipPct = 100;
      syncControls();
      renderFadingPaper();
      renderStageAndClock();
      renderMyStatusStrip();
      renderShelf();
      showToast(`${s.drink.brand} ${curMl}mL (${curMg}mg)를 오늘 기록에 담았습니다.`);
    });

    document.getElementById("btn-next-paper")?.addEventListener("click", () => {
      const papers = (state.data && state.data.fading_papers) || [];
      if (papers.length <= 1) return;
      resetInspectTime();
      state.paperIdx = (state.paperIdx + 1) % papers.length;
      state.activePaperItemIdx = 0;
      state.sipPct = 100;
      const p = getActivePaper();
      if (p && p.items[0] && p.items[0].drink_id) {
        state.selectedDrinkId = p.items[0].drink_id;
      }
      renderFadingPaper();
      renderStageAndClock();
      renderShelf();
    });

    document.querySelectorAll("[data-bed]").forEach((btn) => {
      btn.addEventListener("click", () => {
        resetInspectTime();
        state.bedtimeMin = Number(btn.dataset.bed);
        playSwitchClick(true);
        saveState();
        syncControls();
        renderFadingPaper();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
      });
    });

    document.querySelectorAll("[data-now]").forEach((btn) => {
      btn.addEventListener("click", () => {
        resetInspectTime();
        state.drinkTimeMin = btn.dataset.now === "now" ? getDefaultDrinkMin() : Number(btn.dataset.now);
        state.sipPct = 100;
        playSwitchClick(false);
        syncControls();
        renderFadingPaper();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
      });
    });

    document.querySelectorAll("[data-bed-step]").forEach((btn) => {
      btn.addEventListener("click", () => {
        resetInspectTime();
        const delta = Number(btn.dataset.bedStep);
        state.bedtimeMin = Math.max(1260, Math.min(1620, state.bedtimeMin + delta));
        playSwitchClick(true);
        saveState();
        syncControls();
        renderFadingPaper();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
      });
    });

    document.querySelectorAll("[data-drink-step]").forEach((btn) => {
      btn.addEventListener("click", () => {
        resetInspectTime();
        const delta = Number(btn.dataset.drinkStep);
        const cur = Calc.toNightAxis(state.drinkTimeMin);
        state.drinkTimeMin = Math.max(360, Math.min(1560, cur + delta));
        state.sipPct = 100;
        playSwitchClick(false);
        syncControls();
        renderFadingPaper();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
      });
    });

    document.querySelectorAll("[data-hl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        resetInspectTime();
        state.halfLife = Number(btn.dataset.hl);
        saveState();
        syncControls();
        renderFadingPaper();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
      });
    });

    document.querySelectorAll("[data-prof]").forEach((btn) => {
      btn.addEventListener("click", () => {
        resetInspectTime();
        state.profile = btn.dataset.prof;
        saveState();
        syncControls();
        renderFadingPaper();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
      });
    });

    const tw = document.getElementById("teen-weight");
    if (tw) {
      tw.addEventListener("input", () => {
        const v = Number(tw.value);
        if (v >= 25 && v <= 120) {
          resetInspectTime();
          state.teenWeight = v;
          saveState();
          syncControls();
          renderFadingPaper();
          renderStageAndClock();
          renderMyStatusStrip();
          renderShelf();
        }
      });
    }

    document.querySelectorAll("[data-shelf]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.shelf = btn.dataset.shelf;
        syncControls();
        renderShelf();
      });
    });

    const si = document.getElementById("search-input");
    if (si) {
      si.addEventListener("input", () => {
        state.query = si.value;
        renderShelf();
      });
    }

    const os = document.getElementById("only-safe");
    if (os) {
      os.addEventListener("change", () => {
        state.onlySafe = os.checked;
        renderShelf();
      });
    }

    const soundBtn = document.getElementById("btn-sound");
    if (soundBtn) {
      soundBtn.addEventListener("click", () => {
        state.soundOn = !state.soundOn;
        soundBtn.setAttribute("aria-pressed", state.soundOn ? "true" : "false");
        const lbl = soundBtn.querySelector(".btn-label");
        if (lbl) lbl.textContent = state.soundOn ? "소리 켜짐" : "소리 꺼짐";
        if (state.soundOn) playSwitchClick(true);
      });
    }

    document.getElementById("btn-time-play")?.addEventListener("click", toggleTimePlayback);
    document.getElementById("btn-nightstand-mode")?.addEventListener("click", () => {
      stopTimePlayback();
      openNightstandMode();
    });
    document.getElementById("btn-stage-detail")?.addEventListener("click", () => {
      stopTimePlayback();
      const s = getStageSnapshot();
      const target = s && s.drink && s.drink.linkedDrink ? s.drink.linkedDrink : getSelectedDrink();
      if (target) openDrinkDrawer(target.id);
    });

    document.getElementById("ns-close")?.addEventListener("click", () => closeNightstandMode(false));
    document.getElementById("nightstand-backdrop")?.addEventListener("click", (e) => {
      if (e.target.id === "nightstand-backdrop") closeNightstandMode(false);
    });
    document.getElementById("btn-ns-preview")?.addEventListener("click", startNightstandPreview);
    document.getElementById("btn-ns-reset")?.addEventListener("click", stopNightstandPreview);

    document.querySelectorAll("[data-scene-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.sceneId;
        resetInspectTime();
        state.selectedDrinkId = id;
        playSwitchClick(false);
        saveState();
        renderStageAndClock();
        renderAISwitchboard();
        renderMyStatusStrip();
        renderShelf();
        showToast("선택한 AI 실측 사례를 적용했습니다.");
      });
    });

    const tickerToggle = document.getElementById("btn-ticker-toggle");
    const tickerBar = document.getElementById("ai-ticker-bar");
    if (tickerToggle && tickerBar) {
      tickerToggle.addEventListener("click", () => {
        const paused = tickerBar.classList.toggle("is-paused");
        tickerToggle.setAttribute("aria-pressed", paused ? "true" : "false");
        tickerToggle.textContent = paused ? "재생" : "멈춤";
      });
    }

    document.getElementById("drawer-close")?.addEventListener("click", () => closeDrinkDrawer(false));
    document.getElementById("drawer-backdrop")?.addEventListener("click", (e) => {
      if (e.target.id === "drawer-backdrop") closeDrinkDrawer(false);
    });
    document.getElementById("btn-tray-open")?.addEventListener("click", openTrayDrawer);
    document.getElementById("tray-close")?.addEventListener("click", () => closeTrayDrawer(false));
    document.getElementById("tray-backdrop")?.addEventListener("click", (e) => {
      if (e.target.id === "tray-backdrop") closeTrayDrawer(false);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeDrinkDrawer(false);
        closeTrayDrawer(false);
        closeNightstandMode(false);
      }
    });

    window.addEventListener("popstate", () => {
      const dOpen = !document.getElementById("drawer-backdrop")?.hidden;
      const tOpen = !document.getElementById("tray-backdrop")?.hidden;
      const nOpen = !document.getElementById("nightstand-backdrop")?.hidden;
      if (dOpen || tOpen || nOpen) {
        pushedDrawerHistory = false;
        closeDrinkDrawer(true);
        closeTrayDrawer(true);
        closeNightstandMode(true);
        if (lastFocusBeforeDrawer && typeof lastFocusBeforeDrawer.focus === "function") {
          try {
            lastFocusBeforeDrawer.focus();
          } catch (_) {}
          lastFocusBeforeDrawer = null;
        }
      }
    });

    setInterval(() => {
      if (!state.data) return;
      syncControls();
      renderMyStatusStrip();
    }, 60000);
  }

  function initStage() {
    const canvas = document.getElementById("bedroom-canvas");
    if (canvas && StageMod) {
      stage = StageMod.createStage(canvas, {
        onClockStep: handleClockStep,
      });
    }
  }

  async function loadData() {
    const banner = document.getElementById("status-banner");
    const slowTimer = setTimeout(() => {
      if (banner && !state.data) {
        banner.hidden = false;
        banner.textContent = "음료 데이터를 불러오고 있습니다…";
      }
    }, 1200);

    try {
      const resp = await fetch("./data.json", { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      state.data = await resp.json();
      clearTimeout(slowTimer);
      if (banner) banner.hidden = true;

      // Choose a crisp, unambiguous initial state ('불 못 끔', never '애매함')
      const paper0 = getActivePaper();
      if (!state.hasExplicitDrink) {
        if (state.hasExplicitAt) {
          // Honor explicit ?at=...: pick highest-mg paper item if it's clearly 'on', else mega-americano
          let pickedPaperIdx = null;
          if (paper0) {
            const hl = effectiveHL();
            const { hours } = Calc.hoursToBedtime(state.drinkTimeMin, state.bedtimeMin);
            let bestIdx = -1;
            let bestMg = -1;
            paper0.items.forEach((it, idx) => {
              const rem = Calc.remainingMg(it.mg, hours, hl);
              if (rem >= Calc.CAUTION_MG && it.mg > bestMg) {
                bestMg = it.mg;
                bestIdx = idx;
              }
            });
            if (bestIdx >= 0) pickedPaperIdx = bestIdx;
          }
          if (pickedPaperIdx !== null) {
            state.activePaperItemIdx = pickedPaperIdx;
            if (paper0.items[pickedPaperIdx].drink_id) {
              state.selectedDrinkId = paper0.items[pickedPaperIdx].drink_id;
            }
          } else {
            state.activePaperItemIdx = null;
            state.selectedDrinkId = "mega-americano";
          }
        } else {
          // Clean landing: clear evening time where 4/5 paper drinks fade and Red Bull is clearly '불 못 끔'
          const curAxis = getDefaultDrinkMin();
          const targetAxis =
            curAxis >= 21 * 60 && curAxis <= state.bedtimeMin - 30 ? curAxis : 22 * 60 + 30;
          state.drinkTimeMin = targetAxis;
          if (paper0) {
            let maxIdx = 0;
            paper0.items.forEach((it, idx) => {
              if (it.mg > paper0.items[maxIdx].mg) maxIdx = idx;
            });
            state.activePaperItemIdx = maxIdx;
            if (paper0.items[maxIdx].drink_id) {
              state.selectedDrinkId = paper0.items[maxIdx].drink_id;
            }
          }
          // One-shot gentle sweep 06:00 -> targetAxis so first-time visitors see late names fade away
          const reduced =
            window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          if (!reduced && paper0) {
            const sweepStart = 360;
            const steps = 14;
            let curStep = 0;
            state.drinkTimeMin = sweepStart;
            introSweepTimer = setInterval(() => {
              curStep += 1;
              const frac = Math.min(1, curStep / steps);
              state.drinkTimeMin = Math.round((sweepStart + (targetAxis - sweepStart) * frac) / 10) * 10;
              syncControls();
              renderFadingPaper();
              renderStageAndClock(false, false);
              if (curStep >= steps) {
                stopIntroSweep();
                state.drinkTimeMin = targetAxis;
                syncControls();
                renderFadingPaper();
                renderStageAndClock(false, false);
                renderShelf();
              }
            }, 65);
          }
        }
      }

      syncControls();
      renderFadingPaper();
      renderStageAndClock(true);
      renderMyStatusStrip();
      renderShelf();
      renderFactVisual();
      if (state.openDrinkId) {
        openDrinkDrawer(state.openDrinkId);
      }
    } catch (err) {
      clearTimeout(slowTimer);
      if (banner) {
        banner.hidden = false;
        banner.innerHTML = `<span>데이터를 불러오지 못했습니다. 네트워크나 파일 경로를 확인해 주세요.</span>
          <button type="button" class="mini-btn" id="btn-retry-load">다시 불러오기</button>`;
        document.getElementById("btn-retry-load")?.addEventListener("click", loadData);
      }
    }
  }

  loadSaved();
  applyQueryParams();
  initStage();
  bindEvents();
  syncControls();
  loadData();
})();
