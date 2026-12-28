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
    return Math.max(360, Math.min(1560, axis));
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
    try {
      // Never overwrite user's real saved tray while viewing the temporary AI simulation!
      const trayToSave = state.aiSimActive ? state.savedUserTray || [] : state.tray;
      const drinkToSave = state.aiSimActive ? state.savedSelectedDrinkId || state.selectedDrinkId : state.selectedDrinkId;
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          bedtimeMin: state.bedtimeMin,
          halfLife: state.halfLife,
          profile: state.profile,
          teenWeight: state.teenWeight,
          selectedDrinkId: drinkToSave,
          tray: trayToSave,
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
        volume_ml: pi.volume_ml || (pi.mg > 0 ? (linked ? linked.volume_ml : 250) : null),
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
    if (!cutoffInfo || cutoffInfo.alwaysSafe) return "언제든 가능";
    if (cutoffInfo.impossible) return "마감 지남";
    const floored = Math.floor(cutoffInfo.cutoffMin / 10) * 10;
    const tStr = Calc.formatTime24(floored);
    if (cutoffInfo.daysBefore >= 2) return `${cutoffInfo.daysBefore}일 전 ${tStr} 마감`;
    if (cutoffInfo.daysBefore === 1) return `전날 ${tStr} 마감`;
    return `${tStr} 마감 지남`;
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

    // Avoid double-counting if selected drink (full or partial cup) is already logged in tray at the same time
    const alreadyInTray = state.tray.some(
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

    // Consistent 24-hour day labels relative to drink time -> bedtime
    const { pastBedtime: hbPast, diffMins: hbDiff } = Calc.hoursToBedtime(state.drinkTimeMin, state.bedtimeMin);
    const bedAxisBase = hbPast
      ? Calc.bedtimeAxisFor(state.bedtimeMin)
      : Calc.toNightAxis(state.drinkTimeMin) + hbDiff;
    const inspectAxis = bedAxisBase + state.inspectOffsetMin;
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
    const isFadedPaperAtBed =
      active.isPaper &&
      state.inspectOffsetMin === 0 &&
      active.caffeine_mg > 0 &&
      (ev.pastBedtime || inspectRemExact >= Calc.SAFE_MG);
    const inspectStatus = unknownOnly
      ? "dim"
      : inspectOverLimit || isFadedPaperAtBed
      ? "on"
      : Calc.lampStatus(inspectRemExact);

    // Dynamic max clock offset: always extends past actual <25mg lights-out time (up to +48h)
    let maxOffsetMin = 720;
    if (!unknownOnly && ev.exactTotalRem >= Calc.SAFE_MG) {
      const startAxisForCap = Calc.latestIntakeAxis(stageCalcItems, state.drinkTimeMin);
      const clearForCap = Calc.actualClearTime(stageCalcItems, startAxisForCap, hl, Calc.SAFE_MG);
      if (!clearForCap.alreadyClear) {
        const clearAxis = startAxisForCap + Math.ceil(clearForCap.hoursFromRef * 60);
        const neededMin = Math.ceil((clearAxis - bedAxisBase) / 60) * 60 + 60;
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

    if (qEl) qEl.textContent = "AI 실제 추천 답안 · 시각을 밀면 늦은 음료가 지워집니다";
    if (hEl) hEl.textContent = `“${paper.question}”`;
    if (mEl) mEl.textContent = `${paper.model_label}의 답 (${paper.week_start} 주)`;
    if (linkEl) linkEl.href = paper.genrank_url;
    if (basisEl) {
      basisEl.textContent = `${bedStr} 잔량 25mg(박카스 1병 미만) 넘으면 지워짐 · 반감기 ${hl}h (수면 보장 아님)`;
    }
    const totalPapers = (state.data.fading_papers || []).length;
    if (nextBtn) {
      nextBtn.textContent = `다른 AI의 답 ${(state.paperIdx % totalPapers) + 1}/${totalPapers}`;
      nextBtn.hidden = totalPapers <= 1;
    }

    // Clean, airy 1-line AI recommendation items (zero cramped wall of text!)
    listEl.innerHTML = paper.items
      .map((it, idx) => {
        const remOnly = Calc.remainingMg(it.mg, hours, hl);
        const isLate = it.mg > 0 && (pastBedtime || remOnly >= Calc.SAFE_MG);
        const cut = Calc.latestCutoffTime(it.mg, state.bedtimeMin, hl, Calc.SAFE_MG, 0);
        const isSelected = state.activePaperItemIdx === idx;
        const cutFloor = Math.floor(cut.cutoffMin / 10) * 10;
        const cutStr = Calc.formatTime24(cutFloor);
        const metaTxt = isLate
          ? `${cutStr} 마감`
          : it.mg === 0
          ? "0mg · 가능"
          : `${cutStr}까지`;
        return `<button type="button" class="paper-row${isLate ? " is-faded" : " is-safe"}${isSelected ? " is-selected" : ""}" data-paper-idx="${idx}">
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

    // Update Verdict + Immediate 2-Button Next Actions + Sip Cutoff Drag Bar inside the paper
    const s = getStageSnapshot();
    const verdictEl = document.getElementById("paper-verdict-text");
    const nextActEl = document.getElementById("verdict-next-actions");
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

    // Find surviving safe item in current AI answer (prefer 0mg, else any <25mg item)
    const zeroIdx = paper.items.findIndex((it) => it.mg === 0);
    const safePaperIdx =
      zeroIdx >= 0
        ? zeroIdx
        : paper.items.findIndex((it) => !pastBedtime && Calc.remainingMg(it.mg, hours, hl) < Calc.SAFE_MG);
    const safePaperItem = safePaperIdx >= 0 ? paper.items[safePaperIdx] : null;
    const shortSafeName = safePaperItem
      ? safePaperItem.name.replace(/^(광동|동아제약|롯데칠성|동서식품|이마트24)\s+/, "")
      : "0mg 음료";

    const bindSwapToSafe = () => {
      document.getElementById("btn-act-swap-safe")?.addEventListener("click", () => {
        if (safePaperIdx < 0 || !safePaperItem) return;
        resetInspectTime();
        state.activePaperItemIdx = safePaperIdx;
        state.sipPct = 100;
        if (safePaperItem.drink_id) state.selectedDrinkId = safePaperItem.drink_id;
        playSwitchClick(true);
        renderFadingPaper();
        renderStageAndClock();
        renderShelf();
        showToast(`${safePaperItem.name}(${safePaperItem.mg}mg)으로 바꿔 침실 불을 껐습니다.`);
      });
    };

    const bindLogCurrentChoice = (doseMg, menuText, toastMsg) => {
      document.getElementById("btn-act-log-choice")?.addEventListener("click", () => {
        addDrinkToTray({
          id: active.id,
          brand: active.brand,
          menu: menuText,
          caffeine_mg: doseMg,
          container: active.container,
          is_medicine: !!active.is_medicine,
        });
        state.sipPct = 100;
        syncControls();
        renderFadingPaper();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
        showToast(toastMsg);
      });
    };

    if (pastBedtime) {
      verdictEl.textContent = `${drinkClock} — 설정한 잘 시각(${bedStr})이 지났습니다.`;
      sipBox.hidden = true;
      if (nextActEl) {
        nextActEl.innerHTML =
          (safePaperItem && state.activePaperItemIdx !== safePaperIdx
            ? `<button type="button" class="verdict-act-btn is-primary" id="btn-act-swap-safe">${esc(shortSafeName)}(0mg) 선택</button>`
            : "") +
          `<button type="button" class="verdict-act-btn" id="btn-act-open-curve">내 해독 곡선 열기</button>`;
        bindSwapToSafe();
        document.getElementById("btn-act-open-curve")?.addEventListener("click", openTrayDrawer);
      }
      return;
    }

    if (s.unknownOnly) {
      verdictEl.textContent = `${active.brand}: 공식 카페인 mg이 공개되지 않은 찻잎·마테 원료입니다.`;
      sipBox.hidden = true;
      if (nextActEl) {
        nextActEl.innerHTML = safePaperItem
          ? `<button type="button" class="verdict-act-btn is-primary" id="btn-act-swap-safe">${esc(shortSafeName)}(0mg) 선택</button>`
          : "";
        bindSwapToSafe();
      }
      return;
    }

    if (fullMg === 0 || (s.fullEv.exactTotalRem < Calc.SAFE_MG && !s.fullEv.overLimit)) {
      let cutSelf = null;
      if (fullMg > 0) {
        cutSelf = Calc.latestCutoffTime(fullMg, state.bedtimeMin, hl, Calc.SAFE_MG, 0);
        const cutFloor = Math.floor(cutSelf.cutoffMin / 10) * 10;
        verdictEl.textContent = `${drinkClock}에 마시면 ${bedStr}에 불을 끌 수 있습니다 (${Calc.formatTime24(cutFloor)} 뒤엔 지워짐).`;
      } else {
        verdictEl.textContent = `${active.brand}: 카페인 0mg이라 지금 마셔도 ${bedStr}에 불을 끌 수 있습니다.`;
      }
      sipBox.hidden = true;
      if (nextActEl) {
        const cutFloorStr = cutSelf ? Calc.formatTime24(Math.floor(cutSelf.cutoffMin / 10) * 10) : "";
        nextActEl.innerHTML =
          `<button type="button" class="verdict-act-btn is-primary" id="btn-act-log-choice">이 음료 오늘 기록</button>` +
          (fullMg > 0 && cutSelf && !cutSelf.alwaysSafe
            ? `<button type="button" class="verdict-act-btn" id="btn-act-ics-cutoff">${esc(cutFloorStr)} 마감 알람(.ics)</button>`
            : `<button type="button" class="verdict-act-btn" id="btn-act-open-curve">내 해독 곡선 보기</button>`);
        bindLogCurrentChoice(fullMg, active.menu, `${active.brand}(${fullMg}mg)을 오늘 기록에 담았습니다.`);
        document.getElementById("btn-act-open-curve")?.addEventListener("click", openTrayDrawer);
        document.getElementById("btn-act-ics-cutoff")?.addEventListener("click", () => {
          const ics = Calc.buildCutoffICS(active.brand, cutSelf, state.bedtimeMin, new Date());
          const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `lightsout-${active.id || "cutoff"}.ics`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          showToast(`${active.brand} 마감 알람(.ics)을 저장했습니다.`);
        });
      }
      return;
    }

    // Active item would keep the lamp ON if drunk 100% -> compute exact safe sip cutoff!
    const budgetAtBed = Math.max(0, Calc.SAFE_MG - trayRem);
    const decayFactor = Math.pow(0.5, hours / hl);
    const maxSafeDoseMg = decayFactor > 0 ? budgetAtBed / decayFactor : 0;
    const safeRatio = fullMg > 0 ? Math.min(1, maxSafeDoseMg / fullMg) : 0;
    const safeMl = Math.floor((vol * safeRatio) / 10) * 10;
    const safePct = Math.max(10, Math.min(95, Math.floor((safeMl / vol) * 20) * 5));
    const safeDoseMg = Math.round(fullMg * (safePct / 100));
    const curMl = Math.round((vol * state.sipPct) / 100);
    const curDoseMg = Math.round(fullMg * (state.sipPct / 100));

    if (active.is_medicine) {
      verdictEl.textContent = `${active.brand}(${fullMg}mg): ${bedStr} 잔량 ${Math.round(s.fullEv.totalRem)}mg. 상비약 용량은 임의로 줄이지 말고 약사·의사와 상담하세요.`;
      sipBox.hidden = true;
      if (nextActEl) {
        nextActEl.innerHTML = `<button type="button" class="verdict-act-btn" id="btn-act-open-curve">내 해독 곡선 확인</button>`;
        document.getElementById("btn-act-open-curve")?.addEventListener("click", openTrayDrawer);
      }
      return;
    }

    if (safeMl >= 20 && safeMl < vol && trayRem < Calc.SAFE_MG) {
      const isNowOff = s.ev.status === "off";
      verdictEl.textContent = isNowOff
        ? `${curMl}mL(${curDoseMg}mg)까지만 마시면 ${bedStr}에 불을 끌 수 있습니다.`
        : `다 마시면 ${bedStr}에도 불이 켜져 있습니다. ${vol}mL 중 ${safeMl}mL까지면 끌 수 있습니다.`;
      if (nextActEl) {
        nextActEl.innerHTML =
          (safePaperItem
            ? `<button type="button" class="verdict-act-btn is-primary" id="btn-act-swap-safe">${esc(shortSafeName)}(0mg)으로 교체</button>`
            : "") +
          (isNowOff
            ? `<button type="button" class="verdict-act-btn is-accent" id="btn-act-log-choice">${curMl}mL만 오늘 기록</button>`
            : `<button type="button" class="verdict-act-btn is-accent" id="btn-act-cut-sip">${safeMl}mL만 마시고 기록</button>`);
        bindSwapToSafe();
        if (isNowOff) {
          bindLogCurrentChoice(
            curDoseMg,
            `${curMl}mL만 마심 (${state.sipPct}%)`,
            `${active.brand} ${curMl}mL (${curDoseMg}mg)를 오늘 기록에 담았습니다.`
          );
        } else {
          document.getElementById("btn-act-cut-sip")?.addEventListener("click", () => {
            resetInspectTime();
            state.sipPct = safePct;
            playSwitchClick(true);
            addDrinkToTray({
              id: active.id,
              brand: active.brand,
              menu: `${safeMl}mL만 마심 (${safePct}%)`,
              caffeine_mg: safeDoseMg,
              container: active.container,
              is_medicine: false,
            });
            syncControls();
            renderFadingPaper();
            renderStageAndClock();
            renderMyStatusStrip();
            renderShelf();
            showToast(`${active.brand} ${safeMl}mL(${safeDoseMg}mg)로 줄여 불을 끄고 오늘 기록에 담았습니다.`);
          });
        }
      }
      sipBox.hidden = false;
      if (sipRange) sipRange.value = String(state.sipPct);
      if (sipLabel) sipLabel.textContent = `${active.brand} 마실 양 직접 조절`;
      if (sipDisp) sipDisp.textContent = `${curMl}mL (${state.sipPct}% · ${curDoseMg}mg)`;
      if (sipHint) {
        sipHint.textContent = isNowOff
          ? `소등 남김선 도달 (${bedStr} 잔량 ${Math.round(s.ev.totalRem)}mg)`
          : `소등 남김선: ${safeMl}mL 이하로 끌어내리면 불이 꺼집니다`;
      }
    } else if (state.tray.length > 0 && trayRem >= Calc.SAFE_MG) {
      verdictEl.textContent = `오늘 마신 ${state.tray.length}잔만으로 이미 ${bedStr} 잔량 ${Math.round(trayRem)}mg입니다.`;
      sipBox.hidden = true;
      if (nextActEl) {
        nextActEl.innerHTML =
          (safePaperItem
            ? `<button type="button" class="verdict-act-btn is-primary" id="btn-act-swap-safe">${esc(shortSafeName)}(0mg)으로 교체</button>`
            : "") +
          `<button type="button" class="verdict-act-btn" id="btn-act-open-curve">내 해독 곡선 보기</button>`;
        bindSwapToSafe();
        document.getElementById("btn-act-open-curve")?.addEventListener("click", openTrayDrawer);
      }
    } else {
      verdictEl.textContent = `다 마시면 ${bedStr} 잔량 ${Math.round(s.fullEv.totalRem)}mg으로 불이 켜져 있습니다.`;
      sipBox.hidden = true;
      if (nextActEl) {
        nextActEl.innerHTML =
          (safePaperItem
            ? `<button type="button" class="verdict-act-btn is-primary" id="btn-act-swap-safe">${esc(shortSafeName)}(0mg)으로 교체</button>`
            : "") +
          `<button type="button" class="verdict-act-btn" id="btn-act-open-curve">내 해독 곡선 보기</button>`;
        bindSwapToSafe();
        document.getElementById("btn-act-open-curve")?.addEventListener("click", openTrayDrawer);
      }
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
          : state.tray.length
            ? ""
            : `마감 ${ev.cutoff.label}`;
        subEl.textContent = `${bedStr} 잔량 ${Math.round(inspectRem)}mg · ${equiv}${pastNote}${medNote}${cutTxt ? ` · ${cutTxt}` : ""}`;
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
            <span>AI ${d.models_count}/6 언급</span>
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
      const cur = getSelectedDrink();
      const canQuickLog = cur && cur.caffeine_mg !== null;
      el.className = "my-status-strip is-empty";
      el.innerHTML = `
        <div class="status-empty-row">
          <div>
            <p class="inst-label">지운 뒤 이어서 확인하기 · 마신 잔 없음</p>
            <p class="status-empty-desc">위 AI 답안에서 남은 음료를 고르거나 마신 잔을 남기면 상단 <strong>내 해독 곡선</strong>에서 몇 시에 불이 꺼지는지 이어집니다.</p>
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
          <span><strong>예시 체험 중:</strong> 오전 10:30 커피만 마셨는데(23:30 잔량 24.7mg · 소등 가능), 저녁 시간대에 AI 답변에 등장한 펩시 제로 라임(mg 미언급)·보성홍차 제로(‘카페인 없이’ 오표기)·판콜에스(카페인 미언급)를 얹으면 23:30 잔량이 <strong>${st.bedRem}mg</strong>으로 뜁니다.</span>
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
    const earliestAxis =
      validItems.length > 0
        ? Math.min(...validItems.map((it) => Calc.toNightAxis(it.timeMin)))
        : Calc.toNightAxis(startMin);
    const latestAxis = Calc.latestIntakeAxis(validItems, startMin);
    const graphStartAxis = Math.min(earliestAxis, Calc.toNightAxis(startMin));

    const { hours: hrsFromStartToBed, pastBedtime: startPastBed } = Calc.hoursToBedtime(graphStartAxis, state.bedtimeMin);
    const clear50 = Calc.actualClearTime(validItems, latestAxis, hl, Calc.CAUTION_MG);
    const clear25 = Calc.actualClearTime(validItems, latestAxis, hl, Calc.SAFE_MG);
    const offsetLatestH = Math.max(0, (latestAxis - graphStartAxis) / 60);
    const clear50FromStartH = clear50.alreadyClear ? null : offsetLatestH + clear50.hoursFromRef;
    const clear25FromStartH = clear25.alreadyClear ? null : offsetLatestH + clear25.hoursFromRef;

    const targetEndH = Math.max(
      10,
      hrsFromStartToBed + 3,
      clear25FromStartH !== null ? clear25FromStartH + 1.5 : offsetLatestH + 8
    );
    const dur = Math.max(10, Math.min(30, Math.ceil(targetEndH)));

    const series = Calc.buildDecaySeries(validItems, graphStartAxis, dur, hl, 10);
    const ghostSeries = state.showGhostCurve
      ? Calc.buildDecaySeries(validItems, graphStartAxis, dur, compareHl, 15)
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
    const tickStep = dur <= 12 ? 2 : dur <= 18 ? 3 : dur <= 24 ? 4 : 6;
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
      validItems.forEach((it) => {
        const ih = (Calc.toNightAxis(it.timeMin) - graphStartAxis) / 60;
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
    const nextSunriseAxis = 1440 + sun.sunriseMin;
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
      const pWord = pSt === "off" ? "거의 풀림 (소등 가능)" : pSt === "dim" ? "애매한 구간" : "각성 유지 구간";
      const dayOff = Math.floor(pt.axisMin / 1440);
      const dPrefix = dayOff <= 0 ? "오늘 " : dayOff === 1 ? "내일 " : dayOff === 2 ? "모레 " : `${dayOff}일 뒤 `;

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

      ${medNoticeHtml}
      ${aiMismatchHtml}
      ${alreadyDrankHtml}

      <div class="chart-card">
        <p class="chart-title">체내 잔여 카페인 해독 곡선 (반감기 ${hl}시간 · ${useTrayOnly ? `기록한 ${state.tray.length}건 기준` : "섭취할 경우 기준"})</p>
        <div id="drawer-curve-host"></div>
      </div>

      ${ratioHtml}

      <div class="action-row">
        <button type="button" class="primary-btn" id="btn-add-tray">오늘 기록에 추가</button>
        <button type="button" class="secondary-btn" id="btn-ics">마감 알람 (.ics)</button>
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
    state.openDrinkId = null;
    if (!fromPopstate) popHistoryOnDrawerClose();
  }

  function openTrayDrawer() {
    pushHistoryForDrawerIfNeeded();
    const hl = effectiveHL();
    const now = new Date();
    const hasLogs = state.tray.length > 0;
    const stageSnap = getStageSnapshot();
    const previewDrink =
      stageSnap && stageSnap.drink && stageSnap.drink.caffeine_mg > 0
        ? stageSnap.drink
        : state.data?.drinks.find((d) => d.id === "mega-americano") || null;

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
    const totalMg = chartItems.reduce((a, b) => a + (b.mg || 0), 0);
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
    const bedRem = Math.round(bedRemExact);
    const overLimit = totalMg > limit;
    const bedStatus = overLimit ? "on" : Calc.lampStatus(bedRemExact);
    const clear50 = hasLogs
      ? st.clear50
      : Calc.actualClearTime(chartItems, startAxis, hl, Calc.CAUTION_MG);
    const clear25 = hasLogs
      ? st.clear25
      : Calc.actualClearTime(chartItems, startAxis, hl, Calc.SAFE_MG);

    const clear50Txt = clear50.alreadyClear
      ? "이미 50mg 미만"
      : `${clear50.dayPrefix}${Calc.formatTime24(clear50.clearMin)}`;
    const clear25Txt = clear25.alreadyClear
      ? "이미 25mg 미만"
      : `${clear25.dayPrefix}${Calc.formatTime24(clear25.clearMin)}`;
    const hrsLeft25 = clear25.alreadyClear
      ? "거의 풀림"
      : `${Math.floor(clear25.hoursFromRef)}시간 ${Math.round((clear25.hoursFromRef % 1) * 60)}분 뒤`;
    const bedStatusWord = overLimit
      ? "1일 한도 초과"
      : bedStatus === "off"
      ? "소등 가능"
      : bedStatus === "dim"
      ? "애매함"
      : "불 못 끔";

    const previewBanner = isPreviewMode
      ? `<div class="curve-preview-banner">
          <span><strong>미리보기:</strong> 아직 오늘 기록이 없어 현재 보고 있는 <strong>${esc(previewDrink.brand)} (${previewDrink.caffeine_mg}mg)</strong> 1잔 기준으로 해독 곡선을 보여드립니다.</span>
          <div class="curve-preview-btns">
            <button type="button" class="btn-solid curve-mini-cta" id="btn-curve-log-cur">이 음료 오늘 기록에 추가</button>
            <button type="button" class="btn-line curve-mini-cta" id="btn-curve-ai-sim">AI 추천 하루 4잔 예시 보기</button>
          </div>
        </div>`
      : "";

    const listHtml = !hasLogs
      ? ""
      : `<div class="curve-cups-section">
          <div class="curve-cups-head">
            <p class="inst-label">오늘 마신 잔별 취침 잔량 기여 (${state.tray.length}잔 · 총 ${totalMg}mg)</p>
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
          <span class="sim-k">${isPreviewMode ? "미리보기 기준" : `오늘 마신 양 (${state.tray.length}잔)`}</span>
          <strong class="sim-v">${totalMg}mg</strong>
          <span class="sim-sub">식약처 기준 ${limit}mg의 ${pct}%</span>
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
          <span class="sim-sub">50mg 아래: ${clear50Txt} (${hrsLeft25})</span>
        </div>
      </div>

      <div class="chart-card curve-hero-card">
        <div id="tray-curve-host"></div>
      </div>

      ${listHtml}

      <div class="action-row curve-footer-actions">
        <button type="button" class="btn-solid" id="btn-curve-nightstand">침실 시계 모드로 전환</button>
        <button type="button" class="btn-line" id="btn-curve-edit-bed">잘 시각 바꾸기 (${Calc.formatTime24(state.bedtimeMin)})</button>
        ${hasLogs ? `<button type="button" class="btn-line" id="btn-clear-tray">기록 모두 비우기</button>` : ""}
      </div>
    `;

    mountInteractiveDecayChart(document.getElementById("tray-curve-host"), {
      items: chartItems,
      startMin: startAxis,
      bedRem: bedRemExact,
      status: bedStatus,
      title: isPreviewMode ? `${previewDrink.brand} 1잔` : `오늘 ${state.tray.length}잔 합산`,
      showCompare: true,
    });

    document.getElementById("btn-curve-log-cur")?.addEventListener("click", () => {
      if (!previewDrink) return;
      addDrinkToTray(previewDrink);
      syncControls();
      renderFadingPaper();
      renderStageAndClock();
      renderMyStatusStrip();
      renderShelf();
      openTrayDrawer();
      showToast(`${previewDrink.brand} (${previewDrink.caffeine_mg}mg)를 오늘 기록에 추가했습니다.`);
    });

    document.getElementById("btn-curve-ai-sim")?.addEventListener("click", () => {
      enterAISimulation();
      openTrayDrawer();
    });

    document.getElementById("btn-curve-nightstand")?.addEventListener("click", () => {
      closeTrayDrawer(true);
      openNightstandMode();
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
        syncControls();
        renderFadingPaper();
        renderStageAndClock();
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
        renderFadingPaper();
        renderStageAndClock();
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
        state.aiSimActive = false;
        saveState();
        syncControls();
        renderFadingPaper();
        renderStageAndClock();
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
      return { items, label: `오늘 기록 ${items.length}건 · 실시간으로 줄어드는 중 (반감기 ${hl}h)` };
    }
    const snap = getStageSnapshot();
    const cur = snap ? snap.effectiveDrink : getActiveStageItem();
    if (cur && cur.caffeine_mg !== null && cur.caffeine_mg > 0) {
      const item = { mg: cur.caffeine_mg, timeMin: Calc.normClockMin(state.drinkTimeMin) };
      item.loggedAtMs = Calc.itemEpochMs(item, now);
      return {
        items: [item],
        label: `선택 기준: ${Calc.formatTime24(state.drinkTimeMin)} ${cur.brand} (${cur.caffeine_mg}mg · 반감기 ${hl}h)`,
      };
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
    attachScrollSafeRange(document.getElementById("drink-range"), (val) => {
      resetInspectTime();
      state.drinkTimeMin = Calc.normClockMin(val);
      state.sipPct = 100;
      syncControls();
      renderFadingPaper();
      renderStageAndClock();
      renderMyStatusStrip();
      renderShelf();
    });

    document.getElementById("btn-drink-now")?.addEventListener("click", () => {
      resetInspectTime();
      state.drinkTimeMin = Calc.normClockMin(getDefaultDrinkMin());
      state.sipPct = 100;
      playSwitchClick(false);
      syncControls();
      renderFadingPaper();
      renderStageAndClock();
      renderMyStatusStrip();
      renderShelf();
    });

    document.getElementById("btn-drink-night")?.addEventListener("click", () => {
      resetInspectTime();
      state.drinkTimeMin = 22 * 60 + 30;
      state.sipPct = 100;
      playSwitchClick(false);
      syncControls();
      renderFadingPaper();
      renderStageAndClock();
      renderMyStatusStrip();
      renderShelf();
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
      if (s && s.drink && s.drink.isPaper && !s.drink.linkedDrink) {
        openTrayDrawer();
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
          // Honest real current clock time on landing (never fake 22:30 at lunchtime!)
          state.drinkTimeMin = Calc.normClockMin(getDefaultDrinkMin());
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
