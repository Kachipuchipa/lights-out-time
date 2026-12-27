/* 불 꺼질 시간 — Living Bedroom Stage + Precision Controls + Illuminated Studio Shelves */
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
    drinkTimeMin: getDefaultDrinkMin(),
    halfLife: 5.0,
    profile: "adult",
    teenWeight: 60,
    shelf: "all",
    query: "",
    onlySafe: false,
    soundOn: false,
    tray: [], // [{ id, brand, menu, mg, timeMin, loggedAtMs }]
    selectedDrinkId: "osulloc-moonwalk",
    openDrinkId: null,
    drawerMode: "plus", // "plus" (tray + this drink) | "tray" (tray only, right after logging)
    nightSimId: "lipton-yellow-blacktea",
  };

  function effectiveHL() {
    return Calc.effectiveHalfLife(state.profile, state.halfLife);
  }

  let audioCtx = null;
  let stage = null;
  let pushedDrawerHistory = false;
  let lastFocusBeforeDrawer = null;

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
      // Item 11: Keep late-night drinks across midnight via loggedAtMs & 24h prune (never wipe on date change)
      if (Array.isArray(saved.tray)) {
        const nowMs = Date.now();
        state.tray = Calc.sanitizeAndPruneTray(saved.tray, nowMs);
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
    if (shelf && ["all", "low-cafe", "franchise", "rtd", "energy", "decaf-tea", "night-trap"].includes(shelf)) {
      state.shelf = shelf;
    }
    const bed = parseInt(sp.get("bed"), 10);
    if (!Number.isNaN(bed) && bed >= 1260 && bed <= 1620) state.bedtimeMin = bed;
    const at = parseInt(sp.get("at"), 10);
    if (!Number.isNaN(at) && at >= 0 && at <= 1620) {
      state.drinkTimeMin = Calc.toNightAxis(at);
    }
    const hl = parseFloat(sp.get("hl"));
    if ([3.5, 5, 6.5].includes(hl)) state.halfLife = hl;
    const prof = sp.get("prof");
    if (["adult", "pregnant", "teen"].includes(prof)) state.profile = prof;

    // Item 14: Decode shared tray (&t=900:236,960:62.5) so recipients see the exact same cumulative answer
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
    }, 2600);
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function evalDrink(drink) {
    const now = new Date();
    const hl = effectiveHL();
    const limit = Calc.dailyLimitMg(state.profile, state.teenWeight);
    const trayTotal = state.tray.reduce((a, b) => a + b.mg, 0);
    const { hours, pastBedtime } = Calc.hoursToBedtime(state.drinkTimeMin, state.bedtimeMin);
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
    // Item 18: Teen/pregnant/adult exceeding daily recommended limit must NEVER show "소등 가능"
    const overLimit = projectedTotal > limit;
    const remStatus = Calc.lampStatus(exactTotalRem); // Judge on UNROUNDED exact mg
    const status = overLimit ? "on" : remStatus;
    // Item 12 & B7: Account for multi-day pregnant cutoff & existing tray remaining at bedtime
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

  function renderStageAndClock(snap = false) {
    const drink = getSelectedDrink();
    if (!drink) return;
    const ev = evalDrink(drink);
    const bedStr = Calc.formatTime24(state.bedtimeMin);

    // Sync ambient body tone
    document.body.classList.remove("room-lit", "room-dim", "room-off");
    document.body.classList.add(ev.status === "on" ? "room-lit" : ev.status === "dim" ? "room-dim" : "room-off");

    if (stage) {
      const hudLabel = ev.unknownMg
        ? "원재료 찻잎 함유 · mg 미공개"
        : ev.overLimit
        ? `${bedStr} · 1일 한도(${ev.limit}mg) 초과`
        : `${bedStr} · 추정 잔량 ${Math.round(ev.totalRem)}mg`;
      stage.setState({
        status: ev.status,
        remMg: ev.totalRem,
        bedStr,
        hudLabel,
        snap,
      });
    }

    const pill = document.getElementById("stage-status-pill");
    const nameEl = document.getElementById("stage-drink-name");
    const subEl = document.getElementById("stage-drink-sub");
    const tugBtn = document.getElementById("btn-tug-switch");
    const thumbEl = document.getElementById("stage-drink-thumb");

    if (thumbEl) {
      thumbEl.src = `./img/${drink.container}.webp`;
      thumbEl.alt = drink.brand;
      thumbEl.className = `stage-thumb thumb-${ev.status}`;
    }

    document.querySelectorAll("[data-scene-id]").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.sceneId === drink.id);
    });

    if (pill) {
      pill.className = "status-word " + (ev.status === "on" ? "word-on" : ev.status === "dim" ? "word-dim" : "word-off");
      if (ev.overLimit) {
        pill.textContent = "1일 한도 초과";
      } else if (ev.unknownMg && ev.status === "dim") {
        pill.textContent = "원재료 주의";
      } else {
        pill.textContent = ev.status === "on" ? "불 못 끔" : ev.status === "dim" ? "애매함" : "소등 가능";
      }
    }
    if (nameEl) nameEl.textContent = `${drink.brand} · ${drink.menu}`;
    if (subEl) {
      if (ev.unknownMg) {
        subEl.textContent = drink.ai_claim_label
          ? `${drink.ai_claim_label} → 실제 원재료: 찻잎 함유 (mg 미공개)`
          : `원재료 찻잎 함유 · 공식 mg 미공개`;
      } else if (ev.overLimit) {
        subEl.textContent = `1일 권고 한도(${ev.limit}mg) 초과 (${Math.round(ev.projectedTotal)}mg) · ${bedStr} 잔량 ${Math.round(ev.totalRem)}mg`;
      } else {
        const equiv = ev.status === "off" ? "소등 참고선(25mg) 아래" : Calc.familiarEquivalent(ev.totalRem);
        const pastNote = ev.pastBedtime ? " · 취침 시각 지남" : "";
        const cutTxt = ev.cutoff.alwaysSafe
          ? "언제든 가능"
          : ev.cutoff.impossible
          ? ev.cutoff.label
          : `마감 ${ev.cutoff.label}`;
        subEl.textContent = `${bedStr} 잔량 ${Math.round(ev.totalRem)}mg · ${equiv}${pastNote} · ${cutTxt}`;
      }
    }
    if (tugBtn) {
      const now = new Date();
      const trayRem = Calc.totalRemainingAtBedtime(state.tray, state.bedtimeMin, effectiveHL(), now);
      const trayTotal = state.tray.reduce((a, b) => a + b.mg, 0);
      const limit = Calc.dailyLimitMg(state.profile, state.teenWeight);
      if (ev.status === "off") {
        tugBtn.textContent = "AI 오류 사례 다시 보기";
      } else if (trayRem >= Calc.SAFE_MG || trayTotal > limit) {
        tugBtn.textContent = "0mg 대안으로 전환";
      } else {
        tugBtn.textContent = "줄 당겨 불 끄기";
      }
    }
  }

  function handlePullCordToggle() {
    if (!state.data) return;
    const cur = getSelectedDrink();
    const curEv = evalDrink(cur);
    if (curEv.status !== "off") {
      const safe = state.data.drinks
        .filter((d) => d.caffeine_mg !== null)
        .map((d) => ({ d, ev: evalDrink(d) }))
        .filter((x) => x.ev.exactOnlyRem < Calc.SAFE_MG && (x.d.caffeine_mg === 0 || !x.ev.overLimit))
        .sort((a, b) => a.d.caffeine_mg - b.d.caffeine_mg || b.d.models_count - a.d.models_count)[0];
      if (safe) {
        state.selectedDrinkId = safe.d.id;
        const afterEv = evalDrink(safe.d);
        playSwitchClick(afterEv.status === "off");
        saveState();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
        if (afterEv.status === "off") {
          showToast(`${safe.d.brand}(${safe.d.caffeine_mg}mg)로 갈아타고 불을 껐습니다.`);
        } else {
          showToast(`추가 부담 없는 ${safe.d.brand}(${safe.d.caffeine_mg}mg)로 바꿨지만, 이미 기록한 잔 때문에 아직 불을 끌 수 없습니다.`);
        }
      }
    } else {
      state.selectedDrinkId = "osulloc-moonwalk";
      playSwitchClick(false);
      saveState();
      renderStageAndClock();
      renderMyStatusStrip();
      renderShelf();
      showToast("Gemini가 무카페인이라 답한 ‘오설록 달빛걷기’를 다시 올렸습니다.");
    }
  }

  function formatDelayKo(mins) {
    if (mins <= 0) return "+0분 (추가 지연 없음)";
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h === 0) return `+${m}분 밀림`;
    return m === 0 ? `+${h}시간 밀림` : `+${h}시간 ${m}분 밀림`;
  }

  function renderNightSimulator() {
    if (!state.data) return;
    const baseEl = document.getElementById("night-sim-base");
    const resEl = document.getElementById("night-sim-result");
    if (!resEl) return;

    const now = new Date();
    const todayKey = Calc.localDateKey(now);
    const todayTray = state.tray.filter((t) => Calc.localDateKey(new Date(Calc.itemEpochMs(t, now))) === todayKey);

    let baseItems = [];
    let baseLabel = "";
    const cur = getSelectedDrink();
    const hl = effectiveHL();
    if (todayTray.length > 0) {
      baseItems = todayTray.map((t) => ({ mg: t.mg, timeMin: t.timeMin }));
      const sum = todayTray.reduce((a, b) => a + b.mg, 0);
      baseLabel = `기준: 오늘 마신 잔 ${todayTray.length}잔 (누적 ${sum}mg · 반감기 ${hl}h)`;
    } else if (cur && cur.caffeine_mg !== null && cur.caffeine_mg >= 60 && state.drinkTimeMin < 21 * 60) {
      baseItems = [{ mg: cur.caffeine_mg, timeMin: state.drinkTimeMin }];
      baseLabel = `기준: ${Calc.formatTime24(state.drinkTimeMin)} ${cur.brand} (${cur.caffeine_mg}mg · 반감기 ${hl}h)`;
    } else {
      baseItems = [{ mg: 236, timeMin: 15 * 60 }];
      baseLabel = `기준: 15:00 메가MGC커피 아메리카노 (236mg · 반감기 ${hl}h)`;
    }
    if (baseEl) baseEl.textContent = baseLabel;

    document.querySelectorAll("[data-night-id]").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.nightId === state.nightSimId);
    });

    const addon = state.data.drinks.find((d) => d.id === state.nightSimId) || state.data.drinks[0];
    const addonMin = 21 * 60; // 21:00
    const delay50 = Calc.nightAddonDelay(baseItems, addon.caffeine_mg || 0, addonMin, hl, Calc.CAUTION_MG);
    const delay25 = Calc.nightAddonDelay(baseItems, addon.caffeine_mg || 0, addonMin, hl, Calc.SAFE_MG);

    const baseAt21 = Math.round(Calc.remainingAtTime(baseItems, addonMin, hl));
    const afterAt21 = baseAt21 + (addon.caffeine_mg || 0);
    const isZero = addon.caffeine_mg === 0;
    const cleanQuote = (addon.quote_text || "").replace(/\*\*/g, "");

    resEl.innerHTML = `
      <div class="sim-grid">
        <div class="sim-metric">
          <span class="sim-k">21:00 체내 카페인</span>
          <strong class="sim-v">${baseAt21}mg → <span class="${isZero ? "v-sage" : "v-terra"}">${afterAt21}mg</span></strong>
        </div>
        <div class="sim-metric">
          <span class="sim-k">각성선(50mg) 해제</span>
          <strong class="sim-v">${Calc.formatTime24(delay50.baseClear.clearMin)} → <span class="${isZero ? "v-sage" : "v-terra"}">${Calc.formatTime24(delay50.withAddon.clearMin)}</span></strong>
        </div>
        <div class="sim-metric">
          <span class="sim-k">수면 추가 지연</span>
          <strong class="sim-v ${isZero ? "v-sage" : "v-terra"}">${formatDelayKo(delay50.delayMins)}</strong>
          <span class="sim-sub">완전 소등(25mg): ${delay25.withAddon.dayPrefix}${Calc.formatTime24(delay25.withAddon.clearMin)}</span>
        </div>
      </div>
      <div class="sim-detail-row">
        <p class="sim-note">
          <strong>${esc(addon.brand)} (${addon.caffeine_mg}mg)</strong> — ${esc(addon.source_note)}
          ${cleanQuote ? `<br><span class="sim-quote">AI 원문 (${esc(addon.quote_model || "AI")}): “${esc(cleanQuote)}”</span>` : ""}
        </p>
        <button type="button" class="btn-line sim-open-btn" data-open-night="${esc(addon.id)}">상세 곡선 보기</button>
      </div>
    `;

    resEl.querySelector("[data-open-night]")?.addEventListener("click", (e) => {
      openDrinkDrawer(e.currentTarget.dataset.openNight);
    });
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
    // Items 20 & 21: Exact verified GenRank numbers (21/36 = 58%, 0/48 mg, 18 caffeine mentions)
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
      const pLbl =
        state.profile === "pregnant"
          ? "임산부 300mg (10.5h 지연)"
          : state.profile === "teen"
          ? `청소년 ${Calc.dailyLimitMg("teen", state.teenWeight)}mg`
          : "성인 400mg";
      profSumText.textContent = `내 기준: 반감기 ${hl}h · ${pLbl}`;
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
      sumText.innerHTML = `<strong>${Calc.formatDayTime(state.drinkTimeMin, nowH)}</strong> 섭취 → <strong>${Calc.formatDayTime(state.bedtimeMin, nowH)}</strong> 불 끌 수 있는 음료 <strong>${safeCount} / ${allDrinks.length}종</strong>${trayNote}`;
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
        banner.innerHTML = `<span>조건에 맞는 음료가 없습니다. 검색어나 ‘소등 가능 음료만’ 조건을 풀어 보세요.</span>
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
        ? "원재료 찻잎 (mg 미공개)"
        : state.tray.length > 0
        ? `합산 ${Math.round(ev.totalRem)}mg`
        : `취침 ${Math.round(ev.totalRem)}mg`;
      let tagHtml = "";
      if (ev.overLimit) {
        tagHtml = `<span class="night-tag tag-trap">1일 한도 초과 (${ev.limit}mg)</span>`;
      } else if (d.night_tag === "hallucination") {
        tagHtml = `<span class="night-tag tag-trap">AI 무카페인 오표기</span>`;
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

    // Unified grid when '소등 가능 음료만' or search is active on '전체'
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
        ? `소등 가능 음료 전체 (${sorted.length}종)`
        : `검색 결과 (${sorted.length}종)`;
      const desc = state.onlySafe
        ? `${Calc.formatDayTime(state.drinkTimeMin, nowH)} 섭취 → ${Calc.formatDayTime(state.bedtimeMin, nowH)} 잔량 25mg 미만 · 적은 순`
        : `‘${state.query.trim()}’ 일치 항목`;
      grid.innerHTML = `<div class="cooler-shelf">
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
          return `<div class="cooler-shelf">
            <div class="cooler-head">
              <h3 class="cooler-title"><span class="cooler-title-num">0${sIdx + 1}</span>${esc(sh.label)}</h3>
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
        state.selectedDrinkId = id;
        saveState();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
        renderNightSimulator();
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

    // Item 11: Compare real epochs so yesterday's 20:00 drink is never mistaken for a future intake next morning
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
      bedRem: Math.round(exactBedRem),
      bedStatus: overLimit ? "on" : Calc.lampStatus(exactBedRem),
      clear50,
      clear25,
    };
  }

  function addDrinkToTray(drink) {
    if (!drink || drink.caffeine_mg === null || drink.caffeine_mg === undefined) return;
    const now = new Date();
    const normMin = ((Math.round(state.drinkTimeMin) % 1440) + 1440) % 1440;
    const item = {
      id: drink.id,
      brand: drink.brand,
      menu: drink.menu,
      mg: drink.caffeine_mg,
      timeMin: normMin,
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
            <p class="inst-label">TODAY'S INTAKE · 오늘 마신 잔 없음</p>
            <p class="status-empty-desc">이미 마신 음료를 기록하면 <strong>현재 체내 잔량(mg)</strong>과 <strong>50mg·25mg 도달 예상 시각</strong>이 여기에 집계됩니다.</p>
          </div>
          ${
            canQuickLog
              ? `<button type="button" class="btn-line status-quick-btn" id="btn-quick-log">${esc(cur.brand)} (${cur.caffeine_mg}mg) 1잔 기록</button>`
              : `<button type="button" class="btn-line status-quick-btn" id="btn-quick-log">메가MGC커피 (236mg) 1잔 기록</button>`
          }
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
        renderNightSimulator();
        showToast(`${target.brand} (${target.caffeine_mg}mg)를 오늘 마신 잔에 기록했습니다.`);
      });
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

    el.className = "my-status-strip has-intake";
    el.innerHTML = `
      <div class="my-status-head">
        <div class="my-status-title-row">
          <span class="lamp-dot ${st.bedStatus}" aria-hidden="true"></span>
          <p class="inst-label">TODAY'S INTAKE · 최근 기록 카페인 &amp; 잔량 감소 통계 (${state.tray.length}잔)</p>
        </div>
        <div class="my-status-actions">
          <button type="button" class="inline-text-btn" id="btn-strip-manage">상세 관리</button>
          <button type="button" class="inline-text-btn" id="btn-strip-clear">비우기</button>
        </div>
      </div>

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
          <span class="sim-sub">${st.overLimit ? `식약처 기준 ${st.limit}mg 초과` : st.bedStatus === "off" ? "소등 참고선(25mg) 아래" : Calc.familiarEquivalent(st.bedRem)}</span>
        </div>
        <div class="my-stat-cell">
          <span class="sim-k">카페인 50mg 아래 예상 시각</span>
          <strong class="sim-v ${st.clear50.alreadyClear ? "v-sage" : ""}">${clear50Text}</strong>
          <span class="sim-sub">25mg 참고선 아래: ${clear25Text}</span>
        </div>
      </div>

      <div class="my-intake-chips" aria-label="기록한 음료 목록">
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
        saveState();
        syncControls();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
        renderNightSimulator();
      });
    });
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
        renderNightSimulator();
        showToast("기록을 모두 비웠습니다.");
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
    if (!dOpen && !tOpen) {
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
    document.getElementById("drawer-shelf").textContent = `${shelfObj ? shelfObj.label : ""} · 카페인 ${drink.caffeine_display || `${drink.caffeine_mg}mg`} (${drink.volume_ml}mL)`;
    document.getElementById("drawer-title").textContent = drink.brand;
    document.getElementById("drawer-menu").textContent = drink.menu;

    const now = new Date();
    const hl = effectiveHL();
    const bedStr = Calc.formatTimeKo(state.bedtimeMin);
    const nowStr = Calc.formatTimeKo(state.drinkTimeMin);
    const limit = Calc.dailyLimitMg(state.profile, state.teenWeight);

    // Special honest view for ingredient-only AI hallucination (official mg unpublished)
    if (drink.caffeine_mg === null || drink.caffeine_mg === undefined) {
      const swaps = state.data.drinks
        .filter((d) => d.caffeine_mg === 0)
        .sort((a, b) => b.models_count - a.models_count)
        .slice(0, 4);
      const cleanQuote = (drink.quote_text || "").replace(/\*\*/g, "").replace(/[\u{1F300}-\u{1FAFF}\u2600-\u26FF]/gu, "").trim();
      const body = document.getElementById("drawer-body");
      body.innerHTML = `
        <div class="verdict-box lamp-dim">
          <p class="verdict-main">AI는 “카페인 없는 차”라 답했지만, 실제 공식 원재료에 카페인 찻잎이 들어 있습니다.</p>
          <p class="verdict-sub">공식 카페인 함량(mg)이 미공개이므로 수치를 임의로 추정해 그래프를 그리지 않습니다. 밤에 카페인을 피하려면 진짜 무카페인 허브티·곡물차를 고르세요.</p>
        </div>

        <div class="science-callout">
          <p class="science-kicker">AI CLAIM VS OFFICIAL INGREDIENT · 원재료 대조</p>
          <p class="science-main"><strong>AI 답변:</strong> ${esc(drink.ai_claim_label || "무카페인 차로 추천")}</p>
          <p class="science-note"><strong>공식 원재료 확인:</strong> ${esc(drink.actual_ingredient_label || drink.source_note)}</p>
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
    // Item 13: Always anchor startAxis on the LATEST intake in activeItems regardless of logging order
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
      ? "이미 마신 잔만으로 25mg 기준을 넘었습니다."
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
          ? `기록한 ${state.tray.length}잔 기준, ${bedStr}에 불을 끌 수 있습니다 (잔량 약 ${Math.round(activeRem)}mg).`
          : `기록한 ${state.tray.length}잔 기준, ${bedStr}에도 약 ${Math.round(activeRem)}mg (${Calc.familiarEquivalent(activeRem)})이 남습니다.`;
      verdictSub = `현재 누적 ${todayTotal}mg / 식약처 기준 ${limit}mg (${pctLimit}%). 한 잔 더 마실 경우를 보려면 아래 탭을 전환하세요.`;
    } else if (ev.pastBedtime && drink.caffeine_mg > 0) {
      verdictMain = `이미 설정한 취침 시각(${bedStr})이 지났습니다. 지금 마시면 ${Math.round(activeRem)}mg이 그대로 남습니다.`;
      verdictSub = `누적 ${todayTotal}mg / 식약처 기준 ${limit}mg (${pctLimit}%).`;
    } else if (activeStatus === "off") {
      verdictMain = `${nowStr}에 마셔도 ${bedStr}에 불을 끌 수 있습니다 (잔량 약 ${Math.round(activeRem)}mg).`;
      verdictSub = `소등 참고선(25mg) 아래입니다. 누적 ${todayTotal}mg / 식약처 기준 ${limit}mg (${pctLimit}%).`;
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
            <button type="button" class="seg-btn ${useTrayOnly ? "is-active" : ""}" data-drawer-mode="tray">기록한 잔 기준 (${state.tray.length}잔 · ${state.tray.reduce((a, b) => a + b.mg, 0)}mg)</button>
            <button type="button" class="seg-btn ${!useTrayOnly ? "is-active" : ""}" data-drawer-mode="plus">여기에 1잔 더 마실 경우 (+${drink.caffeine_mg}mg)</button>
          </div>`
        : "";

    const alreadyDrankHtml =
      activeStatus !== "off"
        ? `<div class="science-callout">
            <p class="science-kicker">ALREADY DRANK · 카페인 감소 예상 시각</p>
            <p class="science-main">체내 카페인이 50mg 아래로 내려가는 시각은 <strong>${clear50.alreadyClear ? "이미 50mg 미만" : `${clear50.dayPrefix}${Calc.formatTime24(clear50.clearMin)}`}</strong>, 25mg 참고선 아래는 <strong>${clear25.alreadyClear ? "이미 25mg 미만" : `${clear25.dayPrefix}${Calc.formatTime24(clear25.clearMin)}`}</strong>입니다.</p>
            <p class="science-note">실제 잠드는 시각이 아니라 체내 잔량 기준 예상 시각입니다. 이미 흡수된 카페인을 빠르게 중화하는 음식·음료는 없으므로, 밤에 숨은 카페인을 더 얹지 않는 것이 유일한 방법입니다.</p>
          </div>`
        : "";

    // Include decaf coffee alongside 0mg tea so coffee drinkers get realistic coffee swaps
    const safePool = state.data.drinks
      .filter((d) => d.id !== drink.id && d.caffeine_mg !== null)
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

    const swapHtml =
      (ev.status !== "off" || overLimit) && swaps.length > 0
        ? `<div class="swap-box">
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
          </div>`
        : "";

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
            <p class="science-kicker">AI CLAIM VS OFFICIAL FACT · 오표기 대조</p>
            <p class="science-main"><strong>AI 답변:</strong> ${esc(drink.ai_claim_label)}</p>
            <p class="science-note"><strong>공식 확인:</strong> ${esc(drink.actual_ingredient_label || drink.source_note)}</p>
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

      ${aiMismatchHtml}

      ${alreadyDrankHtml}

      <div class="chart-card">
        <p class="chart-title">체내 잔여 카페인 곡선 (반감기 ${hl}시간 · ${useTrayOnly ? `기록한 ${state.tray.length}잔 기준` : "마실 경우 기준"})</p>
        ${renderDecaySVG(activeItems, startAxis, activeRem, activeStatus)}
      </div>

      ${ratioHtml}

      <div class="action-row">
        <button type="button" class="primary-btn" id="btn-add-tray">오늘 마신 잔에 추가</button>
        <button type="button" class="secondary-btn" id="btn-ics">마감 알람 (.ics)</button>
        <button type="button" class="secondary-btn" id="btn-share">동료에게 보내기</button>
      </div>

      ${swapHtml}

      <div>
        <p class="chart-title">GenRank.com AI 추천 근거 (질문: ${esc(drink.primary_question)})</p>
        <p style="margin:0 0 8px;font-size:13px;color:#9ca6ba">
          AI ${drink.models_count}/6 추천 (${esc(drink.models_list.join(", ") || "관련 질문 참조")}) ·
          <a href="${esc(drink.genrank_url)}" target="_blank" rel="noopener">GenRank.com 원문 ↗</a> ·
          <a href="./drink/${esc(drink.id)}/">이 음료 상세 페이지</a>
        </p>
        ${quoteHtml}
      </div>

      <p class="source-meta">
        영양성분 출처: <a href="${esc(drink.source_url)}" target="_blank" rel="noopener">${esc(drink.source_label)}</a>.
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
      renderMyStatusStrip();
      renderShelf();
      renderNightSimulator();
      openDrinkDrawer(drink.id, "tray");
      showToast(`${drink.brand} (${drink.caffeine_mg}mg)를 오늘 마신 잔에 기록했습니다.`);
    });

    document.getElementById("btn-ics").addEventListener("click", () => {
      // Items 12 & 17: Pass full cutoff info object + current Date for exact same-day / prev-day scheduling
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
      // Item 14: Include logged tray (&t=...) + profile/halfLife in shared URL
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

      const text = `[불 꺼질 시간] ${Calc.formatTime24(state.drinkTimeMin)} ${drink.brand} 마시면 ${Calc.formatTime24(state.bedtimeMin)}에도 카페인 ${Math.round(ev.totalRem)}mg(${Calc.familiarEquivalent(ev.totalRem)})이 남아요.\n${u.toString()}`;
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
        ? `<p style="margin:0;color:#a8a39a;font-size:14px">아직 기록한 잔이 없습니다. 진열대에서 이미 마신 음료를 눌러 ‘오늘 마신 잔에 추가’를 선택하면 현재 체내 잔량과 50mg·25mg 도달 예상 시각이 계산됩니다.</p>`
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
          <div><span class="sim-k">각성 해제 (50mg)</span><strong>${clear50Txt}</strong></div>
          <div><span class="sim-k">완전 소등 (25mg)</span><strong>${clear25Txt}</strong></div>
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
        renderMyStatusStrip();
        renderShelf();
        renderNightSimulator();
        openTrayDrawer();
      });
    });

    body.querySelectorAll("[data-del-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tray.splice(Number(btn.dataset.delIdx), 1);
        saveState();
        syncControls();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
        renderNightSimulator();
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
        renderMyStatusStrip();
        renderShelf();
        renderNightSimulator();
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

  /**
   * Item 15: Prevent vertical mobile scrolling over range sliders from accidentally changing time.
   * Restores initial value whenever vertical touch movement dominates horizontal movement.
   */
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
    const bedRange = document.getElementById("bed-range");
    attachScrollSafeRange(bedRange, (val) => {
      state.bedtimeMin = val;
      saveState();
      syncControls();
      renderStageAndClock();
      renderMyStatusStrip();
      renderShelf();
    });

    const drinkRange = document.getElementById("drink-range");
    attachScrollSafeRange(drinkRange, (val) => {
      state.drinkTimeMin = val;
      syncControls();
      renderStageAndClock();
      renderMyStatusStrip();
      renderShelf();
      renderNightSimulator();
    });

    document.querySelectorAll("[data-bed]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.bedtimeMin = Number(btn.dataset.bed);
        playSwitchClick(true);
        saveState();
        syncControls();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
      });
    });

    document.querySelectorAll("[data-now]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.drinkTimeMin = btn.dataset.now === "now" ? getDefaultDrinkMin() : Number(btn.dataset.now);
        playSwitchClick(false);
        syncControls();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
        renderNightSimulator();
      });
    });

    document.querySelectorAll("[data-bed-step]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const delta = Number(btn.dataset.bedStep);
        state.bedtimeMin = Math.max(1260, Math.min(1620, state.bedtimeMin + delta));
        playSwitchClick(true);
        saveState();
        syncControls();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
      });
    });

    document.querySelectorAll("[data-drink-step]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const delta = Number(btn.dataset.drinkStep);
        const cur = Calc.toNightAxis(state.drinkTimeMin);
        state.drinkTimeMin = Math.max(360, Math.min(1560, cur + delta));
        playSwitchClick(false);
        syncControls();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
        renderNightSimulator();
      });
    });

    document.querySelectorAll("[data-hl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.halfLife = Number(btn.dataset.hl);
        saveState();
        syncControls();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
        renderNightSimulator();
      });
    });

    document.querySelectorAll("[data-prof]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.profile = btn.dataset.prof;
        saveState();
        syncControls();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
        renderNightSimulator();
      });
    });

    const tw = document.getElementById("teen-weight");
    if (tw) {
      tw.addEventListener("input", () => {
        const v = Number(tw.value);
        if (v >= 25 && v <= 120) {
          state.teenWeight = v;
          saveState();
          syncControls();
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

    document.getElementById("btn-tug-switch")?.addEventListener("click", () => {
      if (stage) stage.tugCord();
      else handlePullCordToggle();
    });
    document.getElementById("btn-stage-detail")?.addEventListener("click", () => {
      const d = getSelectedDrink();
      if (d) openDrinkDrawer(d.id);
    });

    document.querySelectorAll("[data-scene-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.sceneId;
        state.selectedDrinkId = id;
        playSwitchClick(false);
        saveState();
        renderStageAndClock();
        renderMyStatusStrip();
        renderShelf();
        renderNightSimulator();
        showToast("선택한 AI 검증 사례를 침실 무대에 올렸습니다. ‘원문·근거·곡선’에서 상세 확인하세요.");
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

    document.querySelectorAll("[data-night-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.nightSimId = btn.dataset.nightId;
        renderNightSimulator();
      });
    });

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
      }
    });

    // Item 16: Browser back button closes open drawer instead of navigating away
    window.addEventListener("popstate", () => {
      const dOpen = !document.getElementById("drawer-backdrop")?.hidden;
      const tOpen = !document.getElementById("tray-backdrop")?.hidden;
      if (dOpen || tOpen) {
        pushedDrawerHistory = false;
        closeDrinkDrawer(true);
        closeTrayDrawer(true);
        if (lastFocusBeforeDrawer && typeof lastFocusBeforeDrawer.focus === "function") {
          try {
            lastFocusBeforeDrawer.focus();
          } catch (_) {}
          lastFocusBeforeDrawer = null;
        }
      }
    });

    // B15: Refresh live "현재 체내 잔량" & day labels once per minute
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
        onPullCord: handlePullCordToggle,
      });
    }
  }

  async function loadData() {
    const banner = document.getElementById("status-banner");
    const slowTimer = setTimeout(() => {
      if (banner && !state.data) {
        banner.hidden = false;
        banner.textContent = "음료 목록을 불러오고 있습니다…";
      }
    }, 1200);

    try {
      const resp = await fetch("./data.json", { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      state.data = await resp.json();
      clearTimeout(slowTimer);
      if (banner) banner.hidden = true;
      syncControls();
      renderStageAndClock(true);
      renderMyStatusStrip();
      renderShelf();
      renderFactVisual();
      renderNightSimulator();
      if (state.openDrinkId) {
        openDrinkDrawer(state.openDrinkId);
      }
    } catch (err) {
      clearTimeout(slowTimer);
      if (banner) {
        banner.hidden = false;
        banner.innerHTML = `<span>음료 데이터를 불러오지 못했습니다. 네트워크나 파일 경로를 확인해 주세요.</span>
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
