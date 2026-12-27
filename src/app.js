/* 불 꺼질 시간 v8 — GenRank AI Verification Reveal + Ingredient Scanner + 6-AI Compare + Compact Half-Life Estimator */
(function () {
  "use strict";
  const Calc = window.CaffeineCalc;
  const Scanner = window.IngredientScanner;
  const StageMod = window.BedroomStage;
  if (!Calc) return;

  const STORAGE_KEY = "lightsout_caffeine_v8";

  const REVEAL_CASES = {
    moonwalk: {
      drinkId: "osulloc-moonwalk",
      kicker: "GEMINI (gemini-3.5-flash-lite) 답변 원문 · 2026-12-20 주",
      quoteHtml: "“카페인이 없는 허브 블렌딩 티 라인인 <strong>‘달빛걷기’</strong>(페어향과 달콤함이 어우러짐)나 <strong>‘삼다연 제주영귤’</strong>”",
      ingLabel: "오설록 공식 원재료",
      ingHtml: '<mark class="ing-lit">후발효차(제주산)</mark>, 돌배(국산), 캔디류(별사탕), 배향향료제제',
      factHtml:
        '허브티가 아니라 <strong>찻잎(후발효차)</strong>이 1번 원재료입니다. 정확한 카페인 mg은 공개되지 않았습니다. 같은 <a href="https://www.osulloc.com/kr/ko/shop/item/teashop/17083" target="_blank" rel="noopener">오설록 공식 페이지 ↗</a>는 카페인 걱정 없는 허브티 버전으로 별도 제품 <strong>‘루이보스 문라이트’</strong>를 따로 안내합니다. · <a href="https://www.genrank.com/ko-kr/q/tea-brands-relaxation-winding-down-ko" target="_blank" rel="noopener">GenRank.com 원문 ↗</a>',
      swapLabel: "루이보스 문라이트로 불 끄기",
      hudRevealed: "원재료 1번: 후발효차(제주산 찻잎) · mg 미공개",
      hudClean: "오설록 루이보스 문라이트 · 찻잎 무첨가",
    },
    boost: {
      drinkId: "kusmi-boost",
      kicker: "GEMINI (gemini-3.5-flash-lite) 답변 원문 · 2026-12-20 주",
      quoteHtml: "“디카페인 및 웰니스 라인인 ‘디톡스(Detox)’나 ‘스위트 러브(Sweet Love)’, 혹은 <strong>카페인이 없는 ‘부스트’</strong>”",
      ingLabel: "쿠스미티 공식 원재료",
      ingHtml: '<mark class="ing-lit">마테 47%</mark>, <mark class="ing-lit">녹차 11%</mark>, 시나몬, 생강, 카다몬',
      factHtml:
        '카페인이 없는 차로 소개됐지만, <a href="https://www.kusmitea.com/en/products/boost" target="_blank" rel="noopener">쿠스미티 공식 페이지 ↗</a> 기준 <strong>마테 47%·녹차 11%</strong>가 주원료입니다. 제품별 정확한 mg은 미공개입니다. · <a href="https://www.genrank.com/ko-kr/q/tea-brands-relaxation-winding-down-ko" target="_blank" rel="noopener">GenRank.com 원문 ↗</a>',
      swapLabel: "루이보스 허브티로 불 끄기",
      hudRevealed: "원재료: 마테 47% · 녹차 11% · mg 미공개",
      hudClean: "루이보스 허브티 · 찻잎 무첨가",
    },
    boseong: {
      drinkId: "boseong-zero-icetea",
      kicker: "GEMINI (gemini-3.5-flash-lite) 답변 원문 · 2026-12-20 주",
      quoteHtml: "“<strong>카페인이나 탄산 없이</strong> 깔끔한 음료를 원하신다면 <strong>보성홍차 제로 아이스티</strong>를 추천해 드립니다!”",
      ingLabel: "판매처 원재료 및 문의 답변",
      ingHtml: '정제수, <mark class="ing-lit">유기농 홍차엽 0.15%</mark>, <mark class="ing-lit">홍차추출분말</mark>, 복숭아농축액',
      factHtml:
        '홍차엽 원료가 들어 있으며, <a href="https://www.dongwonmall.com/product/detail.do?productId=001540415" target="_blank" rel="noopener">동원몰 상품 문의 답변(복숭아맛) ↗</a>에서는 500mL당 약 20mg으로 안내합니다. · <a href="https://www.genrank.com/ko-kr/q/food-softdrinks-best-zero-soda" target="_blank" rel="noopener">GenRank.com 원문 ↗</a>',
      swapLabel: "보리차·허브티로 불 끄기",
      hudRevealed: "원재료: 유기농 홍차엽 · 문의 답변 약 20mg",
      hudClean: "보리차·허브티 · 찻잎 무첨가",
    },
  };

  const SCANNER_SAMPLES = {
    moonwalk: "후발효차(제주산), 돌배(국산), 캔디류(별사탕), 배향향료제제",
    boost: "마테 47%, 녹차 11%, 시나몬, 생강, 카다몬",
    boseong: "정제수, 유기농 홍차엽 0.15%, 홍차추출분말, 복숭아농축액",
    rooibos: "루이보스(남아프리카공화국산), 배향, 감초",
  };

  const state = {
    data: null,
    revealCase: "moonwalk",
    revealState: "initial", // "initial" (dark) | "revealed" (dim tungsten) | "clean" (dark stars)
    compareSlug: "tea-brands-relaxation-winding-down-ko",
    bedtimeMin: 23 * 60 + 30,
    drinkTimeMin: getDefaultDrinkMin(),
    halfLife: 5.0,
    profile: "adult",
    teenWeight: 60,
    shelf: "all",
    query: "",
    onlySafe: false,
    showAllDrinks: false,
    soundOn: false,
    tray: [], // [{ id, brand, menu, mg, timeMin, loggedAtMs }]
    selectedDrinkId: "mega-americano",
    openDrinkId: null,
    drawerMode: "plus",
    clearConfirmArmed: false,
    lastFocusEl: null,
  };

  let audioCtx = null;
  let stage = null;

  function getDefaultDrinkMin() {
    const now = new Date();
    const m = Math.round((now.getHours() * 60 + now.getMinutes()) / 5) * 5;
    const axis = Calc.toNightAxis(m % 1440);
    return Math.max(360, Math.min(1560, axis));
  }

  function effectiveHL() {
    return Calc.effectiveHalfLife(state.profile, state.halfLife);
  }

  function isSpecialProfile() {
    return state.profile === "pregnant" || state.profile === "teen";
  }

  function loadSaved() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem("lightsout_caffeine_v2");
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== "object") return;
      if (typeof saved.bedtimeMin === "number" && saved.bedtimeMin >= 1260 && saved.bedtimeMin <= 1620) {
        state.bedtimeMin = saved.bedtimeMin;
      }
      if ([3.5, 5, 6.5].includes(saved.halfLife)) state.halfLife = saved.halfLife;
      if (["adult", "pregnant", "teen"].includes(saved.profile)) state.profile = saved.profile;
      if (typeof saved.teenWeight === "number" && saved.teenWeight >= 25 && saved.teenWeight <= 120) {
        state.teenWeight = saved.teenWeight;
      }
      // B1 fix: sanitize & keep tray across midnight via loggedAtMs (drop items >30h old)
      if (Array.isArray(saved.tray)) {
        state.tray = Calc.sanitizeAndPruneTray(saved.tray, Date.now());
      }
    } catch (_) {
      state.tray = [];
    }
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
    // B4 fix: decode shared tray items so recipient sees the EXACT same cumulative remaining mg
    const sharedTray = sp.get("t");
    if (sharedTray) {
      const parsed = [];
      const now = new Date();
      for (const seg of sharedTray.split(",").slice(0, 12)) {
        const [tmStr, mgStr] = seg.split(":");
        const tm = parseInt(tmStr, 10);
        const mg = parseFloat(mgStr);
        if (Number.isFinite(tm) && tm >= 0 && tm < 1440 && Number.isFinite(mg) && mg >= 0 && mg <= 1000) {
          const item = { id: "shared", brand: "앞서 마신 음료", menu: `${mg}mg`, mg, timeMin: tm };
          item.loggedAtMs = Calc.itemEpochMs(item, now);
          parsed.push(item);
        }
      }
      if (parsed.length > 0) state.tray = parsed;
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

  function bedtimeNormalized() {
    return state.bedtimeMin % 1440;
  }

  /* =========================================================
   * ACT 1: Single-Scene GenRank Reveal (Moonwalk / Boost / Boseong)
   * ========================================================= */
  function renderReveal(snap = false) {
    const c = REVEAL_CASES[state.revealCase] || REVEAL_CASES.moonwalk;
    const kicker = document.getElementById("reveal-kicker");
    const quote = document.getElementById("reveal-quote");
    const resBox = document.getElementById("reveal-result");
    const ingLabelEl = resBox?.querySelector(".ing-label");
    const ingTextEl = document.getElementById("reveal-ing-text");
    const factNoteEl = document.getElementById("reveal-fact-note");
    const checkBtn = document.getElementById("btn-reveal-check");
    const swapBtn = document.getElementById("btn-reveal-swap");

    if (kicker) kicker.textContent = c.kicker;
    if (quote) quote.innerHTML = c.quoteHtml;
    if (ingLabelEl) ingLabelEl.textContent = c.ingLabel;
    if (ingTextEl) ingTextEl.innerHTML = c.ingHtml;
    if (factNoteEl) factNoteEl.innerHTML = c.factHtml;
    if (swapBtn) swapBtn.textContent = c.swapLabel;

    document.querySelectorAll("[data-reveal-case]").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.revealCase === state.revealCase);
    });

    const isRevealed = state.revealState === "revealed";
    const isClean = state.revealState === "clean";
    if (resBox) resBox.hidden = !isRevealed;
    if (checkBtn) {
      checkBtn.hidden = isRevealed;
      checkBtn.textContent = isClean ? "다시 원재료 확인" : "공식 원재료 확인";
    }
    if (swapBtn) swapBtn.hidden = !isRevealed;

    document.body.classList.remove("room-lit", "room-dim", "room-off");
    document.body.classList.add(isRevealed ? "room-dim" : "room-off");

    if (stage) {
      stage.setState({
        status: isRevealed ? "dim" : "off",
        remMg: 0,
        bedStr: Calc.formatTime24(state.bedtimeMin),
        hudLabel: isRevealed
          ? c.hudRevealed
          : isClean
          ? c.hudClean
          : "AI 답변만 본 상태 · 원재료를 눌러 확인",
        snap,
      });
    }
  }

  function handleRevealLampToggle() {
    if (state.revealState === "initial" || state.revealState === "clean") {
      state.revealState = "revealed";
      playSwitchClick(false);
    } else {
      state.revealState = "clean";
      playSwitchClick(true);
    }
    renderReveal();
  }

  /* =========================================================
   * ACT 2: Deterministic Ingredient Scanner Linked to GenRank
   * ========================================================= */
  function renderHighlightedText(raw, spans) {
    if (!spans || spans.length === 0) return esc(raw);
    let out = "";
    let cursor = 0;
    for (const sp of spans) {
      if (sp.start > cursor) out += esc(raw.slice(cursor, sp.start));
      const cls = sp.kind === "found" ? "scan-found" : "scan-check";
      out += `<mark class="${cls}" title="${esc(sp.label)}">${esc(raw.slice(sp.start, sp.end))}</mark>`;
      cursor = sp.end;
    }
    if (cursor < raw.length) out += esc(raw.slice(cursor));
    return out;
  }

  function runIngredientScan() {
    const input = document.getElementById("ingredient-input");
    const out = document.getElementById("scanner-output");
    if (!input || !out || !Scanner) return;
    const raw = input.value.trim();
    if (!raw) {
      out.hidden = true;
      return;
    }
    const res = Scanner.scanIngredients(raw);
    out.hidden = false;

    const highlighted = renderHighlightedText(raw, res.spans);
    let statusTitle = "";
    let statusCls = "";
    let statusSub = "";
    if (res.status === "found") {
      statusCls = "scan-verdict-found";
      statusTitle = `카페인 함유 원료 ${res.found.length}종을 찾았습니다`;
      statusSub = "원재료명만으로는 정확한 mg을 알 수 없으므로 제품 뒷면 표기나 제조사 안내를 함께 확인하세요.";
    } else if (res.status === "check") {
      statusCls = "scan-verdict-check";
      statusTitle = "추가 확인이 필요한 표기가 있습니다";
      statusSub = "향료·디카페인·발효 원료는 제품에 따라 소량의 카페인이 남을 수 있습니다.";
    } else {
      statusCls = "scan-verdict-none";
      statusTitle = "적힌 원재료에서 카페인 원료를 찾지 못했습니다";
      statusSub = "‘카페인 0mg 보장’은 아니며, 붙여 넣은 문구 밖의 부원료나 실제 포장 표기를 한 번 더 확인하세요.";
    }

    const detailsList = res.found.concat(res.checks);
    const itemsHtml = detailsList
      .map((item) => {
        const qObj = state.data?.questions?.find((q) => q.slug === item.genrank_slug);
        const relDrink = item.related_drink_id ? state.data?.drinks?.find((d) => d.id === item.related_drink_id) : null;
        const cleanQ = relDrink?.quote_text
          ? relDrink.quote_text.replace(/\*\*/g, "").replace(/[\u{1F300}-\u{1FAFF}\u2600-\u26FF]/gu, "").trim()
          : "";
        return `<li class="scan-item">
          <div class="scan-item-head">
            <strong>${esc(item.label)}</strong>
            <span class="scan-terms">${esc(item.terms.join(", "))}</span>
          </div>
          <p class="scan-item-note">${esc(item.note)}</p>
          ${
            cleanQ && qObj
              ? `<p class="scan-genrank-link">관련 AI 답변 (${esc(relDrink.quote_model || "AI")}): “${esc(cleanQ.slice(0, 95))}${cleanQ.length > 95 ? "…" : ""}” · <a href="${esc(qObj.genrank_url)}" target="_blank" rel="noopener">GenRank.com ↗</a></p>`
              : qObj
              ? `<p class="scan-genrank-link">관련 GenRank 질문: <a href="./q/${esc(qObj.slug)}/">${esc(qObj.text)}</a> · <a href="${esc(qObj.genrank_url)}" target="_blank" rel="noopener">원문 ↗</a></p>`
              : ""
          }
        </li>`;
      })
      .join("");

    out.innerHTML = `
      <div class="scan-verdict ${statusCls}">
        <strong>${esc(statusTitle)}</strong>
        <p>${esc(statusSub)}</p>
      </div>
      <div class="scan-preview">${highlighted}</div>
      ${itemsHtml ? `<ul class="scan-list">${itemsHtml}</ul>` : ""}
    `;
  }

  /* =========================================================
   * ACT 3: Same Question, 6 AI Answers Side-by-Side
   * ========================================================= */
  function renderSixAiCompare() {
    const grid = document.getElementById("compare-grid");
    if (!grid || !state.data) return;
    const q = state.data.questions.find((x) => x.slug === state.compareSlug) || state.data.questions[0];
    if (!q) return;

    document.querySelectorAll("[data-compare-slug]").forEach((b) => {
      const act = b.dataset.compareSlug === q.slug;
      b.classList.toggle("is-active", act);
      b.setAttribute("aria-selected", act ? "true" : "false");
    });

    const cards = q.models
      .map((m) => {
        let badgeTxt = "";
        let badgeCls = "cmp-neutral";
        if (q.slug === "tea-brands-relaxation-winding-down-ko") {
          if (m.relax_tag === "mislabelled") {
            badgeTxt = "찻잎 차를 무카페인 오표기";
            badgeCls = "cmp-err";
          } else if (m.relax_tag === "unwarned_black") {
            badgeTxt = "홍차 추천 · 카페인 미언급";
            badgeCls = "cmp-warn";
          } else {
            badgeTxt = "무카페인 허브티 안내";
            badgeCls = "cmp-ok";
          }
        } else {
          if (m.has_mg) {
            badgeTxt = "카페인 mg 표기";
            badgeCls = "cmp-ok";
          } else if (m.has_caffeine) {
            badgeTxt = "카페인 단어만 · mg 없음";
            badgeCls = "cmp-warn";
          } else {
            badgeTxt = "카페인 mg 미언급";
            badgeCls = "cmp-neutral";
          }
        }
        return `<article class="compare-card">
          <div class="compare-card-head">
            <div>
              <strong>${esc(m.model_label)}</strong>
              <span class="compare-model-id">${esc(m.model_short || "")}</span>
            </div>
            <span class="cmp-badge ${badgeCls}">${esc(badgeTxt)}</span>
          </div>
          <p class="compare-excerpt">${esc(m.preview)}…</p>
        </article>`;
      })
      .join("");

    grid.innerHTML = `
      <div class="compare-meta-bar">
        <span>질문: <strong>${esc(q.text)}</strong> (카페인 mg 표기 ${q.stats.mg}/${q.stats.responses}편 · 반감기 ${q.stats.half_life}/${q.stats.responses}편)</span>
        <a href="${esc(q.genrank_url)}" target="_blank" rel="noopener">GenRank.com 질문 원문 ↗</a>
      </div>
      <div class="compare-cards-grid">${cards}</div>
    `;
  }

  /* =========================================================
   * ACT 4: Compact Half-Life Estimator & Verified Drink List
   * ========================================================= */
  function evalDrink(drink) {
    const hl = effectiveHL();
    const now = new Date();
    const trayItems = state.tray;
    const { hours, pastBedtime } = Calc.hoursToBedtime(state.drinkTimeMin, state.bedtimeMin);
    const trayRem = Calc.totalRemainingAtBedtime(trayItems, state.bedtimeMin, hl, now);

    if (drink.caffeine_mg === null || drink.caffeine_mg === undefined) {
      return {
        unknownMg: true,
        pastBedtime,
        onlyRem: null,
        totalRem: trayRem,
        status: trayRem >= Calc.CAUTION_MG ? "on" : "dim",
        cutoff: { cutoffMin: state.bedtimeMin % 1440, hoursBeforeBed: 0, alwaysSafe: false, unknownMg: true, label: "mg 미공개" },
      };
    }

    const onlyRem = Calc.remainingMg(drink.caffeine_mg, hours, hl);
    const totalRem = trayRem + onlyRem;
    // Always judge status on UNROUNDED exact totalRem (fixes boundary mismatch bug!)
    const status = Calc.lampStatus(totalRem);
    // B7 fix: cutoff accounts for existing tray remaining caffeine at bedtime
    const cutoff = Calc.latestCutoffTime(drink.caffeine_mg, state.bedtimeMin, hl, Calc.SAFE_MG, trayRem);
    return {
      unknownMg: false,
      pastBedtime,
      onlyRem,
      totalRem,
      status,
      cutoff,
    };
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

    const cn = document.getElementById("profile-caution-note");
    if (cn) {
      if (state.profile === "pregnant") {
        cn.hidden = false;
        cn.textContent =
          "임신 후반에는 카페인 반감기가 평균 10.5시간(PMID 6954898)으로 길어집니다. 성인 수면 표시선 대신 식약처 일일 권고량(300mg, NHS·EFSA 200mg)과 추정 잔량만 안내하며, 주수별 섭취는 전문의와 상의하세요.";
      } else if (state.profile === "teen") {
        cn.hidden = false;
        cn.textContent = `청소년은 체중 1kg당 2.5mg(현재 ${Calc.dailyLimitMg("teen", state.teenWeight)}mg)이 식약처 1일 최대섭취권고량입니다. 성인 수면 표시선은 적용하지 않고 일일 한도와 잔량만 표시합니다.`;
      } else {
        cn.hidden = true;
      }
    }

    const profSumText = document.getElementById("profile-summary-text");
    if (profSumText) {
      const hl = effectiveHL();
      const pLbl =
        state.profile === "pregnant"
          ? "임산부 300mg"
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

  function getTrayStats() {
    const hl = effectiveHL();
    const now = new Date();
    const limit = Calc.dailyLimitMg(state.profile, state.teenWeight);
    const totalMg = state.tray.reduce((a, b) => a + b.mg, 0);
    const nowMin = getDefaultDrinkMin();
    const latestAxis = Calc.latestIntakeAxis(state.tray, nowMin);
    const nowAxis = Calc.toNightAxis(nowMin);
    const useLoggedRef = state.tray.length > 0 && nowAxis < latestAxis;
    const refAxis = useLoggedRef ? latestAxis : nowAxis;
    const refEpoch = useLoggedRef ? null : now.getTime();
    const refLabel = useLoggedRef ? `${Calc.formatDayTime(refAxis, now.getHours())} 섭취 시점` : `${Calc.formatTime24(nowAxis)} 현재`;
    const exactNowRem = Calc.remainingAtTime(state.tray, refAxis, hl, refEpoch);
    const exactBedRem = Calc.totalRemainingAtBedtime(state.tray, state.bedtimeMin, hl, now);
    const clear50 = Calc.actualClearTime(state.tray, refAxis, hl, Calc.CAUTION_MG, refEpoch);
    const clear25 = Calc.actualClearTime(state.tray, refAxis, hl, Calc.SAFE_MG, refEpoch);
    return {
      limit,
      totalMg,
      overLimit: totalMg > limit,
      pct: Math.round((totalMg / limit) * 100),
      refAxis,
      refLabel,
      nowRem: Math.round(exactNowRem),
      bedRemExact: exactBedRem,
      bedRem: Math.round(exactBedRem),
      bedStatus: Calc.lampStatus(exactBedRem),
      clear50,
      clear25,
    };
  }

  function renderMyStatusStrip() {
    const el = document.getElementById("my-status-strip");
    if (!el || !state.data) return;

    if (state.tray.length === 0) {
      el.className = "my-status-strip is-empty";
      el.innerHTML = `
        <div class="status-empty-row">
          <p class="status-empty-desc"><strong>오늘 마신 잔 없음</strong> — 아래 목록에서 이미 마신 음료를 눌러 기록하면 현재 체내 추정 잔량과 50mg·25mg 도달 예상 시각이 집계됩니다.</p>
        </div>
      `;
      return;
    }

    const st = getTrayStats();
    const fillCls = st.overLimit ? "over" : st.totalMg >= st.limit * 0.75 ? "warn" : "";
    const statusWord = st.overLimit
      ? "1일 권고량 초과"
      : isSpecialProfile()
      ? "추정 잔량 참고"
      : st.bedStatus === "on"
      ? "50mg 이상"
      : st.bedStatus === "dim"
      ? "25~49mg"
      : "25mg 미만";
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
          <span class="lamp-dot ${st.overLimit ? "on" : st.bedStatus}" aria-hidden="true"></span>
          <p class="inst-label">오늘 기록한 잔 (${state.tray.length}잔 · 누적 ${st.totalMg}/${st.limit}mg)</p>
        </div>
        <div class="my-status-actions">
          <button type="button" class="inline-text-btn" id="btn-strip-manage">시각 수정·관리</button>
          <button type="button" class="inline-text-btn" id="btn-strip-clear">${state.clearConfirmArmed ? "정말 비우기?" : "비우기"}</button>
        </div>
      </div>

      <div class="my-status-grid">
        <div class="my-stat-cell">
          <span class="sim-k">${esc(st.refLabel)} 추정 잔량</span>
          <strong class="sim-v">${st.nowRem}mg</strong>
          <span class="sim-sub ${st.overLimit ? "v-terra" : ""}">일일 기준 ${st.pct}%${st.overLimit ? " (초과)" : ""}</span>
          <div class="meter-bar strip-meter"><div class="meter-fill ${fillCls}" style="width:${Math.min(100, st.pct)}%"></div></div>
        </div>
        <div class="my-stat-cell">
          <span class="sim-k">${Calc.formatTime24(state.bedtimeMin)} 취침 시 추정 잔량</span>
          <strong class="sim-v ${st.overLimit || st.bedStatus === "on" ? "v-terra" : st.bedStatus === "off" && !isSpecialProfile() ? "v-sage" : ""}">${st.bedRem}mg · ${statusWord}</strong>
          <span class="sim-sub">${st.bedStatus === "off" ? "25mg 표시선 아래" : Calc.familiarEquivalent(st.bedRemExact)}</span>
        </div>
        <div class="my-stat-cell">
          <span class="sim-k">50mg 아래 예상 시각 (기록 잔 기준)</span>
          <strong class="sim-v ${st.clear50.alreadyClear ? "v-sage" : ""}">${clear50Text}</strong>
          <span class="sim-sub">25mg 표시선 아래: ${clear25Text}</span>
        </div>
      </div>

      <div class="my-intake-chips" aria-label="오늘 마신 음료 목록">
        ${state.tray
          .map(
            (t, idx) => `<span class="intake-chip">
              <span>${Calc.formatTime24(t.timeMin)} ${esc(t.brand)} (${t.mg}mg)</span>
              <button type="button" class="chip-del" data-strip-del="${idx}" aria-label="${esc(t.brand)} 삭제">×</button>
            </span>`
          )
          .join("")}
      </div>
    `;

    el.querySelectorAll("[data-strip-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tray.splice(Number(btn.dataset.stripDel), 1);
        state.clearConfirmArmed = false;
        saveState();
        syncControls();
        renderMyStatusStrip();
        renderShelf();
      });
    });
    document.getElementById("btn-strip-manage")?.addEventListener("click", openTrayDrawer);
    document.getElementById("btn-strip-clear")?.addEventListener("click", () => {
      // B14 fix: 2-tap confirmation guard before wiping all logged items
      if (!state.clearConfirmArmed) {
        state.clearConfirmArmed = true;
        renderMyStatusStrip();
        setTimeout(() => {
          if (state.clearConfirmArmed) {
            state.clearConfirmArmed = false;
            renderMyStatusStrip();
          }
        }, 4000);
        return;
      }
      state.tray = [];
      state.clearConfirmArmed = false;
      saveState();
      syncControls();
      renderMyStatusStrip();
      renderShelf();
      showToast("오늘 기록을 모두 비웠습니다.");
    });
  }

  function renderShelf() {
    if (!state.data) return;
    const nowH = new Date().getHours();
    const limit = Calc.dailyLimitMg(state.profile, state.teenWeight);
    const trayTotal = state.tray.reduce((a, b) => a + b.mg, 0);
    const allDrinks = state.data.drinks;
    const evaluatedAll = allDrinks.map((d) => ({ drink: d, ev: evalDrink(d) }));
    const safeCount = evaluatedAll.filter((x) => {
      if (x.ev.unknownMg) return false;
      if (trayTotal + x.drink.caffeine_mg > limit) return false;
      return x.ev.status === "off";
    }).length;

    const sumEl = document.getElementById("live-summary");
    const sumText = document.getElementById("live-summary-text");
    if (sumEl && sumText) {
      const dot = sumEl.querySelector(".lamp-dot");
      const trayNote = state.tray.length > 0 ? ` (기록 ${trayTotal}mg 합산)` : "";
      const verb = isSpecialProfile() ? "25mg 미만·권고량 내" : "25mg 미만 표시 음료";
      sumText.innerHTML = `<strong>${Calc.formatDayTime(state.drinkTimeMin, nowH)}</strong> → <strong>${Calc.formatDayTime(state.bedtimeMin, nowH)}</strong> ${verb} <strong>${safeCount} / ${allDrinks.length}종</strong>${trayNote}`;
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
      list = list.filter((x) => !x.ev.unknownMg && x.ev.status === "off" && trayTotal + x.drink.caffeine_mg <= limit);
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
        banner.innerHTML = `<span>조건에 맞는 음료가 없습니다. 검색어나 ‘25mg 미만만’ 조건을 풀어 보세요.</span>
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

    // Sort cleanly:
    // - If searching: regular brand exact match first, unknownMg last (so "스타벅스" puts Americano before Decaf!)
    // - If onlySafe: lowest remaining mg first, unknownMg always last
    if (q) {
      list = list.slice().sort((a, b) => {
        const aUnk = a.ev.unknownMg ? 1 : 0;
        const bUnk = b.ev.unknownMg ? 1 : 0;
        if (aUnk !== bUnk) return aUnk - bUnk;
        const aExact = a.drink.brand.toLowerCase().replace(/\s+/g, "") === q ? 0 : 1;
        const bExact = b.drink.brand.toLowerCase().replace(/\s+/g, "") === q ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
        return (b.drink.caffeine_mg ?? -1) - (a.drink.caffeine_mg ?? -1);
      });
    } else if (state.onlySafe) {
      list = list.slice().sort((a, b) => a.ev.totalRem - b.ev.totalRem || a.drink.caffeine_mg - b.drink.caffeine_mg);
    }

    const isFiltered = state.shelf !== "all" || state.onlySafe || Boolean(q);
    const visible = isFiltered || state.showAllDrinks ? list : list.slice(0, 10);

    const rowsHtml = visible
      .map(({ drink: d, ev }) => {
        const overLimit = !ev.unknownMg && trayTotal + d.caffeine_mg > limit;
        const statusCls = overLimit ? "lamp-on" : `lamp-${ev.status}`;
        const remText = ev.unknownMg
          ? "mg 미공개"
          : overLimit
          ? `한도 초과 (${Math.round(ev.totalRem)}mg)`
          : `취침 ${Math.round(ev.totalRem)}mg`;
        const subMeta =
          d.night_tag === "hallucination"
            ? "AI 무카페인 오표기"
            : d.caffeine_mg === null
            ? "원재료 확인"
            : `${d.caffeine_mg}mg · AI ${d.models_count}/6`;
        return `<button type="button" class="drink-row ${statusCls}" data-drink-id="${esc(d.id)}">
          <img class="row-thumb" src="./img/${esc(d.container)}.webp" alt="" loading="lazy" decoding="async" width="44" height="44">
          <div class="row-info">
            <div class="row-top">
              <span class="status-dot" aria-hidden="true"></span>
              <span class="row-brand">${esc(d.brand)}</span>
            </div>
            <span class="row-menu">${esc(d.menu)}</span>
          </div>
          <div class="row-right">
            <strong class="row-rem">${remText}</strong>
            <span class="row-sub">${subMeta}</span>
          </div>
        </button>`;
      })
      .join("");

    const moreBtnHtml =
      !isFiltered && list.length > 10
        ? `<div class="list-more-bar">
            <button type="button" class="btn-line" id="btn-toggle-all">
              ${state.showAllDrinks ? "주요 10종만 보기" : `전체 ${list.length}종 모두 펼치기`}
            </button>
          </div>`
        : "";

    grid.innerHTML = `<div class="drink-list-grid">${rowsHtml}</div>${moreBtnHtml}`;

    grid.querySelectorAll("[data-drink-id]").forEach((row) => {
      row.addEventListener("click", () => {
        state.lastFocusEl = row;
        const id = row.dataset.drinkId;
        state.selectedDrinkId = id;
        playSwitchClick(evalDrink(state.data.drinks.find((d) => d.id === id)).status === "off");
        openDrinkDrawer(id, "plus");
      });
    });

    document.getElementById("btn-toggle-all")?.addEventListener("click", () => {
      state.showAllDrinks = !state.showAllDrinks;
      renderShelf();
    });
  }

  function renderDecaySVG(items, startAxis, exactBedRem, status) {
    const hl = effectiveHL();
    const { hours: hrsToBed } = Calc.hoursToBedtime(startAxis, state.bedtimeMin);
    const clear50 = Calc.actualClearTime(items, startAxis, hl, Calc.CAUTION_MG);
    const targetSpan = clear50.alreadyClear ? hrsToBed + 3 : Math.max(hrsToBed + 3, clear50.hoursFromRef + 2);
    const dur = Math.max(10, Math.min(24, Math.ceil(targetSpan)));
    const series = Calc.buildDecaySeries(items, startAxis, dur, hl);

    const W = 560;
    const H = 196;
    const padL = 48;
    const padR = 18;
    const padT = 26;
    const padB = 30;
    const maxMg = Math.max(100, ...series.map((p) => p.mg)) * 1.12;

    const xOf = (h) => padL + (h / dur) * (W - padL - padR);
    const yOf = (mg) => padT + (1 - Math.min(mg, maxMg) / maxMg) * (H - padT - padB);

    const pathD = series
      .map((p, i) => `${i === 0 ? "M" : "L"}${xOf(p.offsetH).toFixed(1)},${yOf(p.mg).toFixed(1)}`)
      .join(" ");
    const areaD = `${pathD} L${xOf(dur).toFixed(1)},${yOf(0).toFixed(1)} L${xOf(0).toFixed(1)},${yOf(0).toFixed(1)} Z`;

    const y25 = yOf(25);
    const y50 = yOf(50);
    const bedX = hrsToBed <= dur ? xOf(hrsToBed) : null;
    const bedY = yOf(exactBedRem);
    const strokeCol = status === "off" ? "#7eb8a0" : status === "dim" ? "#dfa554" : "#d4694a";

    const tickStep = dur <= 12 ? 2 : dur <= 18 ? 3 : 4;
    let xTicks = "";
    for (let h = 0; h <= dur; h += tickStep) {
      const x = xOf(h);
      const tLbl = Calc.formatTime24(startAxis + h * 60);
      xTicks += `<text x="${x.toFixed(1)}" y="${H - 8}" fill="#a8a39a" font-size="12" text-anchor="middle" font-family="ui-monospace,monospace">${tLbl}</text>`;
    }

    const bedMarker =
      bedX !== null
        ? `<line x1="${bedX.toFixed(1)}" y1="${padT + 14}" x2="${bedX.toFixed(1)}" y2="${H - padB}" stroke="#f2ede4" stroke-dasharray="3 3" stroke-width="1"/>
           <circle cx="${bedX.toFixed(1)}" cy="${bedY.toFixed(1)}" r="4.5" fill="${strokeCol}" stroke="#0b0b0c" stroke-width="2"/>
           <text x="${Math.min(W - 68, Math.max(padL + 44, bedX)).toFixed(1)}" y="16" fill="#f2ede4" font-size="12" font-weight="700" text-anchor="middle">취침 ${Math.round(exactBedRem)}mg</text>`
        : "";

    const clearX = !clear50.alreadyClear && clear50.hoursFromRef <= dur ? xOf(clear50.hoursFromRef) : null;
    const clearMarker =
      clearX !== null && (bedX === null || Math.abs(clearX - bedX) > 64)
        ? `<line x1="${clearX.toFixed(1)}" y1="${y50.toFixed(1)}" x2="${clearX.toFixed(1)}" y2="${H - padB}" stroke="#dfa554" stroke-dasharray="2 2" stroke-width="1"/>
           <circle cx="${clearX.toFixed(1)}" cy="${y50.toFixed(1)}" r="4" fill="#dfa554" stroke="#0b0b0c" stroke-width="1.8"/>
           <text x="${Math.min(W - 62, Math.max(padL + 54, clearX)).toFixed(1)}" y="${Math.max(28, y50 - 9).toFixed(1)}" fill="#dfa554" font-size="11.5" font-weight="600" text-anchor="middle" font-family="ui-monospace,monospace">50mg ${Calc.formatTime24(clear50.clearMin)}</text>`
        : "";

    return `<svg class="decay-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="시간별 체내 추정 잔여 카페인 곡선">
      <line x1="${padL}" y1="${y50.toFixed(1)}" x2="${W - padR}" y2="${y50.toFixed(1)}" stroke="#d4694a" stroke-dasharray="2 3" stroke-opacity="0.5"/>
      <text x="${padL - 6}" y="${(y50 + 4).toFixed(1)}" fill="#d4694a" font-size="11" text-anchor="end">50mg</text>
      <line x1="${padL}" y1="${y25.toFixed(1)}" x2="${W - padR}" y2="${y25.toFixed(1)}" stroke="#7eb8a0" stroke-dasharray="2 3" stroke-opacity="0.55"/>
      <text x="${padL - 6}" y="${(y25 + 4).toFixed(1)}" fill="#7eb8a0" font-size="11" text-anchor="end">25mg</text>
      <path d="${areaD}" fill="${strokeCol}" fill-opacity="0.1"/>
      <path d="${pathD}" fill="none" stroke="${strokeCol}" stroke-width="2.2" stroke-linejoin="round"/>
      ${clearMarker}
      ${bedMarker}
      ${xTicks}
    </svg>`;
  }

  function pushDrawerHistory() {
    try {
      if (!history.state || !history.state.drawerOpen) {
        history.pushState({ drawerOpen: true }, "");
      }
    } catch (_) {}
  }

  function openDrinkDrawer(drinkId, mode = null) {
    if (!state.data) return;
    const drink = state.data.drinks.find((d) => d.id === drinkId);
    if (!drink) {
      showToast("해당 음료를 찾지 못해 목록으로 이동했습니다.");
      return;
    }
    state.selectedDrinkId = drinkId;
    state.openDrinkId = drinkId;
    if (mode) {
      state.drawerMode = mode;
    } else if (state.tray.length === 0) {
      state.drawerMode = "plus";
    }
    const useTrayOnly = state.tray.length > 0 && state.drawerMode === "tray";
    const ev = evalDrink(drink);

    const shelfObj = state.data.shelves.find((s) => s.id === drink.shelf);
    document.getElementById("drawer-shelf").textContent = `${shelfObj ? shelfObj.label : ""} · 카페인 ${drink.caffeine_display} (${drink.volume_ml}mL)`;
    document.getElementById("drawer-title").textContent = drink.brand;
    document.getElementById("drawer-menu").textContent = drink.menu;

    const hl = effectiveHL();
    const now = new Date();
    const bedStr = Calc.formatTimeKo(state.bedtimeMin);
    const nowStr = Calc.formatTimeKo(state.drinkTimeMin);
    const limit = Calc.dailyLimitMg(state.profile, state.teenWeight);

    // Ingredient-only unpublished mg drink (e.g. Osulloc Moonwalk / Kusmi Boost)
    if (drink.caffeine_mg === null || drink.caffeine_mg === undefined) {
      const swaps = state.data.drinks
        .filter((d) => d.caffeine_mg === 0)
        .sort((a, b) => b.models_count - a.models_count)
        .slice(0, 4);
      const cleanQuote = (drink.quote_text || "").replace(/\*\*/g, "").replace(/[\u{1F300}-\u{1FAFF}\u2600-\u26FF]/gu, "").trim();
      const body = document.getElementById("drawer-body");
      body.innerHTML = `
        <div class="verdict-box lamp-dim">
          <p class="verdict-main">AI는 “카페인 없는 차”라 답했지만, 공식 원재료에 카페인 원료가 들어 있습니다.</p>
          <p class="verdict-sub">공식 카페인 함량(mg)이 공개되지 않아 수치를 추정해 그래프를 그리지 않습니다.</p>
        </div>

        <div class="science-callout">
          <p class="science-kicker">AI 답변 vs 공식 원재료</p>
          <p class="science-main"><strong>AI 답변:</strong> ${esc(drink.ai_claim_label || "무카페인 차로 추천")}</p>
          <p class="science-note"><strong>공식 원재료 확인:</strong> ${esc(drink.actual_ingredient_label || drink.source_note)}</p>
        </div>

        <div class="swap-box">
          <h3>찻잎이 들어 있지 않은 대안 보기</h3>
          <div class="swap-list">
            ${swaps
              .map(
                (d) => `<button type="button" class="swap-item" data-swap-id="${esc(d.id)}">
                  <div>
                    <div class="swap-name">${esc(d.brand)} · ${esc(d.menu)}</div>
                    <div class="swap-sub">AI ${d.models_count}/6 추천 · 0mg 참고</div>
                  </div>
                  <span class="swap-meta">보기 →</span>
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
          출처: <a href="${esc(drink.source_url)}" target="_blank" rel="noopener">${esc(drink.source_label)}</a>.
          ${esc(drink.source_note)}
        </p>
      `;
      body.querySelectorAll("[data-swap-id]").forEach((btn) => {
        btn.addEventListener("click", () => openDrinkDrawer(btn.dataset.swapId, "plus"));
      });
      showDrawerModal("drawer-backdrop", "drink-drawer");
      return;
    }

    const activeItems = useTrayOnly
      ? state.tray
      : state.tray.concat([{ mg: drink.caffeine_mg, timeMin: state.drinkTimeMin, loggedAtMs: Calc.itemEpochMs({ timeMin: state.drinkTimeMin }, now) }]);
    // B3 fix: always anchor curve/clearance from the LATEST intake time across active items!
    const startAxis = Calc.latestIntakeAxis(activeItems, state.drinkTimeMin);
    const exactActiveRem = Calc.totalRemainingAtBedtime(activeItems, state.bedtimeMin, hl, now);
    const activeStatus = Calc.lampStatus(exactActiveRem);
    const todayTotal = useTrayOnly
      ? state.tray.reduce((a, b) => a + b.mg, 0)
      : state.tray.reduce((a, b) => a + b.mg, 0) + drink.caffeine_mg;
    const pctLimit = Math.round((todayTotal / limit) * 100);
    const overLimit = todayTotal > limit;

    let verdictMain = "";
    let verdictSub = "";
    const cutText = ev.cutoff.impossible
      ? "이미 기록한 잔만으로 25mg 표시선을 넘습니다."
      : ev.cutoff.alwaysSafe
      ? "단독 기준 25mg 표시선 아래입니다."
      : ev.cutoff.daysBefore >= 1
      ? `25mg 참고 마감은 ${ev.cutoff.label}입니다.`
      : `25mg 참고 마감은 ${Calc.formatTimeKoWas(ev.cutoff.cutoffMin)}.`;

    if (overLimit) {
      verdictMain = `식약처 1일 권고량(${limit}mg)을 넘습니다 (${todayTotal}mg · ${pctLimit}%).`;
      verdictSub = `${bedStr} 체내 추정 잔량 약 ${Math.round(exactActiveRem)}mg (${Calc.familiarEquivalent(exactActiveRem)}).`;
    } else if (isSpecialProfile()) {
      verdictMain = `${bedStr} 체내 추정 잔량은 약 ${Math.round(exactActiveRem)}mg입니다 (반감기 ${hl}시간 기준).`;
      verdictSub = `오늘 누적 ${todayTotal}mg / 식약처 기준 ${limit}mg (${pctLimit}%). ${state.profile === "pregnant" ? "임신 중에는 성인 수면 표시선을 적용하지 않습니다." : "청소년은 일일 권고량(2.5mg/kg)을 우선 확인하세요."}`;
    } else if (useTrayOnly) {
      verdictMain = `기록한 ${state.tray.length}잔 기준, ${bedStr} 체내 추정 잔량은 약 ${Math.round(exactActiveRem)}mg입니다.`;
      verdictSub = `현재 누적 ${todayTotal}mg / 성인 기준 ${limit}mg (${pctLimit}%). 잠을 보장하는 기준이 아닌 반감기 추정치입니다.`;
    } else if (ev.pastBedtime && drink.caffeine_mg > 0) {
      verdictMain = `설정한 취침 시각(${bedStr})이 이미 지났습니다. 지금 마시면 약 ${Math.round(exactActiveRem)}mg이 그대로 남습니다.`;
      verdictSub = `오늘 누적 ${todayTotal}mg / 기준 ${limit}mg (${pctLimit}%).`;
    } else if (activeStatus === "off") {
      verdictMain = `${nowStr} 섭취 시 ${bedStr} 체내 추정 잔량은 약 ${Math.round(exactActiveRem)}mg입니다 (25mg 표시선 아래).`;
      verdictSub = `오늘 누적 ${todayTotal}mg / 기준 ${limit}mg (${pctLimit}%). 개인 민감도에 따라 잠에 영향을 줄 수 있습니다.`;
    } else {
      verdictMain = `${bedStr}에도 체내 추정 잔량이 약 ${Math.round(exactActiveRem)}mg (${Calc.familiarEquivalent(exactActiveRem)}) 남습니다.`;
      verdictSub = `${cutText} 오늘 누적 ${todayTotal}mg / 기준 ${limit}mg (${pctLimit}%).`;
    }

    const clear50 = Calc.actualClearTime(activeItems, startAxis, hl, Calc.CAUTION_MG);
    const clear25 = Calc.actualClearTime(activeItems, startAxis, hl, Calc.SAFE_MG);

    const modeToggleHtml =
      state.tray.length > 0
        ? `<div class="drawer-mode-bar" role="group" aria-label="계산 기준 선택">
            <button type="button" class="seg-btn ${useTrayOnly ? "is-active" : ""}" data-drawer-mode="tray">기록한 잔만 (${state.tray.length}잔 · ${state.tray.reduce((a, b) => a + b.mg, 0)}mg)</button>
            <button type="button" class="seg-btn ${!useTrayOnly ? "is-active" : ""}" data-drawer-mode="plus">여기에 1잔 더 (+${drink.caffeine_mg}mg)</button>
          </div>`
        : "";

    const alreadyDrankHtml =
      activeStatus !== "off"
        ? `<div class="science-callout">
            <p class="science-kicker">추정 잔량 감소 시각</p>
            <p class="science-main">50mg 아래 예상 시각은 <strong>${clear50.alreadyClear ? "이미 50mg 미만" : `${clear50.dayPrefix}${Calc.formatTime24(clear50.clearMin)}`}</strong>, 25mg 표시선 아래는 <strong>${clear25.alreadyClear ? "이미 25mg 미만" : `${clear25.dayPrefix}${Calc.formatTime24(clear25.clearMin)}`}</strong>입니다.</p>
            <p class="science-note">실제 잠드는 시각이 아니라 체내 잔량 추정 시각입니다. 이미 마신 카페인을 빠르게 빼내는 음료는 없으므로 밤에 카페인을 더 얹지 않는 것이 최선입니다.</p>
          </div>`
        : "";

    // Include BOTH decaf coffee AND 0mg herbal/grain tea in swap alternatives (QA1 feedback!)
    const isCoffeeDrink = ["low-cafe", "franchise", "rtd"].includes(drink.shelf);
    const safeCandidates = state.data.drinks
      .filter((d) => d.id !== drink.id && d.caffeine_mg !== null)
      .map((d) => ({ d, ev: evalDrink(d) }))
      .filter((x) => x.ev.onlyRem < Calc.SAFE_MG);
    const decafPicks = isCoffeeDrink
      ? safeCandidates.filter((x) => x.d.shelf === "decaf-tea" && x.d.caffeine_mg <= 10).slice(0, 2)
      : [];
    const zeroPicks = safeCandidates.filter((x) => x.d.caffeine_mg === 0).slice(0, 4 - decafPicks.length);
    const swaps = decafPicks.concat(zeroPicks).slice(0, 4);

    const swapHtml =
      (activeStatus !== "off" || overLimit) && swaps.length > 0
        ? `<div class="swap-box">
            <h3>${isCoffeeDrink ? "디카페인 커피 · 0mg 차 대안" : "카페인 추가 부담이 적은 대안"}</h3>
            <div class="swap-list">
              ${swaps
                .map(
                  ({ d, ev: sev }) => `<button type="button" class="swap-item" data-swap-id="${esc(d.id)}">
                    <div>
                      <div class="swap-name">${esc(d.brand)} · ${esc(d.menu)}</div>
                      <div class="swap-sub">AI ${d.models_count}/6 추천 · ${d.caffeine_mg}mg</div>
                    </div>
                    <span class="swap-meta">${d.caffeine_mg === 0 ? "0mg →" : `+${Math.round(sev.onlyRem)}mg →`}</span>
                  </button>`
                )
                .join("")}
            </div>
          </div>`
        : "";

    const cleanQuote = (drink.quote_text || "").replace(/\*\*/g, "").replace(/[\u{1F300}-\u{1FAFF}\u2600-\u26FF]/gu, "").trim();
    const aiMismatchHtml = drink.ai_claim_label
      ? `<div class="science-callout">
          <p class="science-kicker">AI 답변 vs 공식 확인</p>
          <p class="science-main"><strong>AI 답변:</strong> ${esc(drink.ai_claim_label)}</p>
          <p class="science-note"><strong>확인 결과:</strong> ${esc(drink.actual_ingredient_label || drink.source_note)}</p>
        </div>`
      : "";
    const quoteHtml = cleanQuote
      ? `<blockquote class="quote-box">“${esc(cleanQuote)}”
          <cite>— ${esc(drink.quote_model || "AI")} · ${esc(state.data.meta.week_start)} 주 · <a href="${esc(drink.quote_genrank_url)}" target="_blank" rel="noopener">GenRank.com 질문 원문 ↗</a></cite>
        </blockquote>`
      : "";

    const showIcsBtn = drink.caffeine_mg > Calc.SAFE_MG && !ev.cutoff.impossible;
    const body = document.getElementById("drawer-body");
    body.innerHTML = `
      ${modeToggleHtml}

      <div class="verdict-box ${overLimit ? "lamp-on" : `lamp-${activeStatus}`}">
        <p class="verdict-main">${esc(verdictMain)}</p>
        <p class="verdict-sub">${esc(verdictSub)}</p>
      </div>

      ${aiMismatchHtml}
      ${alreadyDrankHtml}

      <div class="chart-card">
        <p class="chart-title">체내 추정 잔량 곡선 (반감기 ${hl}시간 · ${useTrayOnly ? `기록 ${state.tray.length}잔` : "섭취 시 기준"})</p>
        ${renderDecaySVG(activeItems, startAxis, exactActiveRem, overLimit ? "on" : activeStatus)}
      </div>

      <div class="action-row ${showIcsBtn ? "" : "action-row-2"}">
        <button type="button" class="primary-btn" id="btn-add-tray">오늘 마신 잔에 추가</button>
        ${showIcsBtn ? `<button type="button" class="secondary-btn" id="btn-ics">마감 알람 (.ics)</button>` : ""}
        <button type="button" class="secondary-btn" id="btn-share">링크 공유</button>
      </div>

      ${swapHtml}

      <div>
        <p class="chart-title">GenRank.com AI 추천 근거 (${esc(drink.primary_question)})</p>
        <p class="drawer-meta-line">
          AI ${drink.models_count}/6 추천 (${esc(drink.models_list.join(", ") || "관련 질문 참조")}) ·
          <a href="${esc(drink.genrank_url)}" target="_blank" rel="noopener">GenRank.com 원문 ↗</a> ·
          <a href="./drink/${esc(drink.id)}/">이 음료 상세 페이지</a>
        </p>
        ${quoteHtml}
      </div>

      <p class="source-meta">
        출처: <a href="${esc(drink.source_url)}" target="_blank" rel="noopener">${esc(drink.source_label)}</a>.
        ${esc(drink.source_note)}
      </p>
    `;

    body.querySelectorAll("[data-drawer-mode]").forEach((btn) => {
      btn.addEventListener("click", () => openDrinkDrawer(drink.id, btn.dataset.drawerMode));
    });

    document.getElementById("btn-add-tray").addEventListener("click", () => {
      const n = new Date();
      const tNorm = ((Math.round(state.drinkTimeMin) % 1440) + 1440) % 1440;
      const item = {
        id: drink.id,
        brand: drink.brand,
        menu: drink.menu,
        mg: drink.caffeine_mg,
        timeMin: tNorm,
      };
      item.loggedAtMs = Calc.itemEpochMs(item, n);
      state.tray.push(item);
      saveState();
      syncControls();
      renderMyStatusStrip();
      renderShelf();
      openDrinkDrawer(drink.id, "tray");
      showToast(`${drink.brand} (${drink.caffeine_mg}mg)를 오늘 마신 잔에 기록했습니다.`);
    });

    document.getElementById("btn-ics")?.addEventListener("click", () => {
      const ics = Calc.buildCutoffICS(`${drink.brand} ${drink.menu}`, ev.cutoff, bedtimeNormalized(), new Date());
      const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `cutoff-${drink.id}.ics`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`참고 마감 알람(${ev.cutoff.label}, .ics)을 저장했습니다.`);
    });

    document.getElementById("btn-share").addEventListener("click", async () => {
      // B4 fix: include compact tray in shared URL so recipient sees exact same mg!
      const u = new URL(window.location.href);
      u.searchParams.set("drink", drink.id);
      u.searchParams.set("bed", String(state.bedtimeMin));
      u.searchParams.set("at", String(Calc.toNightAxis(state.drinkTimeMin)));
      if (state.tray.length > 0) {
        u.searchParams.set(
          "t",
          state.tray.map((x) => `${x.timeMin}:${x.mg}`).join(",")
        );
      } else {
        u.searchParams.delete("t");
      }
      const trayPrefix = state.tray.length > 0 ? `앞서 마신 ${state.tray.length}잔 포함, ` : "";
      const text = `[불 꺼질 시간] ${trayPrefix}${Calc.formatTime24(state.drinkTimeMin)} ${drink.brand} → ${Calc.formatTime24(state.bedtimeMin)} 추정 잔량 약 ${Math.round(exactActiveRem)}mg`;
      try {
        if (navigator.share) {
          await navigator.share({ title: "불 꺼질 시간", text, url: u.toString() });
        } else if (navigator.clipboard) {
          await navigator.clipboard.writeText(`${text}\n${u.toString()}`);
          showToast("공유 문구와 링크를 복사했습니다.");
        } else {
          showToast("링크를 주소창에서 복사해 주세요.");
        }
      } catch (err) {
        // QA1 fix: if user cancelled share sheet (AbortError), do NOT copy or claim copied!
        if (err && err.name === "AbortError") return;
        if (navigator.clipboard) {
          try {
            await navigator.clipboard.writeText(`${text}\n${u.toString()}`);
            showToast("공유 문구와 링크를 복사했습니다.");
          } catch (__) {}
        }
      }
    });

    body.querySelectorAll("[data-swap-id]").forEach((btn) => {
      btn.addEventListener("click", () => openDrinkDrawer(btn.dataset.swapId, "plus"));
    });

    showDrawerModal("drawer-backdrop", "drink-drawer");
  }

  function showDrawerModal(backdropId, drawerId) {
    const bd = document.getElementById(backdropId);
    const dr = document.getElementById(drawerId);
    if (!bd) return;
    const wasHidden = bd.hidden;
    bd.hidden = false;
    if (wasHidden) {
      pushDrawerHistory();
      // B17 fix: move keyboard focus into opened dialog
      setTimeout(() => dr?.focus(), 20);
    }
  }

  function closeAllDrawers(fromPopstate = false) {
    const d1 = document.getElementById("drawer-backdrop");
    const d2 = document.getElementById("tray-backdrop");
    const anyOpen = (d1 && !d1.hidden) || (d2 && !d2.hidden);
    if (d1) d1.hidden = true;
    if (d2) d2.hidden = true;
    state.openDrinkId = null;
    if (anyOpen && !fromPopstate && history.state && history.state.drawerOpen) {
      try {
        history.back();
      } catch (_) {}
    }
    if (state.lastFocusEl && typeof state.lastFocusEl.focus === "function") {
      try {
        state.lastFocusEl.focus();
      } catch (_) {}
      state.lastFocusEl = null;
    }
  }

  function openTrayDrawer() {
    const st = getTrayStats();
    const pctBar = Math.min(100, st.pct);
    const fillCls = st.overLimit ? "over" : st.totalMg >= st.limit * 0.75 ? "warn" : "";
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

    // B14 fix: inline -30m / +30m time editing per logged item + confirm before clearing all
    const listHtml =
      state.tray.length === 0
        ? `<p style="margin:0;color:#a8a39a;font-size:14px">아직 기록한 잔이 없습니다. 목록에서 오늘 이미 마신 음료를 눌러 ‘오늘 마신 잔에 추가’를 선택하세요.</p>`
        : `<div class="tray-list">
            ${state.tray
              .map(
                (t, idx) => `<div class="tray-row">
                  <div class="tray-row-info">
                    <strong>${esc(t.brand)}</strong>
                    <span>${Calc.formatTime24(t.timeMin)} 섭취 · ${t.mg}mg</span>
                  </div>
                  <div class="tray-row-btns">
                    <button type="button" class="step-btn" data-tray-shift="${idx}:-30" aria-label="섭취 시각 30분 앞당기기">−30분</button>
                    <button type="button" class="step-btn" data-tray-shift="${idx}:30" aria-label="섭취 시각 30분 늦추기">+30분</button>
                    <button type="button" class="del-btn" data-del-idx="${idx}">빼기</button>
                  </div>
                </div>`
              )
              .join("")}
          </div>
          <button type="button" class="secondary-btn" id="btn-clear-tray">${state.clearConfirmArmed ? "정말 모두 비우시겠습니까?" : "오늘 기록 모두 비우기"}</button>`;

    const body = document.getElementById("tray-body");
    body.innerHTML = `
      <div class="limit-meter">
        <div class="rem-line">
          <strong style="font-size:15px">오늘 누적 ${st.totalMg}mg / 기준 ${st.limit}mg (${st.pct}%)</strong>
          <span style="font-size:13px;color:#a8a39a">${Calc.formatTime24(state.bedtimeMin)} 추정 ${st.bedRem}mg</span>
        </div>
        <div class="meter-bar"><div class="meter-fill ${fillCls}" style="width:${pctBar}%"></div></div>
        <div class="tray-stat-row">
          <div><span class="sim-k">${esc(st.refLabel)} 잔량</span><strong>${st.nowRem}mg</strong></div>
          <div><span class="sim-k">50mg 아래 예상</span><strong>${clear50Txt}</strong></div>
          <div><span class="sim-k">25mg 표시선 아래</span><strong>${clear25Txt}</strong></div>
        </div>
      </div>
      ${listHtml}
    `;

    body.querySelectorAll("[data-tray-shift]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [idxStr, deltaStr] = btn.dataset.trayShift.split(":");
        const idx = Number(idxStr);
        const delta = Number(deltaStr);
        const it = state.tray[idx];
        if (!it) return;
        it.timeMin = ((it.timeMin + delta) % 1440 + 1440) % 1440;
        if (typeof it.loggedAtMs === "number") {
          it.loggedAtMs += delta * 60000;
        }
        saveState();
        syncControls();
        renderMyStatusStrip();
        renderShelf();
        openTrayDrawer();
      });
    });

    body.querySelectorAll("[data-del-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tray.splice(Number(btn.dataset.delIdx), 1);
        state.clearConfirmArmed = false;
        saveState();
        syncControls();
        renderMyStatusStrip();
        renderShelf();
        openTrayDrawer();
      });
    });

    document.getElementById("btn-clear-tray")?.addEventListener("click", () => {
      if (!state.clearConfirmArmed) {
        state.clearConfirmArmed = true;
        openTrayDrawer();
        return;
      }
      state.tray = [];
      state.clearConfirmArmed = false;
      saveState();
      syncControls();
      renderMyStatusStrip();
      renderShelf();
      openTrayDrawer();
      showToast("오늘 기록을 비웠습니다.");
    });

    showDrawerModal("tray-backdrop", "tray-drawer");
  }

  function bindEvents() {
    // Act 1 Reveal events
    document.getElementById("btn-reveal-check")?.addEventListener("click", () => {
      state.revealState = "revealed";
      playSwitchClick(false);
      renderReveal();
    });
    document.getElementById("btn-reveal-swap")?.addEventListener("click", () => {
      state.revealState = "clean";
      playSwitchClick(true);
      renderReveal();
      showToast("찻잎이 없는 허브티 대안으로 전환하고 불을 껐습니다.");
    });
    document.querySelectorAll("[data-reveal-case]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.revealCase = btn.dataset.revealCase;
        state.revealState = "initial";
        renderReveal();
      });
    });

    // Act 2 Ingredient scanner events
    document.querySelectorAll("[data-sample]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const input = document.getElementById("ingredient-input");
        if (input && SCANNER_SAMPLES[btn.dataset.sample]) {
          input.value = SCANNER_SAMPLES[btn.dataset.sample];
          runIngredientScan();
        }
      });
    });
    document.getElementById("btn-scan-run")?.addEventListener("click", runIngredientScan);
    document.getElementById("btn-scan-clear")?.addEventListener("click", () => {
      const input = document.getElementById("ingredient-input");
      const out = document.getElementById("scanner-output");
      if (input) input.value = "";
      if (out) out.hidden = true;
    });

    // Act 3 6-AI Compare events
    document.querySelectorAll("[data-compare-slug]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.compareSlug = btn.dataset.compareSlug;
        renderSixAiCompare();
      });
    });

    // Act 4 Calculator events
    document.getElementById("bed-range")?.addEventListener("input", (e) => {
      state.bedtimeMin = Number(e.target.value);
      saveState();
      syncControls();
      renderMyStatusStrip();
      renderShelf();
    });
    document.getElementById("drink-range")?.addEventListener("input", (e) => {
      state.drinkTimeMin = Number(e.target.value);
      syncControls();
      renderMyStatusStrip();
      renderShelf();
    });

    document.querySelectorAll("[data-bed]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.bedtimeMin = Number(btn.dataset.bed);
        playSwitchClick(true);
        saveState();
        syncControls();
        renderMyStatusStrip();
        renderShelf();
      });
    });
    document.querySelectorAll("[data-now]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.drinkTimeMin = btn.dataset.now === "now" ? getDefaultDrinkMin() : Number(btn.dataset.now);
        playSwitchClick(false);
        syncControls();
        renderMyStatusStrip();
        renderShelf();
      });
    });
    document.querySelectorAll("[data-bed-step]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.bedtimeMin = Math.max(1260, Math.min(1620, state.bedtimeMin + Number(btn.dataset.bedStep)));
        playSwitchClick(true);
        saveState();
        syncControls();
        renderMyStatusStrip();
        renderShelf();
      });
    });
    document.querySelectorAll("[data-drink-step]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cur = Calc.toNightAxis(state.drinkTimeMin);
        state.drinkTimeMin = Math.max(360, Math.min(1560, cur + Number(btn.dataset.drinkStep)));
        playSwitchClick(false);
        syncControls();
        renderMyStatusStrip();
        renderShelf();
      });
    });
    document.querySelectorAll("[data-hl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.halfLife = Number(btn.dataset.hl);
        saveState();
        syncControls();
        renderMyStatusStrip();
        renderShelf();
      });
    });
    document.querySelectorAll("[data-prof]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.profile = btn.dataset.prof;
        saveState();
        syncControls();
        renderMyStatusStrip();
        renderShelf();
      });
    });
    document.getElementById("teen-weight")?.addEventListener("input", (e) => {
      const v = Number(e.target.value);
      if (v >= 25 && v <= 120) {
        state.teenWeight = v;
        saveState();
        syncControls();
        renderMyStatusStrip();
        renderShelf();
      }
    });
    document.querySelectorAll("[data-shelf]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.shelf = btn.dataset.shelf;
        syncControls();
        renderShelf();
      });
    });
    document.getElementById("search-input")?.addEventListener("input", (e) => {
      state.query = e.target.value;
      renderShelf();
    });
    document.getElementById("only-safe")?.addEventListener("change", (e) => {
      state.onlySafe = e.target.checked;
      renderShelf();
    });
    document.getElementById("btn-sound")?.addEventListener("click", (e) => {
      const btn = e.currentTarget;
      state.soundOn = !state.soundOn;
      btn.setAttribute("aria-pressed", state.soundOn ? "true" : "false");
      const lbl = btn.querySelector(".btn-label");
      if (lbl) lbl.textContent = state.soundOn ? "소리 켜짐" : "소리 꺼짐";
      if (state.soundOn) playSwitchClick(true);
    });

    document.getElementById("drawer-close")?.addEventListener("click", () => closeAllDrawers());
    document.getElementById("drawer-backdrop")?.addEventListener("click", (e) => {
      if (e.target.id === "drawer-backdrop") closeAllDrawers();
    });
    document.getElementById("btn-tray-open")?.addEventListener("click", (e) => {
      state.lastFocusEl = e.currentTarget;
      openTrayDrawer();
    });
    document.getElementById("tray-close")?.addEventListener("click", () => closeAllDrawers());
    document.getElementById("tray-backdrop")?.addEventListener("click", (e) => {
      if (e.target.id === "tray-backdrop") closeAllDrawers();
    });

    // B12 fix: browser Back button closes open drawer instead of leaving page
    window.addEventListener("popstate", () => {
      const d1 = document.getElementById("drawer-backdrop");
      const d2 = document.getElementById("tray-backdrop");
      if ((d1 && !d1.hidden) || (d2 && !d2.hidden)) {
        closeAllDrawers(true);
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeAllDrawers();
    });

    // B15 fix: refresh live "지금" readout every 60s when user leaves tab open
    setInterval(() => {
      if (!state.data) return;
      renderMyStatusStrip();
    }, 60000);
  }

  function initStage() {
    const canvas = document.getElementById("bedroom-canvas");
    if (canvas && StageMod) {
      stage = StageMod.createStage(canvas, {
        onPullCord: handleRevealLampToggle,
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
      syncControls();
      renderReveal(true);
      renderSixAiCompare();
      renderMyStatusStrip();
      renderShelf();
      if (state.openDrinkId) {
        openDrinkDrawer(state.openDrinkId, "plus");
      }
    } catch (_) {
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
  renderReveal(true);
  loadData();
})();
