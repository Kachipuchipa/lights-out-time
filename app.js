/* 불 꺼질 시간 — Living Bedroom Stage + API Sentence Switches + Window Dawn + Nightstand Clock */
(function () {
  "use strict";
  const Calc = window.CaffeineCalc;
  const Vessels = window.CaffeineVessels;
  const StageMod = window.BedroomStage;
  const UI = window.UIStates;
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
    noneSelected: false, // true until the visitor taps a drink: nothing drunk, lamp off
    paperTab: "energy",
    paperIdx: 0,
    activePaperItemIdx: 0, // null when user selects a drink from the bottom 47-item shelf
    sipPct: 100, // 10..100 interactive cup-level cutoff drag (never applied to OTC medicines)
    hasExplicitAt: false,
    hasExplicitDrink: false,
    inspectOffsetMin: 0,
    aiSimActive: false,
    sharedTray: false,
    savedSettings: null,
    savedUserTray: null,
    savedSelectedDrinkId: null,
    openDrinkId: null,
    drawerMode: "plus",
    timePickerMode: "bed", // "drink" | "bed"
    showGhostCurve: false,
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
    // Always floor (never round up into the future, so logging right now never shows 0mg!)
    const m = Math.floor((now.getHours() * 60 + now.getMinutes()) / 5) * 5;
    const axis = Calc.toNightAxis(m % 1440);
    return axis;
  }

  function loadSaved() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(FALLBACK_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (typeof saved.bedtimeMin === "number" && saved.bedtimeMin >= 0 && saved.bedtimeMin <= 1620) {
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
    // The AI sample day and a shared link are only being looked at: never touch the visitor's own record or settings
    if (state.aiSimActive || state.sharedTray) return;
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
    if (!Number.isNaN(bed) && bed >= 0 && bed <= 1620) state.bedtimeMin = bed;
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
          item.loggedAtMs = Calc.drinkEpochMs(normM, state.bedtimeMin, now);
          return item;
        })
        .filter(Boolean);
      if (parsed.length > 0) {
        state.savedUserTray = state.tray;
        state.sharedTray = true;
        state.tray = parsed;
      }
    }

    const paperTab = sp.get("paper");
    if (paperTab && ["energy", "coffee", "otc", "tea"].includes(paperTab)) {
      state.paperTab = paperTab;
      state.paperIdx = 0;
    }
    const drink = sp.get("drink");
    if (drink) {
      state.selectedDrinkId = drink;
      state.noneSelected = false;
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

  function clearAt(items, targetMg, now = new Date()) {
    return Calc.clearTime(items, state.bedtimeMin, effectiveHL(), targetMg, now);
  }

  // The daily limit counts today only (a day turns at 05:00). Older cups still count toward what is left in the body
  function todayItems(now = new Date()) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getHours() < 5 ? 1 : 0), 5).getTime();
    return state.tray.filter((t) => Calc.itemEpochMs(t, now) >= start);
  }
  function todayMg(now) {
    return Math.round(todayItems(now).reduce((a, b) => a + b.mg, 0) * 10) / 10;
  }
  function cupsLabel(now) {
    return `${todayItems(now).length < state.tray.length ? "어제부터" : "오늘"} ${state.tray.length}잔`;
  }

  function evalDrink(drink, overrideTimeMin = null) {
    const now = new Date();
    const hl = effectiveHL();
    const limit = Calc.dailyLimitMg(state.profile, state.teenWeight);
    const trayTotal = todayMg(now);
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

  function getTabPapers(tabId = state.paperTab) {
    const papers = (state.data && state.data.fading_papers) || [];
    const matched = papers.filter((p) => (p.tab_id || "energy") === tabId);
    return matched.length > 0 ? matched : papers;
  }

  function getActivePaper() {
    const papers = getTabPapers();
    if (papers.length === 0) return null;
    return papers[state.paperIdx % papers.length];
  }

  function getActiveStageItem() {
    if (state.noneSelected) {
      return {
        isNone: true,
        isPaper: false,
        id: "none",
        brand: "",
        menu: "",
        caffeine_mg: 0,
        volume_ml: null,
        container: "can",
        is_medicine: false,
        genrank_url: null,
        actual_ingredient_label: null,
        linkedDrink: null,
      };
    }
    const paper = getActivePaper();
    if (paper && state.activePaperItemIdx !== null && paper.items[state.activePaperItemIdx]) {
      const pi = paper.items[state.activePaperItemIdx];
      const linked = pi.drink_id ? findDrink(pi.drink_id) : null;
      const mgLabel =
        pi.mg === null || pi.mg === undefined
          ? pi.ingredient_alert || "원재료 카페인 (mg 미공개)"
          : `${Number.isInteger(pi.mg) ? pi.mg : pi.mg}mg${pi.volume_ml ? ` (${pi.volume_ml}mL)` : ""}`;
      return {
        isPaper: true,
        id: pi.drink_id || `paper-${state.paperTab}-${state.paperIdx}-${state.activePaperItemIdx}`,
        brand: pi.name,
        menu: linked && linked.menu && (pi.mg === null || pi.is_medicine) ? linked.menu : mgLabel,
        caffeine_mg: pi.mg,
        volume_ml: pi.volume_ml || (pi.mg > 0 ? (linked ? linked.volume_ml : 250) : null),
        container: pi.container || (linked ? linked.container : "can"),
        is_medicine: !!pi.is_medicine || !!(linked && linked.is_medicine),
        genrank_url: paper.genrank_url,
        actual_ingredient_label: pi.ingredient_alert || (linked ? linked.actual_ingredient_label : null),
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
    if (!cutoffInfo || cutoffInfo.alwaysSafe) return "언제든 가능";
    if (cutoffInfo.impossible) return "마감 지남";
    const floored = Math.floor(cutoffInfo.cutoffMin / 10) * 10;
    const tStr = Calc.formatTime24(floored);
    if (cutoffInfo.daysBefore >= 2) return `${cutoffInfo.daysBefore}일 전 ${tStr} 마감`;
    if (cutoffInfo.daysBefore === 1) return `전날 ${tStr} 마감`;
    return `${tStr} 마감 지남`;
  }

  // Whole mg for display. 24.6mg is below the 25mg line, so it must not be shown as 25mg
  function showMg(mg) {
    return mg < Calc.SAFE_MG ? Math.min(Calc.SAFE_MG - 1, Math.round(mg)) : Math.round(mg);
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

    // Only the cup just logged is already counted. Tapping the same drink again previews one more cup
    const alreadyInTray = state.tray.length > 0 && state.justDrankKey === drankKey();
    const trayRemExact = Calc.totalRemainingAtBedtime(state.tray, state.bedtimeMin, hl, now);
    const trayTotalMg = todayMg(now);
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

    // Real calendar day of the inspected moment (bedtime + offset)
    const bedEpoch = Calc.bedtimeEpochMs(state.bedtimeMin, now);
    const inspectAxis = Calc.bedtimeAxisFor(state.bedtimeMin) + state.inspectOffsetMin;
    const clockStr = Calc.formatTime24(inspectAxis);
    const dayOff = Calc.dayDiff(bedEpoch + state.inspectOffsetMin * 60000, now);
    const dayNote = dayOff <= 0 ? "오늘" : dayOff === 1 ? "내일" : dayOff === 2 ? "모레" : `${dayOff}일 뒤`;

    const unknownOnly = ev.unknownMg && state.tray.length === 0;
    let inspectRemExact = ev.exactTotalRem;
    if (state.inspectOffsetMin !== 0 && !unknownOnly) {
      inspectRemExact = Calc.remainingAtBedtimeOffset(stageCalcItems, state.bedtimeMin, state.inspectOffsetMin, hl, now);
    }
    const inspectRem = showMg(inspectRemExact);
    const inspectOverLimit = ev.overLimit && state.inspectOffsetMin === 0;
    const inspectStatus = unknownOnly
      ? "dim"
      : inspectOverLimit
      ? "on"
      : Calc.lampStatus(inspectRemExact);

    // Dynamic max clock offset: always extends past actual <25mg lights-out time (up to +48h)
    let maxOffsetMin = 720;
    if (!unknownOnly && ev.exactTotalRem >= Calc.SAFE_MG) {
      const clearForCap = clearAt(stageCalcItems, Calc.SAFE_MG, now);
      if (!clearForCap.alreadyClear) {
        const neededMin = Math.ceil((clearForCap.clearEpochMs - bedEpoch) / 3600000) * 60 + 60;
        maxOffsetMin = Math.max(720, Math.min(2880, neededMin));
      }
    }

    return {
      drink: active,
      effectiveDrink,
      rawEv,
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

    document.querySelectorAll("[data-paper-tab]").forEach((btn) => {
      const activeTab = btn.dataset.paperTab === state.paperTab;
      btn.classList.toggle("is-active", activeTab);
      btn.setAttribute("aria-selected", activeTab ? "true" : "false");
    });

    if (qEl) qEl.textContent = "AI 실제 추천 답안 · 50mg 이상 위험(잠들기 어려움)만 지워집니다";
    if (hEl) hEl.textContent = `“${paper.question}”`;
    if (mEl) mEl.textContent = `${paper.model_label}의 답 (${paper.week_start} 주)`;
    if (linkEl) linkEl.href = paper.genrank_url;
    if (basisEl) {
      basisEl.textContent = paper.basis_note
        ? `${paper.basis_note} · ${bedStr} 25/50mg (반감기 ${hl}h)`
        : `${bedStr} 기준 · 25mg 미만 괜찮음 · 25~50mg 주의 · 50mg 이상 위험 (반감기 ${hl}h)`;
    }
    const tabPapers = getTabPapers();
    const totalPapers = tabPapers.length;
    if (nextBtn) {
      nextBtn.textContent = `다른 AI의 답 ${(state.paperIdx % totalPapers) + 1}/${totalPapers}`;
      nextBtn.hidden = totalPapers <= 1;
    }

    const limit = Calc.dailyLimitMg(state.profile, state.teenWeight);
    const curTodayMg = todayMg(now);

    // 3-tier AI recommendation rows:
    // - OTC medicine: NEVER strike through, show MFDS mg only
    // - Unverified mg tea: NEVER strike through, show '원재료 확인' only
    // - Regular drinks: <25mg 괜찮음(green), 25~50mg 주의(amber, no strike), >=50mg or over limit 위험(red strike)
    listEl.innerHTML = paper.items
      .map((it, idx) => {
        const isSelected = !state.noneSelected && state.activePaperItemIdx === idx;
        if (it.is_medicine) {
          const medLabel = it.mg > 0 ? `식약처 ${it.mg}mg` : "무카페인";
          return `<button type="button" class="paper-row is-medicine${isSelected ? " is-selected" : ""}" data-paper-idx="${idx}">
            <span class="paper-name"><span class="paper-bullet" aria-hidden="true">·</span>${esc(it.name)}</span>
            <span class="paper-meta">${esc(medLabel)}</span>
          </button>`;
        }
        const isUnknown = it.mg === null || it.mg === undefined;
        if (isUnknown) {
          return `<button type="button" class="paper-row is-ingredient${isSelected ? " is-selected" : ""}" data-paper-idx="${idx}">
            <span class="paper-name"><span class="paper-bullet" aria-hidden="true">·</span>${esc(it.name)}</span>
            <span class="paper-meta">원재료 확인</span>
          </button>`;
        }
        const remOnly = Calc.remainingMg(it.mg, hours, hl);
        const totalRem = remOnly + trayRem;
        const overLim = curTodayMg + it.mg > limit;
        const status = overLim ? "on" : Calc.lampStatus(totalRem);
        const cut25 = Calc.latestCutoffTime(it.mg, state.bedtimeMin, hl, Calc.SAFE_MG, trayRem);
        const cut50 = Calc.latestCutoffTime(it.mg, state.bedtimeMin, hl, Calc.CAUTION_MG, trayRem);
        const cut25Str = Calc.formatTime24(Math.floor(cut25.cutoffMin / 10) * 10);
        const cut50Str = Calc.formatTime24(Math.floor(cut50.cutoffMin / 10) * 10);

        let cls = "is-safe";
        let metaTxt = "괜찮음";
        if (it.mg === 0) {
          cls = "is-safe";
          metaTxt = "0mg · 괜찮음";
        } else if (status === "on") {
          cls = "is-faded is-danger";
          if (overLim) {
            metaTxt = "한도 초과";
          } else if (trayRem >= Calc.CAUTION_MG || cut50.alwaysSafe || cut50.impossible) {
            metaTxt = "위험";
          } else {
            metaTxt = `${cut50Str}~ 위험`;
          }
        } else if (status === "dim") {
          cls = "is-caution";
          metaTxt = "주의";
        } else {
          cls = "is-safe";
          metaTxt = cut25.alwaysSafe ? "괜찮음" : `${cut25Str}까지 괜찮음`;
        }
        return `<button type="button" class="paper-row ${cls}${isSelected ? " is-selected" : ""}" data-paper-idx="${idx}">
          <span class="paper-name"><span class="paper-bullet" aria-hidden="true">·</span>${esc(it.name)}</span>
          <span class="paper-meta">${esc(metaTxt)}</span>
        </button>`;
      })
      .join("");

    listEl.querySelectorAll("[data-paper-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.paperIdx);
        resetInspectTime();
        state.activePaperItemIdx = idx;
        state.noneSelected = false;
        state.justDrankKey = null;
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
        listEl.querySelector(`[data-paper-idx="${idx}"]`)?.focus({ preventScroll: true });
      });
    });

    // Update Verdict + Amount Slider + Clean Next Actions (no awkward swap buttons!)
    const s = getStageSnapshot();
    const verdictEl = document.getElementById("paper-verdict-text");
    const nextActEl = document.getElementById("verdict-next-actions");
    const sipBox = document.getElementById("sip-control-box");
    const sipRange = document.getElementById("sip-range");
    const sipDisp = document.getElementById("sip-display");
    const sipLabel = document.getElementById("sip-label");
    const snapBtn = document.getElementById("btn-snap-safe-sip");

    if (!s || !verdictEl || !sipBox) return;
    const active = s.drink;
    const drinkClock = Calc.formatTime24(drinkAxis);
    const fullMg = active.caffeine_mg;
    const vol = active.volume_ml || 250;

    const count = state.tray.length;
    const isNow = Calc.toNightAxis(state.drinkTimeMin) === Calc.toNightAxis(getDefaultDrinkMin());
    const curMl = Math.round((vol * state.sipPct) / 100);
    const unit = /[0-9]g[^0-9a-z]/i.test(active.menu || "") && active.container === "dark-choc" ? "g" : "mL";
    const canSip = !active.is_medicine && fullMg > 0;
    const curDoseMg = canSip ? Math.round(fullMg * (state.sipPct / 100) * 10) / 10 : fullMg;
    const statusBtn = count
      ? `<button type="button" class="verdict-act-btn" id="btn-act-open-curve">내 해독 곡선 (${count}잔)</button>`
      : "";

    const setActions = (canDrink, extra = {}) => {
      if (!nextActEl) return;
      const label = `${isNow ? "" : `${drinkClock}에 `}${canSip && state.sipPct < 100 ? `${curMl}${unit} ` : ""}마시기`;
      const parts = [];
      if (canDrink && !state.aiSimActive) {
        parts.push(`<button type="button" class="verdict-act-btn is-accent" id="btn-act-drink">${esc(label)}</button>`);
      }
      if (extra.icsLabel && !state.aiSimActive) {
        parts.push(`<button type="button" class="verdict-act-btn" id="btn-act-ics">${esc(extra.icsLabel)}</button>`);
      }
      if (extra.detailLabel && active.linkedDrink) {
        parts.push(`<button type="button" class="verdict-act-btn" id="btn-act-detail">${esc(extra.detailLabel)}</button>`);
      }
      if (statusBtn) parts.push(statusBtn);
      nextActEl.innerHTML = parts.join("");

      document.getElementById("btn-act-open-curve")?.addEventListener("click", openTrayDrawer);
      document.getElementById("btn-act-detail")?.addEventListener("click", () => {
        if (active.linkedDrink) openDrinkDrawer(active.linkedDrink.id);
      });
      document.getElementById("btn-act-ics")?.addEventListener("click", () => {
        const ics = Calc.buildCutoffICS(
          active.brand,
          active.menu,
          fullMg,
          s.fullEv.cutoff.cutoffMin,
          state.bedtimeMin,
          s.fullEv.cutoff.daysBefore || 0
        );
        const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `cutoff-${active.id}.ics`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast(`${extra.icsLabel} 파일을 저장했습니다.`);
      });
      document.getElementById("btn-act-drink")?.addEventListener("click", () => {
        addDrinkToTray({
          id: active.id,
          brand: active.brand,
          menu: canSip && state.sipPct < 100 ? `${curMl}${unit}만 마심 (${Math.round(state.sipPct)}%)` : active.menu,
          caffeine_mg: curDoseMg,
          container: active.container,
          is_medicine: !!active.is_medicine,
        });
        state.sipPct = 100;
        state.justDrankKey = drankKey();
        const after = getStageSnapshot();
        playSwitchClick(after ? after.inspectStatus === "off" : false);
        refreshAll();
        document.getElementById("btn-act-open-curve")?.focus({ preventScroll: true });
      });
    };
    sipBox.hidden = true;
    if (snapBtn) snapBtn.hidden = true;

    // One sentence about everything drunk so far (always syncs 3-tier + daily limit)
    const trayLine = (head) => {
      const st = getTrayStats();
      const limitTxt = st.overLimit ? ` 하루 권고량 ${st.limit}mg을 넘었습니다.` : "";
      if (st.exactBedRem < Calc.SAFE_MG) {
        return `${head} ${bedStr}에 ${st.bedRem}mg 남습니다.${st.overLimit ? "" : " 괜찮습니다."}${limitTxt}`;
      }
      if (st.exactBedRem < Calc.CAUTION_MG) {
        return `${head} ${bedStr}에 ${st.bedRem}mg 남아 주의 구간입니다. ${st.clear25.dayPrefix}${Calc.formatTime24(st.clear25.clearMin)}에 괜찮아집니다.${limitTxt}`;
      }
      return `${head} ${bedStr}에 ${st.bedRem}mg 남아 위험 구간(잠들기 어려울 수 있어요)입니다. ${st.clear25.dayPrefix}${Calc.formatTime24(st.clear25.clearMin)}에 괜찮아집니다.${limitTxt}`;
    };

    // Right after drinking: say what happened, not what one more can would do
    if (count && state.justDrankKey === drankKey()) {
      verdictEl.textContent = trayLine(isNow ? "마셨습니다." : `${drinkClock}에 마시는 것으로 담았습니다.`);
      setActions(false);
      return;
    }

    if (active.isNone) {
      verdictEl.textContent = count
        ? trayLine(state.aiSimActive ? `예시대로 ${count}잔을 마시면` : `${cupsLabel(now)} 마셨습니다.`)
        : "음료를 누르면 취침 시 괜찮음·주의·위험 단계를 미리 보여 줍니다.";
      setActions(false);
      return;
    }

    if (pastBedtime) {
      const limPast = s.rawEv.overLimit ? ` 하루 권고량 ${s.rawEv.limit}mg도 넘습니다.` : "";
      verdictEl.textContent = `${drinkClock}은 잘 시각(${bedStr})이 지난 때입니다.${limPast}`;
      setActions(!active.is_medicine && fullMg !== null);
      return;
    }

    if (s.unknownOnly || fullMg === null) {
      verdictEl.textContent = active.actual_ingredient_label
        ? `${active.brand}: 원재료 확인 필요 (${active.actual_ingredient_label.split("—")[0].trim()} · 공식 mg 미공개)`
        : `${active.brand}: 원재료 확인이 필요합니다 (공식 카페인 mg 미공개).`;
      setActions(false, { detailLabel: "원재료·원문 확인" });
      return;
    }

    if (active.is_medicine) {
      verdictEl.textContent = `${active.brand}: 카페인 ${fullMg}mg (${bedStr} 잔량 ${Math.round(s.fullEv.totalRem)}mg). 복약 선택·변경은 반드시 약사·의사와 상담하세요.`;
      setActions(false, { detailLabel: "식약처 성분·복약 안내" });
      return;
    }

    const more = count ? "이것까지 마시면" : "마시면";
    const rawTier = Calc.lampStatus(s.rawEv.exactTotalRem); // "off" | "dim" | "on"
    const willSleep = rawTier === "off" && !s.rawEv.overLimit;
    const rem = showMg(s.rawEv.exactTotalRem);
    const limitNote = s.rawEv.overLimit ? ` 하루 권고량 ${s.rawEv.limit}mg을 넘습니다.` : "";

    // How much would still stay in 괜찮음 (<25mg & within daily limit)?
    const budgetAtBed = Math.max(0, Calc.SAFE_MG - trayRem);
    const decayFactor = Math.pow(0.5, hours / hl);
    const limitLeft = Math.max(0, s.rawEv.limit - curTodayMg);
    const safeRatio = fullMg > 0 && decayFactor > 0 ? Math.min(1, budgetAtBed / decayFactor / fullMg, limitLeft / fullMg) : 0;
    const safeMl = Math.floor((vol * safeRatio) / 10) * 10;
    const wholeTooMuch = s.fullEv.exactTotalRem >= Calc.SAFE_MG || s.fullEv.overLimit;

    if (trayRem >= Calc.SAFE_MG) {
      const tierTxt = rawTier === "on" ? "위험(잠들기 어려울 수 있어요)" : "주의";
      verdictEl.textContent = `${cupsLabel(now)}만으로 이미 ${bedStr}에 ${Math.round(trayRem)}mg 남습니다. ${more} ${rem}mg(${tierTxt})입니다.${limitNote}`;
    } else if (willSleep) {
      verdictEl.textContent = `${more} ${bedStr}에 ${rem}mg 남습니다. 괜찮습니다.`;
    } else if (s.rawEv.exactTotalRem < Calc.SAFE_MG && s.rawEv.overLimit) {
      verdictEl.textContent =
        `${more} 하루 권고량 ${s.rawEv.limit}mg을 넘습니다.` +
        (safeMl >= 20 && safeMl < vol ? ` ${safeMl}${unit}까지는 괜찮습니다.` : "");
    } else if (rawTier === "dim") {
      verdictEl.textContent =
        `${more} ${bedStr}에 ${rem}mg 남아 주의 구간입니다.` +
        (safeMl >= 20 && safeMl < vol ? ` ${safeMl}${unit}까지는 괜찮습니다.` : "") +
        limitNote;
    } else {
      verdictEl.textContent =
        `${more} ${bedStr}에 ${rem}mg 남아 위험(잠들기 어려울 수 있어요)입니다.` +
        (safeMl >= 20 && safeMl < vol ? ` ${safeMl}${unit}까지는 괜찮습니다.` : "") +
        limitNote;
    }

    if (wholeTooMuch && trayRem < Calc.SAFE_MG && safeMl >= 20 && safeMl < vol) {
      sipBox.hidden = false;
      if (sipRange) {
        sipRange.max = String(Math.ceil(vol / 10) * 10);
        sipRange.value = String(curMl);
      }
      if (sipLabel) sipLabel.textContent = "마실 양";
      if (sipDisp) sipDisp.textContent = `${curMl}${unit} · ${Math.round(curDoseMg)}mg`;
      if (snapBtn) {
        snapBtn.hidden = curMl <= safeMl;
        snapBtn.textContent = `${safeMl}${unit} 맞춤`;
        snapBtn.onclick = () => {
          resetInspectTime();
          state.sipPct = (safeMl / vol) * 100;
          playSwitchClick(true);
          renderFadingPaper();
          renderStageAndClock();
        };
      }
    }

    const extraActions = {};
    if (willSleep && fullMg > 0 && !s.fullEv.cutoff.alwaysSafe && !s.fullEv.cutoff.impossible) {
      const cutFloor = Math.floor(s.fullEv.cutoff.cutoffMin / 10) * 10;
      extraActions.icsLabel = `${Calc.formatTime24(cutFloor)} 마감 알람 (.ics)`;
    }
    setActions(true, extraActions);
  }

  // A page left open: "지금" must stay the real current time until the visitor picks another time
  let lastDefaultMin = null;
  function followNow() {
    const cur = Calc.normClockMin(getDefaultDrinkMin());
    if (lastDefaultMin !== null && cur !== lastDefaultMin && Calc.normClockMin(state.drinkTimeMin) === lastDefaultMin && !state.aiSimActive) {
      const justDrank = state.justDrankKey === drankKey();
      state.drinkTimeMin = cur;
      if (justDrank) state.justDrankKey = drankKey();
      refreshAll();
    }
    lastDefaultMin = cur;
  }

  // Identifies "the drink I just logged, with nothing changed since"
  function drankKey() {
    return [state.selectedDrinkId, state.paperTab, state.paperIdx, state.activePaperItemIdx, state.drinkTimeMin, state.tray.length].join("|");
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
    const clear25 = stageCalcItems.length > 0 ? clearAt(stageCalcItems, Calc.SAFE_MG, now) : { alreadyClear: true };
    const dawn = Calc.dawnWindowProgress({ ...clear25, dayOffset: clear25.nightOffset, nextDay: clear25.nightOffset > 0 }, ev.status, now);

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
        pill.textContent = "원재료 확인";
      } else if (drink.is_medicine) {
        pill.textContent = drink.caffeine_mg > 0 ? `상비약 카페인 ${drink.caffeine_mg}mg` : "무카페인 상비약";
      } else {
        pill.textContent = inspectStatus === "off" ? "괜찮음" : inspectStatus === "dim" ? "주의" : "위험";
      }
    }
    if (nameEl) nameEl.textContent = `${drink.brand} · ${drink.menu}`;
    if (subEl) {
      if (unknownOnly) {
        subEl.textContent = drink.actual_ingredient_label
          ? `원재료 확인 필요 · ${drink.actual_ingredient_label.split("—")[0].trim()}`
          : `원재료 카페인 함유 · 공식 mg 미공개`;
      } else if (state.inspectOffsetMin !== 0) {
        const offH = state.inspectOffsetMin / 60;
        const offTxt = Number.isInteger(offH)
          ? `${offH > 0 ? "+" : ""}${offH}시간`
          : `${offH > 0 ? "+" : ""}${offH.toFixed(1)}시간`;
        const equiv =
          inspectStatus === "off"
            ? "25mg 미만 (괜찮음)"
            : inspectStatus === "dim"
            ? `주의 · ${Calc.familiarEquivalent(inspectRem)}`
            : `잠들기 어려울 수 있어요 · ${Calc.familiarEquivalent(inspectRem)}`;
        subEl.textContent = `${dayNote} ${clockStr} (${offTxt}) 잔량 ${Math.round(inspectRem)}mg · ${equiv}`;
      } else if (ev.overLimit) {
        subEl.textContent = `1일 권고 한도(${ev.limit}mg) 초과 (${Math.round(ev.projectedTotal)}mg) · ${bedStr} 잔량 ${Math.round(ev.totalRem)}mg`;
      } else {
        const equiv =
          inspectStatus === "off"
            ? "25mg 미만"
            : inspectStatus === "on" && !drink.is_medicine
            ? `잠들기 어려울 수 있어요 · ${Calc.familiarEquivalent(inspectRem)}`
            : Calc.familiarEquivalent(inspectRem);
        const pastNote = ev.pastBedtime ? " · 취침 시각 지남" : "";
        const medNote = drink.is_medicine ? " · 복약은 약사 상담" : "";
        const cutTxt =
          ev.cutoff.alwaysSafe || ev.cutoff.impossible || state.tray.length || drink.isPaper || drink.is_medicine
            ? ""
            : `마감 ${ev.cutoff.label}`;
        subEl.textContent = `${bedStr} 잔량 ${Math.round(inspectRem)}mg · ${equiv}${pastNote}${medNote}${cutTxt ? ` · ${cutTxt}` : ""}`;
      }
    }
    const nothingYet = !!drink.isNone && state.tray.length === 0;
    if (thumbEl) thumbEl.hidden = !!drink.isNone;
    if (stageLink) stageLink.hidden = !!drink.isNone;
    if (drink.isNone) {
      if (nameEl) nameEl.textContent = nothingYet ? "아직 마신 것이 없습니다" : `${state.aiSimActive ? "AI 추천 하루 예시" : `${todayItems(now).length < state.tray.length ? "어제부터" : "오늘"} 마신 것`} ${state.tray.length}잔`;
      if (subEl && state.inspectOffsetMin === 0) subEl.textContent = nothingYet ? "음료를 눌러 미리 보세요" : `${bedStr} 잔량 ${Math.round(inspectRem)}mg`;
    }
    document.querySelectorAll('#btn-time-play, [data-proxy-click="btn-time-play"]').forEach((b) => {
      b.hidden = nothingYet;
    });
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
      saveState();
      if (!state.sharedTray) state.savedUserTray = state.tray.slice();
      state.sharedTray = false;
      state.savedSelectedDrinkId = state.selectedDrinkId;
      state.savedSettings = {
        bedtimeMin: state.bedtimeMin,
        drinkTimeMin: state.drinkTimeMin,
        profile: state.profile,
        halfLife: state.halfLife,
      };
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
        item.loggedAtMs = Calc.drinkEpochMs(s.timeMin, state.bedtimeMin, now);
        return item;
      })
      .filter(Boolean);
    state.selectedDrinkId = "pancold-s";
    state.noneSelected = true;
    playSwitchClick(false);
    refreshAll();
    showToast("AI 추천 하루 예시를 불러왔습니다. 그림 속 시계를 눌러 소등 시각을 확인해 보세요.");
  }

  function exitAISimulation() {
    if (!state.aiSimActive) return;
    resetInspectTime();
    state.aiSimActive = false;
    state.tray = Array.isArray(state.savedUserTray) ? state.savedUserTray.slice() : [];
    state.savedUserTray = null;
    Object.assign(state, state.savedSettings || {});
    state.savedSettings = null;
    state.selectedDrinkId = state.savedSelectedDrinkId || "redbull-original";
    state.noneSelected = true;
    state.savedSelectedDrinkId = null;
    state.sipPct = 100;
    saveState();
    refreshAll();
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
    const bedDisp = document.getElementById("bed-display");
    const drinkRange = document.getElementById("drink-range");
    const drinkDisp = document.getElementById("drink-time-display");
    const ticksEl = document.getElementById("paper-ticks");
    const gapBadge = document.getElementById("time-gap-badge");

    const win = Calc.getScrubberWindow(state.bedtimeMin);
    const drinkClock = Calc.normClockMin(state.drinkTimeMin);
    // Project drinkClock into current adaptive scrubber window [win.min .. win.max]
    let scrubVal = drinkClock;
    while (scrubVal < win.min) scrubVal += 1440;
    while (scrubVal > win.max) scrubVal -= 1440;
    if (scrubVal < win.min || scrubVal > win.max) {
      scrubVal = Math.max(win.min, Math.min(win.max, Calc.toNightAxis(state.drinkTimeMin)));
    }

    if (bedDisp) bedDisp.textContent = Calc.formatTime24(state.bedtimeMin);
    if (drinkRange) {
      drinkRange.min = String(win.min);
      drinkRange.max = String(win.max);
      drinkRange.value = String(scrubVal);
    }
    if (ticksEl && win.ticks) {
      ticksEl.innerHTML = win.ticks.map((t) => `<span>${Calc.formatTime24(t)}</span>`).join("");
    }
    if (drinkDisp) drinkDisp.textContent = Calc.formatDayTime(state.drinkTimeMin, nowH);
    if (gapBadge) {
      const { pastBedtime } = Calc.hoursToBedtime(state.drinkTimeMin, state.bedtimeMin);
      gapBadge.textContent = Calc.formatGapKo(state.drinkTimeMin, state.bedtimeMin);
      gapBadge.className = "gap-badge" + (pastBedtime ? " is-past" : "");
    }

    const nowBtn = document.getElementById("btn-drink-now");
    if (nowBtn) {
      const nowClock = Calc.normClockMin(getDefaultDrinkMin());
      const diffNow = Math.min(Math.abs(drinkClock - nowClock), 1440 - Math.abs(drinkClock - nowClock));
      nowBtn.classList.toggle("is-active", diffNow <= 5);
    }
    const nightBtn = document.getElementById("btn-drink-night");
    if (nightBtn) {
      nightBtn.classList.toggle("is-active", drinkClock === 22 * 60 + 30);
    }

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
      const pLbl =
        state.profile === "pregnant"
          ? "임산부 300mg (10.5h 지연)"
          : state.profile === "teen"
          ? `청소년 ${Calc.dailyLimitMg("teen", state.teenWeight)}mg`
          : "성인 400mg";
      profSumText.textContent = `반감기 ${hl}h · ${pLbl}`;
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

    const heroCurveBtn = document.getElementById("btn-hero-curve");
    if (heroCurveBtn) {
      heroCurveBtn.textContent =
        state.tray.length > 0
          ? `내 해독 곡선 · ${state.tray.length}잔 현황 ↗`
          : "내 해독 곡선 · 현황 ↗";
    }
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
      const resetFilters = () => {
        state.shelf = "all";
        state.query = "";
        state.onlySafe = false;
        const si = document.getElementById("search-input");
        if (si) si.value = "";
        const os = document.getElementById("only-safe");
        if (os) os.checked = false;
        syncControls();
        renderShelf();
      };
      if (UI) {
        UI.showEmptyResultState(banner, state.query.trim(), state.onlySafe, resetFilters);
      } else if (banner) {
        banner.hidden = false;
        banner.textContent = "조건에 맞는 메뉴가 없습니다.";
      }
      return;
    }

    if (UI) UI.clearStatusBanner(banner);
    else if (banner) banner.hidden = true;

    const renderCard = ({ drink: d, ev }) => {
      const selectedCls = !state.noneSelected && d.id === state.selectedDrinkId ? " is-selected" : "";
      const remLabel = ev.unknownMg
        ? "mg 미공개"
        : d.is_medicine
        ? `취침 ${Math.round(ev.totalRem)}mg`
        : state.tray.length > 0
        ? `합산 ${Math.round(ev.totalRem)}mg`
        : `취침 ${Math.round(ev.totalRem)}mg`;
      const tierBadge = ev.unknownMg
        ? "원재료 확인"
        : d.is_medicine
        ? d.caffeine_mg > 0
          ? `식약처 ${d.caffeine_mg}mg`
          : "무카페인"
        : ev.overLimit
        ? "한도 초과"
        : ev.status === "off"
        ? "괜찮음"
        : ev.status === "dim"
        ? "주의"
        : "위험";
      const rowLampCls = d.is_medicine ? "lamp-med" : `lamp-${ev.status}`;
      let tagHtml = "";
      if (ev.overLimit) {
        tagHtml = `<span class="night-tag tag-trap">1일 한도 초과</span>`;
      } else if (d.night_tag === "hallucination") {
        tagHtml = `<span class="night-tag tag-trap">${d.is_medicine ? "없는 약명 · 30mg" : "원재료 확인"}</span>`;
      } else if (d.is_medicine && d.caffeine_mg > 0) {
        tagHtml = `<span class="night-tag tag-trap">식약처 ${d.caffeine_mg}mg</span>`;
      } else if (d.night_tag === "trap") {
        tagHtml = `<span class="night-tag tag-trap">숨은 야간 카페인</span>`;
      } else if (d.night_tag === "safe") {
        tagHtml = `<span class="night-tag tag-safe">0mg</span>`;
      }
      const mgSub = d.caffeine_mg === null ? "mg 미공개" : `${d.caffeine_mg}mg`;
      return `<button type="button" class="drink-card ledger-row ${rowLampCls}${selectedCls}" data-drink-id="${esc(d.id)}">
        <span class="ledger-thumb-wrap">
          <img class="ledger-thumb" src="./img/${esc(d.container)}.webp" alt="" loading="lazy" decoding="async" width="40" height="40">
        </span>
        <span class="ledger-main">
          <span class="ledger-title-line">
            <span class="status-dot" aria-hidden="true"></span>
            <span class="card-brand">${esc(d.brand)}</span>
            ${tagHtml}
          </span>
          <span class="ledger-sub">${esc(d.menu)} · ${mgSub} · AI ${d.models_count}/6</span>
        </span>
        <span class="ledger-right">
          <span class="ledger-cutoff">${esc(tierBadge)}</span>
          <span class="rem-mg">${esc(remLabel)}</span>
        </span>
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
        ? `괜찮은 항목 전체 (${sorted.length}종)`
        : `검색 결과 (${sorted.length}종)`;
      const desc = state.onlySafe
        ? `${Calc.formatDayTime(state.drinkTimeMin, nowH)} 섭취 → ${Calc.formatDayTime(state.bedtimeMin, nowH)} 잔량 25mg 미만 · 적은 순`
        : `‘${state.query.trim()}’ 일치 항목`;
      grid.innerHTML = `<div class="cooler-shelf is-unified">
        <div class="cooler-head">
          <h3 class="cooler-title">${esc(title)}</h3>
          <p class="cooler-desc">${esc(desc)}</p>
        </div>
        <div class="cooler-row ledger-grid">${sorted.map(renderCard).join("")}</div>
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
                <h3 class="cooler-title"><span class="cooler-title-num">0${sIdx + 1}</span>${esc(sh.label)}</h3>
                ${grLink}
              </div>
              <p class="cooler-desc">${esc(sh.desc)}</p>
            </div>
            <div class="cooler-row ledger-grid">${items.map(renderCard).join("")}</div>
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
        state.noneSelected = false;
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
    const totalMg = todayMg(now);
    const nowMin = now.getHours() * 60 + now.getMinutes();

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
    const clear50 = clearAt(state.tray, Calc.CAUTION_MG, now);
    const clear25 = clearAt(state.tray, Calc.SAFE_MG, now);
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
      exactBedRem,
      bedRem: showMg(exactBedRem),
      bedStatus: overLimit ? "on" : Calc.lampStatus(exactBedRem),
      clear50,
      clear25,
    };
  }

  // After removing something, show what is left instead of previewing the removed drink again
  function clearSelection() {
    state.noneSelected = true;
    state.activePaperItemIdx = null;
    state.sipPct = 100;
    state.justDrankKey = null;
  }

  // Every change to what was drunk must redraw all of these together
  function refreshAll() {
    syncControls();
    renderFadingPaper();
    renderStageAndClock();
    renderMyStatusStrip();
    renderShelf();
  }

  function addDrinkToTray(drink) {
    if (!drink || drink.caffeine_mg === null || drink.caffeine_mg === undefined) return;
    resetInspectTime();
    if (state.sharedTray) {
      // From here on it is the visitor's own day, not the shared one
      state.tray = state.savedUserTray || [];
      state.savedUserTray = null;
      state.sharedTray = false;
    }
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
    item.loggedAtMs = Calc.drinkEpochMs(normMin, state.bedtimeMin, now);
    // If logged at 'current' 5-min slot slightly ahead of now, clamp to now so immediate remaining mg is exact
    if (item.loggedAtMs > now.getTime() && item.loggedAtMs - now.getTime() <= 5 * 60000) {
      item.loggedAtMs = now.getTime();
    }
    state.tray.push(item);
    saveState();
  }

  function renderMyStatusStrip() {
    const el = document.getElementById("my-status-strip");
    if (!el || !state.data) return;

    if (state.tray.length === 0) {
      el.className = "my-status-strip is-empty";
      el.innerHTML = `
        <div class="status-empty-row">
          <div>
            <p class="inst-label">오늘 마신 것 없음</p>
            <p class="status-empty-desc">음료를 눌러 '마시기'를 하면 오늘 마신 것과 몇 시에 불을 끌 수 있는지 여기에 모입니다.</p>
          </div>
          <div class="status-empty-btns">
            <button type="button" class="btn-line status-sim-btn" id="btn-ai-sim-toggle">AI 추천 하루 예시</button>
          </div>
        </div>
      `;
      document.getElementById("btn-ai-sim-toggle")?.addEventListener("click", enterAISimulation);
      return;
    }

    const st = getTrayStats();
    const fillCls = st.totalMg > st.limit ? "over" : st.totalMg >= st.limit * 0.75 ? "warn" : "";
    const statusWord = st.overLimit
      ? "1일 한도 초과"
      : st.bedStatus === "on"
      ? "위험 (잠들기 어려울 수 있음)"
      : st.bedStatus === "dim"
      ? "주의"
      : "괜찮음";
    const clear50Text = st.clear50.alreadyClear
      ? "이미 50mg 미만"
      : `${st.clear50.dayPrefix}${Calc.formatTime24(st.clear50.clearMin)}`;
    const clear25Text = st.clear25.alreadyClear
      ? "이미 25mg 미만"
      : `${st.clear25.dayPrefix}${Calc.formatTime24(st.clear25.clearMin)}`;

    const simNoteHtml = state.aiSimActive
      ? `<div class="ai-sim-banner">
          <span><strong>예시 체험 중:</strong> 오전 10:30 커피만 마셨는데(23:30 잔량 24.7mg · 괜찮음), 저녁 시간대에 AI 답변에 등장한 펩시 제로 라임(mg 미언급)·보성홍차 제로(‘카페인 없이’ 오표기)·판콜에스(카페인 미언급)를 얹으면 23:30 잔량이 <strong>${st.bedRem}mg</strong>으로 뜁니다.</span>
          <a href="https://www.genrank.com/ko-kr/q/food-softdrinks-best-zero-soda" target="_blank" rel="noopener">GenRank 원문 ↗</a>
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
        clearSelection();
        if (!state.aiSimActive) saveState();
        refreshAll();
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
        clearSelection();
        saveState();
        refreshAll();
        showToast("오늘 마신 것을 모두 비웠습니다.");
      });
    }
  }

  /**
   * Studio-grade interactive SVG caffeine decay curve (shared between Top Curve Modal & Drink Drawer).
   * Features: 10-min high-res curve, 3 atmospheric safety zone bands, multi-cup intake spike pins,
   * bedtime / 50mg / 25mg / Seoul sunrise milestones, live hover+touch crosshair scrub, and
   * optional half-life sensitivity comparison ghost curve.
   */
  function mountInteractiveDecayChart(hostEl, { items, startMin, bedRem, status, title = "", showCompare = true }) {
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

    const W = 600;
    const H = 248;
    const padL = 48;
    const padR = 20;
    const padT = 30;
    const padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const rawMax = Math.max(
      90,
      ...series.map((p) => p.mg),
      ...(ghostSeries ? ghostSeries.map((p) => p.mg) : [0])
    );
    const maxMg = Math.ceil((rawMax * 1.16) / 20) * 20;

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
    const strokeCol = status === "off" ? "#7eb8a0" : status === "dim" ? "#dfa554" : "#d4694a";
    const uid = `cg${Math.random().toString(36).slice(2, 7)}`;

    // X ticks
    const tickStep = dur <= 12 ? 2 : dur <= 18 ? 3 : dur <= 24 ? 4 : dur <= 36 ? 6 : 12;
    let xTicks = "";
    for (let h = 0; h <= dur; h += tickStep) {
      const x = xOf(h);
      const tLbl = Calc.formatTime24(graphStartAxis + h * 60);
      xTicks += `<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${y0.toFixed(1)}" stroke="rgba(242,237,228,0.045)" stroke-width="1"/>
        <text x="${x.toFixed(1)}" y="${H - 10}" fill="#8e8980" font-size="10.5" text-anchor="middle" font-family="ui-monospace,monospace">${tLbl}</text>`;
    }

    // Y peak tick
    const yPeakLabel =
      maxMg > 95
        ? `<line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="rgba(242,237,228,0.06)" stroke-dasharray="2 4"/>
           <text x="${padL - 7}" y="${padT + 4}" fill="#6e6a63" font-size="10" text-anchor="end" font-family="ui-monospace,monospace">${maxMg}</text>`
        : "";

    // Multi-cup intake spike pins
    let spikePins = "";
    if (validItems.length > 0) {
      dated.forEach((it) => {
        const ih = (it.loggedAtMs - startEpoch) / 3600000;
        if (ih < 0 || ih > dur) return;
        const ix = xOf(ih);
        const pt = series.reduce((best, p) => (Math.abs(p.offsetH - ih) < Math.abs(best.offsetH - ih) ? p : best), series[0]);
        const iy = yOf(pt.mg);
        spikePins += `<line x1="${ix.toFixed(1)}" y1="${iy.toFixed(1)}" x2="${ix.toFixed(1)}" y2="${y0.toFixed(1)}" stroke="rgba(223,165,84,0.28)" stroke-width="1"/>
          <circle cx="${ix.toFixed(1)}" cy="${iy.toFixed(1)}" r="3.4" fill="#dfa554" stroke="#0b0b0c" stroke-width="1.5"/>`;
      });
    }

    // Bedtime marker
    const bedX = !startPastBed && hrsFromStartToBed <= dur ? xOf(hrsFromStartToBed) : null;
    const bedY = yOf(bedRem);
    const bedMarker =
      bedX !== null
        ? `<line x1="${bedX.toFixed(1)}" y1="${padT}" x2="${bedX.toFixed(1)}" y2="${y0.toFixed(1)}" stroke="#f2ede4" stroke-dasharray="3 3" stroke-width="1.2" stroke-opacity="0.78"/>
           <circle cx="${bedX.toFixed(1)}" cy="${bedY.toFixed(1)}" r="5" fill="${strokeCol}" stroke="#0b0b0c" stroke-width="2"/>
           <rect x="${Math.min(W - 104, Math.max(padL + 2, bedX - 44)).toFixed(1)}" y="5" width="88" height="20" rx="2" fill="#1b1a18" stroke="rgba(242,237,228,0.28)"/>
           <text x="${Math.min(W - 60, Math.max(padL + 46, bedX)).toFixed(1)}" y="18.5" fill="#f2ede4" font-size="10.5" font-weight="700" text-anchor="middle" font-family="ui-monospace,monospace">취침 ${Math.round(bedRem)}mg</text>`
        : "";

    // 50mg & 25mg clearance milestone markers
    const c50X = clear50FromStartH !== null && clear50FromStartH <= dur ? xOf(clear50FromStartH) : null;
    const c25X = clear25FromStartH !== null && clear25FromStartH <= dur ? xOf(clear25FromStartH) : null;
    const c50Marker =
      c50X !== null && (bedX === null || Math.abs(c50X - bedX) > 42)
        ? `<line x1="${c50X.toFixed(1)}" y1="${y50.toFixed(1)}" x2="${c50X.toFixed(1)}" y2="${y0.toFixed(1)}" stroke="#dfa554" stroke-dasharray="2 2" stroke-opacity="0.7"/>
           <circle cx="${c50X.toFixed(1)}" cy="${y50.toFixed(1)}" r="3.8" fill="#dfa554" stroke="#0b0b0c" stroke-width="1.6"/>
           <text x="${Math.min(W - 44, Math.max(padL + 44, c50X)).toFixed(1)}" y="${Math.max(padT + 10, y50 - 8).toFixed(1)}" fill="#dfa554" font-size="10" font-weight="700" text-anchor="middle" font-family="ui-monospace,monospace">50↓ ${Calc.formatTime24(clear50.clearMin)}</text>`
        : "";
    const c25Marker =
      c25X !== null && (c50X === null || Math.abs(c25X - c50X) > 44)
        ? `<line x1="${c25X.toFixed(1)}" y1="${y25.toFixed(1)}" x2="${c25X.toFixed(1)}" y2="${y0.toFixed(1)}" stroke="#7eb8a0" stroke-dasharray="2 2" stroke-opacity="0.85"/>
           <rect x="${(c25X - 3.5).toFixed(1)}" y="${(y25 - 3.5).toFixed(1)}" width="7" height="7" transform="rotate(45 ${c25X.toFixed(1)} ${y25.toFixed(1)})" fill="#7eb8a0" stroke="#0b0b0c" stroke-width="1.4"/>
           <text x="${Math.min(W - 46, Math.max(padL + 46, c25X)).toFixed(1)}" y="${Math.max(padT + 10, y25 - 9).toFixed(1)}" fill="#7eb8a0" font-size="10.5" font-weight="700" text-anchor="middle" font-family="ui-monospace,monospace">소등 ${Calc.formatTime24(clear25.clearMin)}</text>`
        : "";

    // Seoul sunrise line if graph spans past next-morning sunrise
    const sun = Calc.seoulSunTimes(new Date());
    const nextSunriseAxis = (graphStartAxis < sun.sunriseMin ? 0 : 1440) + sun.sunriseMin;
    const sunH = (nextSunriseAxis - graphStartAxis) / 60;
    const sunMarker =
      sunH > 0.5 && sunH < dur - 0.5
        ? `<line x1="${xOf(sunH).toFixed(1)}" y1="${padT}" x2="${xOf(sunH).toFixed(1)}" y2="${y0.toFixed(1)}" stroke="rgba(223,165,84,0.34)" stroke-dasharray="4 3" stroke-width="1"/>
           <text x="${Math.min(W - 36, Math.max(padL + 36, xOf(sunH))).toFixed(1)}" y="${(y0 - 6).toFixed(1)}" fill="rgba(223,165,84,0.75)" font-size="9.5" text-anchor="middle" font-family="ui-monospace,monospace">일출 ${sun.sunriseStr}</text>`
        : "";

    const defaultHint =
      clear25.alreadyClear
        ? "이미 소등 표시선(25mg) 아래입니다 · 그래프를 문질러 시간별 확인"
        : `소등 표시선(25mg) 도달: ${clear25.dayPrefix}${Calc.formatTime24(clear25.clearMin)} · 그래프를 문질러 확인`;

    hostEl.innerHTML = `
      <div class="curve-toolbar">
        <div class="curve-readout" data-curve-readout>
          <span class="curve-readout-dot" data-curve-dot style="background:${strokeCol}"></span>
          <span class="curve-readout-txt" data-curve-txt>${esc(title ? `${title} · ` : "")}${esc(defaultHint)}</span>
        </div>
        ${
          showCompare
            ? `<button type="button" class="curve-ghost-btn${state.showGhostCurve ? " is-active" : ""}" data-toggle-ghost aria-pressed="${state.showGhostCurve ? "true" : "false"}">${esc(compareLabel)}</button>`
            : ""
        }
      </div>
      <div class="curve-svg-wrap">
        <svg class="decay-svg interactive-decay-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="시간별 체내 잔여 카페인 해독 곡선">
          <defs>
            <linearGradient id="${uid}-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="${strokeCol}" stop-opacity="0.28"/>
              <stop offset="70%" stop-color="${strokeCol}" stop-opacity="0.07"/>
              <stop offset="100%" stop-color="${strokeCol}" stop-opacity="0.0"/>
            </linearGradient>
          </defs>
          <rect x="${padL}" y="${padT}" width="${plotW}" height="${Math.max(0, y50 - padT).toFixed(1)}" fill="rgba(212,105,74,0.045)"/>
          <rect x="${padL}" y="${y50.toFixed(1)}" width="${plotW}" height="${Math.max(0, y25 - y50).toFixed(1)}" fill="rgba(223,165,84,0.04)"/>
          <rect x="${padL}" y="${y25.toFixed(1)}" width="${plotW}" height="${Math.max(0, y0 - y25).toFixed(1)}" fill="rgba(126,184,160,0.055)"/>
          ${xTicks}
          ${yPeakLabel}
          <line x1="${padL}" y1="${y50.toFixed(1)}" x2="${W - padR}" y2="${y50.toFixed(1)}" stroke="#d4694a" stroke-dasharray="2 3" stroke-opacity="0.58"/>
          <text x="${padL - 7}" y="${(y50 + 3.5).toFixed(1)}" fill="#d4694a" font-size="10.5" text-anchor="end" font-family="ui-monospace,monospace">50mg</text>
          <line x1="${padL}" y1="${y25.toFixed(1)}" x2="${W - padR}" y2="${y25.toFixed(1)}" stroke="#7eb8a0" stroke-dasharray="2 3" stroke-opacity="0.68"/>
          <text x="${padL - 7}" y="${(y25 + 3.5).toFixed(1)}" fill="#7eb8a0" font-size="10.5" text-anchor="end" font-family="ui-monospace,monospace">25mg</text>
          <line x1="${padL}" y1="${y0.toFixed(1)}" x2="${W - padR}" y2="${y0.toFixed(1)}" stroke="rgba(242,237,228,0.16)"/>
          ${sunMarker}
          <path d="${areaD}" fill="url(#${uid}-fill)"/>
          ${ghostPathD ? `<path d="${ghostPathD}" fill="none" stroke="rgba(242,237,228,0.42)" stroke-width="1.5" stroke-dasharray="4 4" stroke-linejoin="round"/>` : ""}
          <path d="${pathD}" fill="none" stroke="${strokeCol}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
          ${spikePins}
          ${c50Marker}
          ${c25Marker}
          ${bedMarker}
          <g class="curve-crosshair" data-crosshair style="display:none">
            <line data-ch-line x1="0" y1="${padT}" x2="0" y2="${y0.toFixed(1)}" stroke="#f2ede4" stroke-width="1" stroke-opacity="0.65"/>
            <circle data-ch-halo cx="0" cy="0" r="8" fill="${strokeCol}" fill-opacity="0.24"/>
            <circle data-ch-dot cx="0" cy="0" r="4.2" fill="#f2ede4" stroke="#0b0b0c" stroke-width="1.8"/>
          </g>
        </svg>
      </div>
      <div class="curve-legend">
        <span><i class="lg-swatch" style="background:${strokeCol}"></i>현재 반감기 ${hl}h</span>
        ${state.showGhostCurve ? `<span><i class="lg-swatch is-dash"></i>${esc(compareLabel)}</span>` : ""}
        <span><i class="lg-swatch" style="background:#dfa554"></i>섭취 시점 · 50mg</span>
        <span><i class="lg-swatch" style="background:#7eb8a0"></i>25mg 소등선</span>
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

  function pushHistoryForDrawerIfNeeded() {
    const dOpen = !document.getElementById("drawer-backdrop")?.hidden;
    const tOpen = !document.getElementById("tray-backdrop")?.hidden;
    const nOpen = !document.getElementById("nightstand-backdrop")?.hidden;
    const tpOpen = !document.getElementById("time-picker-backdrop")?.hidden;
    if (!dOpen && !tOpen && !nOpen && !tpOpen) {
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

    // Keep the answer card on the same drink as this panel, or its 마시기 would log another one
    const paperItem = state.activePaperItemIdx !== null ? getActivePaper()?.items[state.activePaperItemIdx] : null;
    if (state.noneSelected || !paperItem || paperItem.drink_id !== drinkId) {
      if (state.selectedDrinkId !== drinkId) state.sipPct = 100;
      state.activePaperItemIdx = null;
    }
    state.selectedDrinkId = drinkId;
    state.noneSelected = false;
    state.openDrinkId = drinkId;
    if (mode) {
      state.drawerMode = mode;
    } else if (state.tray.length === 0) {
      state.drawerMode = "plus";
    }
    const useTrayOnly = state.tray.length > 0 && state.drawerMode === "tray";
    const ev = evalDrink(drink);
    renderFadingPaper();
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
                    <div style="font-size:12px;color:#a8a39a">AI ${d.models_count}/6 언급 · 천연 무카페인 0mg</div>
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
    const activeRem = showMg(exactActiveRem);
    const todayTotal = useTrayOnly
      ? todayMg(now)
      : todayMg(now) + drink.caffeine_mg;
    const overLimit = todayTotal > limit;
    const activeStatus = overLimit ? "on" : Calc.lampStatus(exactActiveRem);
    const pctLimit = Math.round((todayTotal / limit) * 100);

    const cutoffPhrase = ev.cutoff.impossible
      ? "이미 기록한 잔만으로 25mg 표시선을 넘었습니다."
      : ev.cutoff.alwaysSafe
      ? "언제든 25mg 아래입니다."
      : state.tray.length > 0 && !useTrayOnly && activeStatus !== "off"
      ? "오늘 마신 것까지 더하면 이미 늦었습니다."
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

    const clear50 = clearAt(activeItems, Calc.CAUTION_MG, now);
    const clear25 = clearAt(activeItems, Calc.SAFE_MG, now);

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
                      <div style="font-size:12px;color:#a8a39a">AI ${d.models_count}/6 언급 · 원래 ${d.caffeine_mg}mg</div>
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
      ${state.aiSimActive ? "" : `<button type="button" class="primary-btn drawer-drink-btn" id="btn-add-tray">${drink.is_medicine ? "복용한 것으로 남기기" : "마시기"}</button>`}

      ${medNoticeHtml}
      ${aiMismatchHtml}
      ${alreadyDrankHtml}

      <div class="chart-card">
        <p class="chart-title">체내 잔여 카페인 해독 곡선 (반감기 ${hl}시간 · ${useTrayOnly ? `기록한 ${state.tray.length}건 기준` : "섭취할 경우 기준"})</p>
        <div id="drawer-curve-host"></div>
      </div>

      ${ratioHtml}

      <div class="action-row">
        ${ev.cutoff.alwaysSafe || ev.cutoff.impossible ? "" : `<button type="button" class="secondary-btn" id="btn-ics">마감 알람 (.ics)</button>`}
        <button type="button" class="secondary-btn" id="btn-share">공유하기</button>
      </div>

      ${swapHtml}

      <div>
        <p class="chart-title">GenRank.com AI 답변 언급 근거 (질문: ${esc(drink.primary_question)})</p>
        <p style="margin:0 0 8px;font-size:13px;color:#9ca6ba">
          AI ${drink.models_count}/6 언급 (${esc(drink.models_list.join(", ") || "관련 질문 참조")}) ·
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

    document.getElementById("btn-add-tray")?.addEventListener("click", () => {
      // The answer card and the lamp follow the drink that was just drunk
      state.activePaperItemIdx = null;
      state.selectedDrinkId = drink.id;
      state.noneSelected = false;
      state.sipPct = 100;
      addDrinkToTray(drink);
      state.justDrankKey = drankKey();
      refreshAll();
      renderAISwitchboard();
      closeDrinkDrawer();
      showToast(`내 현황에 ${state.tray.length}잔째로 담았습니다. ${Calc.formatTime24(state.bedtimeMin)}에 ${getTrayStats().bedRem}mg 남습니다.`);
    });

    document.getElementById("btn-ics")?.addEventListener("click", () => {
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

    mountInteractiveDecayChart(document.getElementById("drawer-curve-host"), {
      items: activeItems,
      startMin: startAxis,
      bedRem: activeRem,
      status: activeStatus,
      showCompare: true,
    });

    document.getElementById("drawer-backdrop").hidden = false;
    document.getElementById("drink-drawer")?.focus();
  }

  function closeDrinkDrawer(fromPopstate = false) {
    const bd = document.getElementById("drawer-backdrop");
    if (!bd || bd.hidden) return;
    bd.hidden = true;
    const openedId = state.openDrinkId;
    state.openDrinkId = null;
    if (!fromPopstate) popHistoryOnDrawerClose();
    // The shelf was redrawn meanwhile, so return the focus to the new copy of the card
    if (openedId && (document.activeElement === document.body || bd.contains(document.activeElement))) {
      document.querySelector(`[data-drink-id="${openedId}"]`)?.focus({ preventScroll: true });
    }
  }

  // previewSelected === true only from "상세 · 곡선" of a drink the visitor tapped (click events are ignored)
  function openTrayDrawer(previewSelected) {
    pushHistoryForDrawerIfNeeded();
    const hl = effectiveHL();
    const now = new Date();
    const hasLogs = state.tray.length > 0;
    const stageSnap = getStageSnapshot();
    const previewDrink =
      previewSelected === true && stageSnap && stageSnap.drink && stageSnap.drink.caffeine_mg > 0
        ? stageSnap.drink
        : null;

    // Nothing drunk: show an honest empty state instead of filling in a sample drink
    if (!hasLogs && !previewDrink) {
      const emptyBody = document.getElementById("tray-body");
      emptyBody.innerHTML = `
        <div class="curve-empty">
          <strong>오늘 마신 것이 없습니다.</strong>
          <p>음료를 눌러 '마시기'를 하면, 몸에 남은 카페인이 줄어드는 곡선과 불을 끌 수 있는 시각이 여기에 그려집니다.</p>
        </div>
        <div class="action-row curve-footer-actions">
          <button type="button" class="btn-solid" id="btn-curve-empty-close">음료 고르러 가기</button>
          <button type="button" class="btn-line" id="btn-curve-ai-sim">AI 추천 하루 예시 보기</button>
        </div>`;
      document.getElementById("btn-curve-empty-close")?.addEventListener("click", () => closeTrayDrawer());
      document.getElementById("btn-curve-ai-sim")?.addEventListener("click", () => {
        enterAISimulation();
        openTrayDrawer();
      });
      document.getElementById("tray-backdrop").hidden = false;
      document.getElementById("tray-drawer")?.focus();
      return;
    }

    let chartItems = state.tray.slice();
    let isPreviewMode = false;
    if (!hasLogs && previewDrink) {
      isPreviewMode = true;
      chartItems = [
        {
          id: previewDrink.id,
          brand: previewDrink.brand,
          menu: previewDrink.menu,
          mg: previewDrink.caffeine_mg,
          timeMin: Calc.normClockMin(state.drinkTimeMin),
        },
      ];
    }

    const limit = Calc.dailyLimitMg(state.profile, state.teenWeight);
    const totalMg = hasLogs ? todayMg(now) : previewDrink.caffeine_mg;
    const pct = Math.round((totalMg / limit) * 100);
    const pctBar = Math.min(100, pct);
    const fillCls = totalMg > limit ? "over" : totalMg >= limit * 0.75 ? "warn" : "";

    const startAxis = Calc.latestIntakeAxis(chartItems, state.drinkTimeMin);
    const st = hasLogs ? getTrayStats() : null;
    const nowRem = hasLogs
      ? st.nowRem
      : Math.round(Calc.remainingAtTime(chartItems, startAxis, hl));
    const bedRemExact = hasLogs
      ? Calc.totalRemainingAtBedtime(state.tray, state.bedtimeMin, hl, now)
      : Calc.totalRemainingAtBedtime(chartItems, state.bedtimeMin, hl);
    const bedRem = showMg(bedRemExact);
    const overLimit = totalMg > limit;
    const bedStatus = overLimit ? "on" : Calc.lampStatus(bedRemExact);
    const clear50 = hasLogs
      ? st.clear50
      : clearAt(chartItems, Calc.CAUTION_MG, now);
    const clear25 = hasLogs
      ? st.clear25
      : clearAt(chartItems, Calc.SAFE_MG, now);

    const clear50Txt = clear50.alreadyClear
      ? "이미 50mg 미만"
      : `${clear50.dayPrefix}${Calc.formatTime24(clear50.clearMin)}`;
    const clear25Txt = clear25.alreadyClear
      ? "이미 25mg 미만"
      : `${clear25.dayPrefix}${Calc.formatTime24(clear25.clearMin)}`;
    const hrsLeft25 = clear25.alreadyClear
      ? "거의 풀림"
      : ((m) => `${Math.floor(m / 60)}시간 ${m % 60}분 뒤`)(Math.ceil((clear25.clearEpochMs - now.getTime()) / 60000));
    const bedStatusWord = overLimit
      ? "1일 한도 초과"
      : bedStatus === "off"
      ? "괜찮음"
      : bedStatus === "dim"
      ? "주의"
      : "위험 (잠들기 어려울 수 있음)";

    const previewBanner = isPreviewMode
      ? `<div class="curve-preview-banner">
          <span>아직 마시지 않았습니다. <strong>${esc(previewDrink.brand)} (${previewDrink.caffeine_mg}mg)</strong>을 마시면 이렇게 됩니다.</span>
          <div class="curve-preview-btns">
            <button type="button" class="btn-solid curve-mini-cta" id="btn-curve-log-cur">마시기</button>
            <button type="button" class="btn-line curve-mini-cta" id="btn-curve-ai-sim">AI 추천 하루 예시 보기</button>
          </div>
        </div>`
      : "";

    const listHtml = !hasLogs
      ? ""
      : `<div class="curve-cups-section">
          <div class="curve-cups-head">
            <p class="inst-label">마신 잔별 취침 잔량 (${state.tray.length}잔)</p>
          </div>
          <div class="tray-list">
            ${state.tray
              .map((t, idx) => {
                const oneRem = Math.round(Calc.totalRemainingAtBedtime([t], state.bedtimeMin, hl, now));
                return `<div class="tray-row">
                  <div class="tray-row-info">
                    <strong>${esc(t.brand)} · ${esc(t.menu)}</strong>
                    <span>${esc(Calc.formatLoggedTime(t, now))} 섭취 · ${t.mg}mg → 취침 시 약 <b>${oneRem}mg</b> 남음</span>
                  </div>
                  <div class="tray-row-btns">
                    <button type="button" class="del-btn" data-shift-idx="${idx}" data-shift-delta="-30" aria-label="30분 앞당기기">−30분</button>
                    <button type="button" class="del-btn" data-shift-idx="${idx}" data-shift-delta="30" aria-label="30분 미루기">+30분</button>
                    <button type="button" class="del-btn" data-del-idx="${idx}">빼기</button>
                  </div>
                </div>`;
              })
              .join("")}
          </div>
        </div>`;

    const body = document.getElementById("tray-body");
    body.innerHTML = `
      ${previewBanner}

      <div class="curve-kpi-grid">
        <div class="curve-kpi-cell">
          <span class="sim-k">${isPreviewMode ? "마시면" : `오늘 마신 양 (${todayItems(now).length}잔)`}</span>
          <strong class="sim-v">${totalMg}mg</strong>
          <span class="sim-sub">식약처 기준 ${limit}mg의 ${pct}%${hasLogs && todayItems(now).length < state.tray.length ? ` · 어제 ${state.tray.length - todayItems(now).length}잔은 남은 양에만 더함` : ""}</span>
          <div class="meter-bar strip-meter"><div class="meter-fill ${fillCls}" style="width:${pctBar}%"></div></div>
        </div>
        <div class="curve-kpi-cell">
          <span class="sim-k">${Calc.formatTime24(state.bedtimeMin)} 취침 시 잔량</span>
          <strong class="sim-v ${bedStatus === "off" ? "v-sage" : bedStatus === "on" ? "v-terra" : ""}">${bedRem}mg · ${bedStatusWord}</strong>
          <span class="sim-sub">${bedRem >= 8 ? Calc.familiarEquivalent(bedRem) : "소등 기준(25mg) 아래"}</span>
        </div>
        <div class="curve-kpi-cell">
          <span class="sim-k">거의 풀리는 시각 (25mg 아래)</span>
          <strong class="sim-v ${clear25.alreadyClear ? "v-sage" : ""}">${clear25Txt}</strong>
          <span class="sim-sub">${clear25.alreadyClear ? "" : `${hrsLeft25} · `}50mg 아래: ${clear50.alreadyClear ? "이미 도달" : clear50Txt}</span>
        </div>
      </div>

      <div class="chart-card curve-hero-card">
        <div id="tray-curve-host"></div>
      </div>

      ${listHtml}

      <div class="action-row curve-footer-actions">
        <button type="button" class="btn-solid" id="btn-curve-nightstand">침실 시계 모드로 전환</button>
        <button type="button" class="btn-line" id="btn-curve-export-png">이미지로 저장</button>
        <button type="button" class="btn-line" id="btn-curve-edit-bed">잘 시각 바꾸기 (${Calc.formatTime24(state.bedtimeMin)})</button>
        ${hasLogs ? `<button type="button" class="btn-line" id="btn-clear-tray">기록 모두 비우기</button>` : ""}
      </div>
    `;

    mountInteractiveDecayChart(document.getElementById("tray-curve-host"), {
      items: chartItems,
      startMin: startAxis,
      bedRem: bedRemExact,
      status: bedStatus,
      title: isPreviewMode ? `${previewDrink.brand} 1잔` : `${cupsLabel(now)} 합산`,
      showCompare: true,
    });

    document.getElementById("btn-curve-log-cur")?.addEventListener("click", () => {
      if (!previewDrink) return;
      addDrinkToTray(previewDrink);
      refreshAll();
      openTrayDrawer();
      showToast(`${previewDrink.brand} (${previewDrink.caffeine_mg}mg)를 오늘 마신 것에 더했습니다.`);
    });

    document.getElementById("btn-curve-ai-sim")?.addEventListener("click", () => {
      enterAISimulation();
      openTrayDrawer();
    });

    document.getElementById("btn-curve-nightstand")?.addEventListener("click", () => {
      closeTrayDrawer(true);
      openNightstandMode();
    });

    document.getElementById("btn-curve-export-png")?.addEventListener("click", () => {
      try {
        const cv = document.createElement("canvas");
        cv.width = 1080;
        cv.height = 1350;
        const c = cv.getContext("2d");
        c.fillStyle = "#0f0e0d";
        c.fillRect(0, 0, cv.width, cv.height);
        // Warm lamp halo
        const grad = c.createRadialGradient(840, 260, 10, 840, 260, 420);
        grad.addColorStop(0, bedStatus === "off" ? "rgba(126,184,160,0.22)" : "rgba(223,165,84,0.34)");
        grad.addColorStop(1, "rgba(15,14,13,0)");
        c.fillStyle = grad;
        c.fillRect(0, 0, cv.width, cv.height);

        c.strokeStyle = "rgba(223,165,84,0.32)";
        c.lineWidth = 2;
        c.strokeRect(56, 56, cv.width - 112, cv.height - 112);

        c.fillStyle = "#dfa554";
        c.font = "600 26px ui-monospace, monospace";
        c.fillText(`불 꺼질 시간 · GENRANK.COM (${state.data?.meta?.week_start || ""})`, 96, 132);

        c.fillStyle = "#f2ede4";
        c.font = "700 58px serif";
        c.fillText(
          overLimit
            ? "하루 권고량을 넘었습니다"
            : bedStatus === "off"
            ? "오늘 밤 괜찮습니다 (25mg 미만)"
            : bedStatus === "dim"
            ? "오늘 밤 주의 구간 (25~50mg)"
            : "오늘 밤 위험 · 잠들기 어려울 수 있어요",
          96,
          232
        );

        c.fillStyle = bedStatus === "off" ? "#7eb8a0" : bedStatus === "dim" ? "#dfa554" : "#d4694a";
        c.font = "700 108px ui-monospace, monospace";
        c.fillText(`${bedRem}mg`, 96, 378);

        c.fillStyle = "#a8a39a";
        c.font = "500 32px sans-serif";
        c.fillText(`${Calc.formatTime24(state.bedtimeMin)} 취침 기준 잔량 · 반감기 ${effectiveHL()}h`, 96, 434);
        c.fillText(`25mg 아래 소등 예상: ${clear25Txt}`, 96, 486);

        c.strokeStyle = "rgba(242,237,228,0.14)";
        c.beginPath();
        c.moveTo(96, 540);
        c.lineTo(984, 540);
        c.stroke();

        c.fillStyle = "#dfa554";
        c.font = "600 26px ui-monospace, monospace";
        c.fillText(hasLogs ? `오늘 마신 기록 (${state.tray.length}잔 · 누적 ${totalMg}mg)` : "미리 본 음료", 96, 602);

        const rowsToDraw = hasLogs
          ? state.tray.slice(0, 6).map((t) => `${Calc.formatLoggedTime(t, now)}   ${t.brand} (${t.mg}mg)`)
          : [previewDrink ? `${Calc.formatTime24(state.drinkTimeMin)}   ${previewDrink.brand} (${previewDrink.caffeine_mg}mg)` : "기록 없음"];

        c.fillStyle = "#f2ede4";
        c.font = "500 34px sans-serif";
        rowsToDraw.forEach((line, i) => {
          c.fillText(line.slice(0, 38), 96, 672 + i * 66);
        });

        c.fillStyle = "#8e8980";
        c.font = "400 24px sans-serif";
        c.fillText("25mg 기준선(박카스 1병 미만)은 이해를 돕기 위한 어림이며 수면 보장이 아닙니다.", 96, 1210);
        c.fillText("출처: GenRank.com · 식약처 의약품안전나라 · 한국천문연구원", 96, 1252);

        const a = document.createElement("a");
        a.href = cv.toDataURL("image/png");
        a.download = "lights-out-card.png";
        a.click();
        showToast("공유용 요약 카드(PNG)를 저장했습니다.");
      } catch (_) {
        showToast("이미지 저장에 실패했습니다.");
      }
    });

    document.getElementById("btn-curve-edit-bed")?.addEventListener("click", () => {
      closeTrayDrawer(true);
      openTimePicker("bed");
    });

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
        refreshAll();
        openTrayDrawer();
      });
    });

    body.querySelectorAll("[data-del-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tray.splice(Number(btn.dataset.delIdx), 1);
        clearSelection();
        saveState();
        refreshAll();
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
        if (state.aiSimActive) {
          exitAISimulation();
          openTrayDrawer();
          return;
        }
        state.tray = [];
        clearSelection();
        saveState();
        refreshAll();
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

  /* ===== Minimal 60fps Draggable 24-Hour Clock Time Picker Modal (In-Place SVG Mutation) ===== */
  const BED_PRESETS_24H = [
    { label: "보통 23:30", min: 23 * 60 + 30 },
    { label: "야행성 02:00", min: 2 * 60 },
    { label: "교대 08:00", min: 8 * 60 },
    { label: "낮잠 14:30", min: 14 * 60 + 30 },
  ];

  const DRINK_PRESETS_24H = [
    { label: "지금", min: "now" },
    { label: "점심 13:00", min: 13 * 60 },
    { label: "오후 16:00", min: 16 * 60 },
    { label: "밤 22:30", min: 22 * 60 + 30 },
  ];

  let tpDialMounted = false;
  let tpDragging = false;

  function applyTimePickerValue(mode, newClockMin, isDragMove = false) {
    const norm = Calc.normClockMin(newClockMin);
    resetInspectTime();
    if (mode === "bed") {
      state.bedtimeMin = norm;
      if (!isDragMove) saveState();
    } else {
      state.drinkTimeMin = norm;
      state.sipPct = 100;
    }
    syncControls();
    renderFadingPaper();
    renderStageAndClock(false, false);
    if (!isDragMove) {
      renderMyStatusStrip();
      renderShelf();
    }
    renderTimePickerModal();
  }

  function ensureTimePickerDial() {
    const dialWrap = document.getElementById("tp-dial-wrap");
    if (!dialWrap || tpDialMounted) return;
    tpDialMounted = true;

    const cx = 130;
    const cy = 130;
    const r = 98;
    const toRad = (min) => ((min / 1440) * 360 - 90) * (Math.PI / 180);
    const pt = (min, rad = r) => [cx + rad * Math.cos(toRad(min)), cy + rad * Math.sin(toRad(min))];

    let ticks = "";
    for (let hr = 0; hr < 24; hr++) {
      const major = hr % 3 === 0;
      const [x1, y1] = pt(hr * 60, r - (major ? 10 : 5));
      const [x2, y2] = pt(hr * 60, r + 2);
      ticks += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${major ? "rgba(242,237,228,0.48)" : "rgba(242,237,228,0.16)"}" stroke-width="${major ? 1.5 : 1}"/>`;
      if (major) {
        const [lx, ly] = pt(hr * 60, r - 23);
        ticks += `<text x="${lx.toFixed(1)}" y="${(ly + 3.5).toFixed(1)}" fill="#8e8980" font-size="11" text-anchor="middle" font-family="ui-monospace,monospace">${String(hr).padStart(2, "0")}</text>`;
      }
    }

    dialWrap.innerHTML = `<svg id="tp-dial-svg" class="tp-dial-svg" viewBox="0 0 260 260" role="slider" aria-label="드래그 가능한 24시간 시계" aria-valuemin="0" aria-valuemax="1435" aria-valuenow="1410">
      <circle cx="${cx}" cy="${cy}" r="${r + 12}" fill="#0c0c0f" stroke="rgba(242,237,228,0.08)" stroke-width="1"/>
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(242,237,228,0.11)" stroke-width="14"/>
      ${ticks}
      <path id="tp-arc-path" d="" fill="none" stroke="rgba(223,165,84,0.58)" stroke-width="10" stroke-linecap="round"/>
      <line id="tp-hand-line" x1="${cx}" y1="${cy}" x2="${cx}" y2="${cy - r}" stroke="#dfa554" stroke-width="2.4" stroke-linecap="round"/>
      <circle cx="${cx}" cy="${cy}" r="4.5" fill="#dfa554" stroke="#0c0c0f" stroke-width="1.5"/>
      <circle id="tp-inactive-knob" cx="${cx}" cy="${cy - r}" r="6.5" fill="#0f0e0d" stroke="rgba(242,237,228,0.72)" stroke-width="2"/>
      <circle id="tp-active-halo" cx="${cx}" cy="${cy - r}" r="18" fill="rgba(223,165,84,0.22)"/>
      <circle id="tp-active-knob" cx="${cx}" cy="${cy - r}" r="9.5" fill="#dfa554" stroke="#0b0b0c" stroke-width="2.5"/>
      <rect x="${cx - 56}" y="${cy + 14}" width="112" height="44" rx="4" fill="rgba(12,12,15,0.82)"/>
      <text id="tp-center-label" x="${cx}" y="${cy + 29}" fill="#a8a39a" font-size="10.5" text-anchor="middle">잘 시각 · 오후</text>
      <text id="tp-center-time" x="${cx}" y="${cy + 50}" fill="#f2ede4" font-size="22" font-weight="700" text-anchor="middle" font-family="ui-monospace,monospace">23:30</text>
      <text id="tp-center-gap" x="${cx}" y="${cy - 18}" fill="#dfa554" font-size="10.5" font-weight="600" text-anchor="middle">취침까지 1시간</text>
    </svg>`;

    const dialSvg = document.getElementById("tp-dial-svg");
    if (!dialSvg) return;

    const updateFromClientXY = (clientX, clientY, isMove) => {
      const rect = dialSvg.getBoundingClientRect();
      if (rect.width <= 0) return;
      const px = clientX - (rect.left + rect.width / 2);
      const py = clientY - (rect.top + rect.height / 2);
      let deg = (Math.atan2(py, px) * 180) / Math.PI + 90;
      if (deg < 0) deg += 360;
      // Smooth 5-minute snap across full 24 hours
      const snappedMin = (Math.round(((deg / 360) * 1440) / 5) * 5) % 1440;
      applyTimePickerValue(state.timePickerMode, snappedMin, isMove);
    };

    dialSvg.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      tpDragging = true;
      dialSvg.classList.add("is-dragging");
      try {
        dialSvg.setPointerCapture(e.pointerId);
      } catch (_) {}
      updateFromClientXY(e.clientX, e.clientY, true);
    });

    const onMove = (e) => {
      if (!tpDragging) return;
      e.preventDefault();
      updateFromClientXY(e.clientX, e.clientY, true);
    };

    const onUp = () => {
      if (!tpDragging) return;
      tpDragging = false;
      dialSvg.classList.remove("is-dragging");
      if (state.timePickerMode === "bed") saveState();
      renderMyStatusStrip();
      renderShelf();
    };

    dialSvg.addEventListener("pointermove", onMove);
    dialSvg.addEventListener("pointerup", onUp);
    dialSvg.addEventListener("pointercancel", onUp);
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
  }

  function renderTimePickerModal() {
    ensureTimePickerDial();
    const mode = state.timePickerMode;
    const drinkC = Calc.normClockMin(state.drinkTimeMin);
    const bedC = Calc.normClockMin(state.bedtimeMin);
    const activeC = mode === "bed" ? bedC : drinkC;

    const titleEl = document.getElementById("tp-title");
    if (titleEl) titleEl.textContent = mode === "bed" ? "잘 시각 설정 (24시간)" : "마시는 시각 설정 (24시간)";

    const tabD = document.getElementById("tp-tab-drink");
    const tabB = document.getElementById("tp-tab-bed");
    const tabDVal = document.getElementById("tp-tab-drink-val");
    const tabBVal = document.getElementById("tp-tab-bed-val");
    if (tabDVal) tabDVal.textContent = Calc.formatTime24(drinkC);
    if (tabBVal) tabBVal.textContent = Calc.formatTime24(bedC);
    if (tabD) {
      tabD.classList.toggle("is-active", mode === "drink");
      tabD.setAttribute("aria-selected", mode === "drink" ? "true" : "false");
    }
    if (tabB) {
      tabB.classList.toggle("is-active", mode === "bed");
      tabB.setAttribute("aria-selected", mode === "bed" ? "true" : "false");
    }

    const liveClockEl = document.getElementById("tp-live-clock");
    if (liveClockEl) liveClockEl.textContent = Calc.formatTime24(activeC);

    // Mutate persistent SVG dial attributes in-place (0 DOM teardown -> silky 60fps drag!)
    const cx = 130;
    const cy = 130;
    const r = 98;
    const toRad = (min) => ((min / 1440) * 360 - 90) * (Math.PI / 180);
    const pt = (min, rad = r) => [cx + rad * Math.cos(toRad(min)), cy + rad * Math.sin(toRad(min))];

    const { pastBedtime, diffMins } = Calc.hoursToBedtime(drinkC, bedC);
    const spanMin = pastBedtime ? 0 : Math.min(1430, diffMins);
    const arcEl = document.getElementById("tp-arc-path");
    if (arcEl) {
      if (spanMin > 0) {
        const [sx, sy] = pt(drinkC);
        const [ex, ey] = pt(bedC);
        const largeArc = spanMin > 720 ? 1 : 0;
        arcEl.setAttribute("d", `M ${sx.toFixed(1)} ${sy.toFixed(1)} A ${r} ${r} 0 ${largeArc} 1 ${ex.toFixed(1)} ${ey.toFixed(1)}`);
      } else {
        arcEl.setAttribute("d", "");
      }
    }

    const [dx, dy] = pt(drinkC);
    const [bx, by] = pt(bedC);
    const [ax, ay] = mode === "bed" ? [bx, by] : [dx, dy];
    const [ix, iy] = mode === "bed" ? [dx, dy] : [bx, by];
    const [hx, hy] = pt(activeC, r - 11);

    const handEl = document.getElementById("tp-hand-line");
    const inKnob = document.getElementById("tp-inactive-knob");
    const actHalo = document.getElementById("tp-active-halo");
    const actKnob = document.getElementById("tp-active-knob");
    const dialSvg = document.getElementById("tp-dial-svg");
    if (handEl) {
      handEl.setAttribute("x2", hx.toFixed(1));
      handEl.setAttribute("y2", hy.toFixed(1));
    }
    if (inKnob) {
      inKnob.setAttribute("cx", ix.toFixed(1));
      inKnob.setAttribute("cy", iy.toFixed(1));
    }
    if (actHalo) {
      actHalo.setAttribute("cx", ax.toFixed(1));
      actHalo.setAttribute("cy", ay.toFixed(1));
    }
    if (actKnob) {
      actKnob.setAttribute("cx", ax.toFixed(1));
      actKnob.setAttribute("cy", ay.toFixed(1));
    }
    if (dialSvg) {
      dialSvg.setAttribute("aria-valuenow", String(activeC));
    }

    const periodKo = activeC >= 720 ? "오후" : "오전";
    const cLbl = document.getElementById("tp-center-label");
    const cTime = document.getElementById("tp-center-time");
    const cGap = document.getElementById("tp-center-gap");
    if (cLbl) cLbl.textContent = `${mode === "bed" ? "잘 시각" : "마시는 시각"} · ${periodKo}`;
    if (cTime) cTime.textContent = Calc.formatTime24(activeC);
    if (cGap) {
      cGap.textContent = Calc.formatGapKo(drinkC, bedC);
      cGap.setAttribute("fill", pastBedtime ? "#d4694a" : "#dfa554");
    }

    // Minimal 4 quiet presets
    const preRow = document.getElementById("tp-presets-row");
    const presets = mode === "bed" ? BED_PRESETS_24H : DRINK_PRESETS_24H;
    if (preRow) {
      preRow.innerHTML = presets
        .map((p) => {
          const targetM = p.min === "now" ? Calc.normClockMin(getDefaultDrinkMin()) : p.min;
          const isAct = Math.abs(activeC - targetM) <= 5;
          return `<button type="button" class="tp-preset-btn${isAct ? " is-active" : ""}" data-tp-preset="${p.min}">${esc(p.label)}</button>`;
        })
        .join("");
      preRow.querySelectorAll("[data-tp-preset]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const raw = btn.dataset.tpPreset;
          const val = raw === "now" ? Calc.normClockMin(getDefaultDrinkMin()) : Number(raw);
          playSwitchClick(mode === "bed");
          applyTimePickerValue(mode, val, false);
        });
      });
    }
  }

  function openTimePicker(mode = "bed") {
    pushHistoryForDrawerIfNeeded();
    state.timePickerMode = mode === "drink" ? "drink" : "bed";
    renderTimePickerModal();
    document.getElementById("time-picker-backdrop").hidden = false;
    document.getElementById("time-picker-modal")?.focus();
  }

  function closeTimePicker(fromPopstate = false) {
    const bd = document.getElementById("time-picker-backdrop");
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
      return { items, label: `오늘 마신 것 ${items.length}잔 · 실시간으로 줄어드는 중 (반감기 ${hl}h)` };
    }
    const snap = getStageSnapshot();
    const cur = snap ? snap.effectiveDrink : getActiveStageItem();
    if (cur && cur.caffeine_mg !== null && cur.caffeine_mg > 0) {
      const item = { mg: cur.caffeine_mg, timeMin: Calc.normClockMin(state.drinkTimeMin) };
      item.loggedAtMs = Calc.drinkEpochMs(item.timeMin, state.bedtimeMin, now);
      return {
        items: [item],
        label: `선택 기준: ${Calc.formatTime24(state.drinkTimeMin)} ${cur.brand} (${cur.caffeine_mg}mg · 반감기 ${hl}h)`,
      };
    }
    return { items: [], label: `음료를 마시면 불이 꺼질 시각까지 세어 줍니다 (반감기 ${hl}h)` };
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

    // Compute exact floating-point remaining mg at this exact second (NEVER count unconsumed future drinks as in-body!)
    const nowMs = now.getTime();
    let rem = 0;
    const futureItems = [];
    for (const it of items) {
      const ep = Calc.itemEpochMs(it, now);
      const elapsedH = (nowMs - ep) / 3600000;
      if (elapsedH >= -1 / 60) {
        rem += Calc.remainingMg(it.mg, Math.max(0, elapsedH), hl);
      } else {
        futureItems.push({ it, ep });
      }
    }

    if (rem === 0 && futureItems.length > 0) {
      const firstF = futureItems[0];
      const fDate = new Date(firstF.ep);
      const fTime = `${String(fDate.getHours()).padStart(2, "0")}:${String(fDate.getMinutes()).padStart(2, "0")}`;
      const fDose = futureItems.reduce((a, b) => a + b.it.mg, 0);
      const hrsToClear = fDose >= Calc.SAFE_MG ? hl * Math.log2(fDose / Calc.SAFE_MG) : 0;
      const clearDate = new Date(firstF.ep + Math.ceil(hrsToClear * 60) * 60000);
      const cH = String(clearDate.getHours()).padStart(2, "0");
      const cM = String(clearDate.getMinutes()).padStart(2, "0");
      const nextDayTag = clearDate.getDate() !== now.getDate() ? "내일 " : "";
      const stLine =
        hrsToClear > 0
          ? `${fTime} 섭취 예정 (${fDose}mg) · 마시면 ${nextDayTag}${cH}:${cM}에 25mg 미만`
          : `${fTime} 섭취 예정 (${fDose}mg) · 25mg 미만`;
      paintNightstandFrame(
        0,
        `${hh}:${mm}:${ss}`,
        stLine,
        `${label} · 아직 섭취 전 시각입니다. ‘3초 소등 미리보기’로 확인해 보세요.`,
        true
      );
      return;
    }

    const isOff = rem < Calc.SAFE_MG;
    let stLine = "";
    if (isOff) {
      stLine = items.length ? "소등 완료 · 25mg 표시선 아래 도달" : "오늘 마신 것이 없습니다 · 불을 꺼도 됩니다";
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
    attachScrollSafeRange(document.getElementById("drink-range"), (val) => {
      resetInspectTime();
      state.drinkTimeMin = Calc.normClockMin(val);
      state.sipPct = 100;
      refreshAll();
    });

    document.getElementById("btn-drink-now")?.addEventListener("click", () => {
      resetInspectTime();
      state.drinkTimeMin = Calc.normClockMin(getDefaultDrinkMin());
      state.sipPct = 100;
      playSwitchClick(false);
      refreshAll();
    });

    document.getElementById("btn-drink-night")?.addEventListener("click", () => {
      resetInspectTime();
      state.drinkTimeMin = 22 * 60 + 30;
      state.sipPct = 100;
      playSwitchClick(false);
      refreshAll();
    });

    document.getElementById("btn-edit-drink-time")?.addEventListener("click", () => openTimePicker("drink"));
    document.getElementById("btn-edit-bed-time")?.addEventListener("click", () => openTimePicker("bed"));
    document.getElementById("btn-hero-curve")?.addEventListener("click", openTrayDrawer);

    document.querySelectorAll("[data-tp-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.timePickerMode = btn.dataset.tpMode === "drink" ? "drink" : "bed";
        renderTimePickerModal();
      });
    });

    document.querySelectorAll("[data-tp-period]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cur = Calc.normClockMin(state.timePickerMode === "bed" ? state.bedtimeMin : state.drinkTimeMin);
        const isPM = cur >= 720;
        const wantPM = btn.dataset.tpPeriod === "pm";
        if (isPM !== wantPM) {
          applyTimePickerValue(state.timePickerMode, (cur + 720) % 1440);
        }
      });
    });

    document.querySelectorAll("[data-tp-step]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const delta = Number(btn.dataset.tpStep);
        const cur = Calc.normClockMin(state.timePickerMode === "bed" ? state.bedtimeMin : state.drinkTimeMin);
        playSwitchClick(state.timePickerMode === "bed");
        applyTimePickerValue(state.timePickerMode, (cur + delta + 1440) % 1440);
      });
    });

    document.getElementById("tp-close")?.addEventListener("click", () => closeTimePicker(false));
    document.getElementById("time-picker-backdrop")?.addEventListener("click", (e) => {
      if (e.target.id === "time-picker-backdrop") closeTimePicker(false);
    });

    attachScrollSafeRange(document.getElementById("sip-range"), (val) => {
      resetInspectTime();
      const prevStatus = getStageSnapshot()?.inspectStatus;
      const sipVol = getActiveStageItem()?.volume_ml || 250;
      state.sipPct = (Math.max(10, Math.min(sipVol, val)) / sipVol) * 100;
      renderFadingPaper();
      renderStageAndClock();
      const nextStatus = getStageSnapshot()?.inspectStatus;
      if (prevStatus && nextStatus && prevStatus !== "off" && nextStatus === "off") {
        playSwitchClick(true);
      }
    });

    document.querySelectorAll("[data-paper-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextTab = btn.dataset.paperTab;
        if (!nextTab || nextTab === state.paperTab) return;
        resetInspectTime();
        state.paperTab = nextTab;
        state.paperIdx = 0;
        state.activePaperItemIdx = null;
        state.noneSelected = true;
        state.justDrankKey = null;
        state.sipPct = 100;
        playSwitchClick(false);
        renderFadingPaper();
        renderStageAndClock();
        renderShelf();
      });
    });

    document.getElementById("btn-next-paper")?.addEventListener("click", () => {
      const papers = getTabPapers();
      if (papers.length <= 1) return;
      resetInspectTime();
      state.paperIdx = (state.paperIdx + 1) % papers.length;
      state.activePaperItemIdx = null;
      state.noneSelected = true;
      state.sipPct = 100;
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
        refreshAll();
      });
    });

    document.querySelectorAll("[data-now]").forEach((btn) => {
      btn.addEventListener("click", () => {
        resetInspectTime();
        state.drinkTimeMin = btn.dataset.now === "now" ? getDefaultDrinkMin() : Number(btn.dataset.now);
        state.sipPct = 100;
        playSwitchClick(false);
        refreshAll();
      });
    });

    document.querySelectorAll("[data-bed-step]").forEach((btn) => {
      btn.addEventListener("click", () => {
        resetInspectTime();
        const delta = Number(btn.dataset.bedStep);
        state.bedtimeMin = Math.max(1260, Math.min(1620, state.bedtimeMin + delta));
        playSwitchClick(true);
        saveState();
        refreshAll();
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
        refreshAll();
      });
    });

    document.querySelectorAll("[data-hl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        resetInspectTime();
        state.halfLife = Number(btn.dataset.hl);
        saveState();
        refreshAll();
      });
    });

    document.querySelectorAll("[data-prof]").forEach((btn) => {
      btn.addEventListener("click", () => {
        resetInspectTime();
        state.profile = btn.dataset.prof;
        saveState();
        refreshAll();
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
          refreshAll();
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
    document.querySelectorAll("[data-proxy-click]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetId = btn.dataset.proxyClick;
        document.getElementById(targetId)?.click();
      });
    });
    document.getElementById("btn-nightstand-mode")?.addEventListener("click", () => {
      stopTimePlayback();
      openNightstandMode();
    });
    document.getElementById("btn-stage-detail")?.addEventListener("click", () => {
      stopTimePlayback();
      const s = getStageSnapshot();
      if (s && s.drink && (s.drink.isNone || (s.drink.isPaper && !s.drink.linkedDrink))) {
        openTrayDrawer(true);
        return;
      }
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
        state.activePaperItemIdx = null;
        state.selectedDrinkId = id;
        state.noneSelected = false;
        playSwitchClick(false);
        saveState();
        renderFadingPaper();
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
      if (e.key === "Tab") {
        // Keep Tab inside the open panel
        const box = ["drawer-backdrop", "tray-backdrop", "time-picker-backdrop", "nightstand-backdrop"]
          .map((id) => document.getElementById(id))
          .find((el) => el && !el.hidden);
        if (!box) return;
        const f = [...box.querySelectorAll("button, a[href], input, [tabindex='0']")].filter((el) => !el.disabled && el.getClientRects().length > 0);
        if (f.length === 0) return;
        const at = f.indexOf(document.activeElement);
        if (e.shiftKey ? at <= 0 : at === f.length - 1 || !box.contains(document.activeElement)) {
          e.preventDefault();
          f[e.shiftKey ? f.length - 1 : 0].focus();
        }
      }
      if (e.key === "Escape") {
        closeDrinkDrawer(false);
        closeTrayDrawer(false);
        closeTimePicker(false);
        closeNightstandMode(false);
      }
    });

    window.addEventListener("popstate", () => {
      const dOpen = !document.getElementById("drawer-backdrop")?.hidden;
      const tOpen = !document.getElementById("tray-backdrop")?.hidden;
      const nOpen = !document.getElementById("nightstand-backdrop")?.hidden;
      const tpOpen = !document.getElementById("time-picker-backdrop")?.hidden;
      if (dOpen || tOpen || nOpen || tpOpen) {
        pushedDrawerHistory = false;
        closeDrinkDrawer(true);
        closeTrayDrawer(true);
        closeTimePicker(true);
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
      followNow();
      syncControls();
      renderMyStatusStrip();
    }, 60000);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && state.data) followNow();
    });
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
    const heroBanner = document.getElementById("hero-status-banner");
    if (UI) UI.showLoadingState(heroBanner);

    const slowTimer = setTimeout(() => {
      if (!state.data && UI) {
        UI.showSlowLoadingState(heroBanner);
      }
    }, 800);

    try {
      const resp = await fetch("./data.json", { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      state.data = await resp.json();
      clearTimeout(slowTimer);
      if (UI) UI.clearStatusBanner(heroBanner);
      else if (heroBanner) heroBanner.hidden = true;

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
          // Honest real current clock time on landing (never fake 22:30 at lunchtime!)
          state.drinkTimeMin = Calc.normClockMin(getDefaultDrinkMin());
          lastDefaultMin = state.drinkTimeMin;
          // Nothing drunk yet: do not pretend the visitor already picked a can
          state.activePaperItemIdx = null;
          state.noneSelected = true;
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
      const errMsg = err && err.message ? err.message : "네트워크 오류";
      if (stage) {
        stage.setState({
          remMg: 0,
          status: "dim",
          unknownMg: false,
          overLimit: false,
          peakMg: 150,
          clockStr: "--:--",
          dayNote: "대기",
          offsetMin: 0,
          hudLabel: "데이터 오류 · 상단에서 다시 불러와 주세요",
          dawnLabel: "",
          nightstand: [],
          snap: true,
        });
      }
      if (UI) {
        UI.showApiErrorState(heroBanner, errMsg, loadData);
      } else if (heroBanner) {
        heroBanner.hidden = false;
        heroBanner.textContent = "데이터를 불러오지 못했습니다.";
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
