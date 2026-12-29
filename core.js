/* 불 꺼질 시간: 음료 하나, 시각 하나, 결과 하나.
 * 고른 음료와 시각으로 잘 때 남는 카페인을 계산하고, 마신 것을 이 브라우저에만 적는다.
 * 화면(view-*.js)은 Night.on()으로 바뀐 상태를 받아 그리기만 한다. */
(function () {
  "use strict";
  const Calc = window.CaffeineCalc, KEY = "lightsout_caffeine_v2";
  const $ = (id) => document.getElementById(id);
  const S = { data: null, id: null, min: 0, bed: 1410, hl: 5, profile: "adult", kg: 60, tray: [], live: true, ml: null, justLogged: null, chosen: false, ready: false };
  const subs = [];
  const SHORT = { "mega-americano": "메가커피", "monster-energy": "몬스터", "hot6-theking": "핫식스 더킹", "hot6-original": "핫식스", "redbull-original": "레드불", "vita500-zero": "비타500", "pepsi-zero-lime": "펩시 제로", "pepsi-zero-nocaf": "무카페인 펩시", "coke-zero": "코카콜라 제로", "boseong-zero-icetea": "보성홍차 제로", "kanu-regular": "카누", "dream-cacao-82": "다크초콜릿", "twinings-chamomile": "캐모마일차", "osulloc-chamomile": "루이보스차", "dongsuh-barley": "보리차", "osulloc-greentea": "오설록 녹차", "maxim-top-sweet": "맥심 T.O.P", "mycafelatte-mild": "마이카페라떼", "starbucks-rtd-latte": "스벅 컵커피", "starbucks-decaf": "스벅 디카페인", "nespresso-decaf": "네스프레소 디카페인", "compose-americano": "컴포즈", "baristarules-espresso": "바리스타룰스", "bacchus-f": "박카스", "twosome-americano": "투썸" };
  const CAN = { "monster-energy": "b-monster", "redbull-original": "b-redbull", "hot6-original": "b-hot6", "hot6-theking": "b-theking", "pepsi-zero-lime": "b-pepsi", "coke-zero": "b-coke", "vita500-zero": "b-vita", "pepsi-zero-nocaf": "b-nocaf", "boseong-zero-icetea": "b-icetea", "kanu-regular": "b-coffeemug", "kanu-mini": "b-coffeemug", "nespresso-decaf": "b-coffeemug" };
  const LEVEL = { off: { word: "괜찮음", cls: "ok" }, dim: { word: "주의", cls: "mid" }, on: { word: "위험", cls: "late" } };

  const drink = (id = S.id) => S.data?.byId[id];
  const name = (d) => SHORT[d.id] || d.brand;
  const img = (d) => `./img/${CAN[d.id] || d.container}-cut.webp`;
  const hl = () => Calc.effectiveHalfLife(S.profile, S.hl);
  const unit = (d) => (d.container === "dark-choc" ? "g" : "mL");
  const one = (d) => (d.container === "dark-choc" ? "한 개" : /can/.test(d.container) ? "한 캔" : d.container === "bottle" ? "한 병" : "한 잔");
  /** 초콜릿은 마시지 않고 먹는다 */
  const EAT = { go: "먹기", when: "먹으면", whenPast: "먹었다면", ok: "먹어도", done: "먹었습니다", will: "먹을", past: "먹은", mark: "먹음" };
  const DRINK = { go: "마시기", when: "마시면", whenPast: "마셨다면", ok: "마셔도", done: "마셨습니다", will: "마실", past: "마신", mark: "마심" };
  const verb = (d) => (d?.container === "dark-choc" ? EAT : DRINK);
  const topic = (w) => w + (/[캔잔병g]$/.test(w) ? "은" : "는");
  const nowMin = () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };
  const t24 = Calc.formatTime24;

  // A day turns at 05:00: the daily limit counts only today's cups, older ones still count toward what is left in the body
  function dayStart(now = new Date()) { return new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getHours() < 5 ? 1 : 0), 5).getTime(); }
  const cups = (now = new Date()) => S.tray.filter((t) => Calc.itemEpochMs(t, now) >= dayStart(now));

  /** Everything a screen needs to know about one drink at one time. */
  function judge(d, min = S.min, ml = null) { // ml: how much of it, the whole can or cup unless told otherwise
    const now = new Date(), had = Calc.totalRemainingAtBedtime(S.tray, S.bed, hl(), now);
    if (!d || d.caffeine_mg === null) return { unknown: true, had };
    const gap = Calc.hoursToBedtime(min, S.bed), only = Calc.remainingMg(d.caffeine_mg, gap.hours, hl()), size = ml ? ml / d.volume_ml : 1, dose = d.caffeine_mg * size, rem = had + only * size;
    const left = Math.max(0, Calc.dailyLimitMg(S.profile, S.kg) - cups(now).reduce((a, b) => a + b.mg, 0));
    const over = dose > left, cut = Calc.latestCutoffTime(dose, S.bed, hl(), Calc.SAFE_MG, had);
    const status = over ? "on" : Calc.lampStatus(rem);
    const share = d.caffeine_mg ? Math.min(1, Math.max(0, Calc.SAFE_MG - had) / only, left / d.caffeine_mg) : 1;
    let fit = Math.floor((d.volume_ml * share) / 10) * 10;
    while (fit > 0 && had + (only * fit) / d.volume_ml >= Calc.SAFE_MG) fit -= 10;
    const part = (ml ? had + only >= Calc.SAFE_MG || d.caffeine_mg > left : status !== "off") && !gap.pastBedtime && fit >= 20 && fit < d.volume_ml ? fit : 0;
    const minsLeft = cut.alwaysSafe ? Infinity : cut.impossible ? -1 : Math.round(gap.diffMins - cut.hoursBeforeBed * 60);
    const far = cut.impossible || cut.daysBefore > 0 || cut.hoursBeforeBed * 60 > Calc.bedtimeAxisFor(S.bed) - 300;
    return { had, only, rem, status, ...LEVEL[status], free: d.caffeine_mg <= 5, over, cut, far, part, past: gap.pastBedtime, minsLeft, mg: window.NightCurve.showMg(rem) };
  }
  /** 지금 AI의 추천대로 마시면: 음료를 추천한 답 가운데 잘 때 25mg 이상 남는 답의 수 */
  function answers() {
    const by = {}; let all = 0, lit = 0;
    for (const w of S.data.windows) if (w.mg !== undefined) { all++; by[w.d] ??= w.mg > Calc.SAFE_MG && judge(drink(w.d)).status !== "off"; /* a decaf never lights a window */ lit += by[w.d]; }
    return { all, lit };
  }
  /** "13:30까지", "언제든", "전날 04:55까지" */
  const until = (j) => (j.unknown ? "양 미공개" : j.free ? "언제든" : j.cut.alwaysSafe ? "언제든" : j.far ? "오늘은 그만" : `${j.cut.label}까지`);

  function load() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) || "{}");
      if (Number.isFinite(v.bedtimeMin)) { S.bed = Calc.normClockMin(v.bedtimeMin); Calc.setBedPin(v.bedPin); }
      if ([3.5, 5, 6.5].includes(v.halfLife)) S.hl = v.halfLife;
      if (["adult", "pregnant", "teen"].includes(v.profile)) S.profile = v.profile;
      if (v.teenWeight >= 25 && v.teenWeight <= 120) S.kg = v.teenWeight;
      if (typeof v.selectedDrinkId === "string") S.id = v.selectedDrinkId;
      S.tray = Calc.sanitizeAndPruneTray(v.tray, Date.now());
    } catch (_) { /* a private window without storage still calculates */ }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify({ bedtimeMin: S.bed, bedPin: Calc.getBedPin(), halfLife: S.hl, profile: S.profile, teenWeight: S.kg, selectedDrinkId: S.id, tray: S.tray })); } catch (_) { toast("이 브라우저에는 기록을 저장할 수 없습니다"); }
  }

  let raf = 0;
  function changed() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); subs.forEach((f) => f(S)); }); }
  function pick(id, { scroll = false } = {}) {
    const d = drink(id); if (!d) return;
    if (d.caffeine_mg === null) { location.href = `./drink/${id}/`; return; }
    const away = id === S.id && !S.justLogged && S.chosen; S.chosen = true; // a drink that was already there when the page opened stays on the first tap; the same drink again puts it back; right after logging it means one more
    S.id = away ? null : id; S.justLogged = null; S.ml = null; save(); changed();
    if (scroll && !away) $("now-panel").scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  function setMin(min, live = false) { S.min = Calc.normClockMin(min); S.live = live; S.justLogged = null; changed(); }

  let lastLog = 0;
  function log() {
    const d = drink(); if (!d) return; const now = new Date(); if (S.justLogged || Date.now() - lastLog < 700) return; lastLog = Date.now();
    const ml = S.ml || d.volume_ml, share = ml / d.volume_ml;
    const it = { id: d.id, brand: d.brand, menu: S.ml ? `${ml}${unit(d)}` : one(d), mg: Math.round(d.caffeine_mg * share * 10) / 10, timeMin: S.min, container: d.container, is_medicine: false };
    it.loggedAtMs = S.live ? minuteMs(now) : Calc.drinkEpochMs(S.min, S.bed, now);
    S.tray.push(it); S.ml = null; S.justLogged = it; S.reopened = false; save(); changed();
  }
  function remove(k) { S.tray.splice(k, 1); S.justLogged = null; save(); changed(); }

  function alarm() {
    const d = drink(), j = judge(d, nowMin()), next = Boolean(S.justLogged) || j.minsLeft <= 0 || !S.live, c = next ? Calc.latestCutoffTime(d.caffeine_mg, S.bed, hl(), Calc.SAFE_MG, 0) : j.cut;
    const base = new Date(); if (next) base.setHours(23, 59, 0, 0);
    const url = URL.createObjectURL(new Blob([Calc.buildCutoffICS(d.brand, c, S.bed, base, location.origin + location.pathname)], { type: "text/calendar;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `cutoff-${d.id}.ics` }); a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000); toast(`${name(d)} 마감 10분 전에 울리는 달력 파일입니다. 열면 등록됩니다`);
  }

  let toastTimer = 0;
  /** 화면의 시각은 분까지라 초를 버린다. 결과와 곡선이 1분 어긋나지 않게 한다. */
  const minuteMs = (d) => Math.floor(d.getTime() / 60000) * 60000;
  function toast(msg) { const t = $("toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3200); }

  /** 막대를 지금보다 앞 시각에 두면 이미 마신 것이다: "아까 마셨다면", 자정을 넘겼으면 "어제 마셨다면" */
  const drunkAt = () => Calc.drinkEpochMs(S.min, S.bed), isPast = () => !S.live && drunkAt() < minuteMs(new Date());
  const whenSay = () => (S.live ? "지금 마시면" : isPast() ? `${Calc.dayDiff(drunkAt()) < 0 ? "어제" : "아까"} 마셨다면` : `${t24(S.min)}에 마시면`);

  /** 제목이 곧 결과다: 기록된 AI의 추천 가운데 지금 마시면 잠을 방해하는 답이 몇 편인가. */
  function headline() {
    const a = answers(), big = Object.assign(document.createElement("b"), { textContent: `${a.lit}편` }), when = S.tray.length ? "한 잔 더 마시면" : whenSay();
    $("headline").replaceChildren(...(a.lit ? [`AI의 음료 추천 ${a.all}편 중 `, big, "은"] : [`AI의 음료 추천 ${a.all}편 모두`]), document.createElement("br"), `${when} ${a.lit ? "잠을 방해합니다" : "밤에 잘 수 있습니다"}`);
  }

  // ---- the one result, the one main button ----
  function paint() {
    headline();
    const d = drink(), j = judge(d, S.min, S.ml), amt = $("amount"); amt.hidden = !d || Boolean(S.justLogged); if (d) amt.textContent = `양 ${S.ml || d.volume_ml}${unit(d)}`;
    $("clock").textContent = t24(S.min); $("live").hidden = S.live; $("bed").textContent = t24(S.bed);
    $("clock-note").textContent = S.live ? `지금, ${verb(d).will} 시각` : isPast() ? `${Calc.dayDiff(drunkAt()) < 0 ? "어제 " : ""}${verb(d).past} 시각` : `${verb(d).will} 시각`;
    const win = Calc.getScrubberWindow(S.bed), r = $("range"); r.min = win.min; r.max = win.max;
    r.max = Math.max(win.min + 60, win.bedAxis); win.max = +r.max;
    let v = S.min; while (v < win.min) v += 1440; while (v > win.max) v -= 1440; r.value = v < win.min ? win.max : v; r.setAttribute("aria-valuetext", t24(S.min));
    r.style.setProperty("--p", `${(100 * (r.value - win.min)) / (win.max - win.min)}%`);
    if (!d) { empty(j); return; }
    const L = S.justLogged, i = $("pick-img"); i.style.visibility = ""; $("pick-src").hidden = false; $("drink").disabled = false; if (i.dataset.id !== d.id) { i.dataset.id = d.id; i.src = img(d); }
    $("pick-name").textContent = d.id === "monster-energy" ? "몬스터 (제로 포함)" : d.brand.split(" · ")[0];
    const src = $("pick-src"), ai = $("ai-say"); src.href = d.say ? `https://www.genrank.com/ko-kr/q/${d.say.q}` : d.genrank_url;
    src.textContent = d.first_n ? `AI 답 ${d.first_n}편이 먼저 추천 ↗` : "GenRank 원문 ↗"; src.title = "GenRank에 기록된 답 원문";
    ai.hidden = !d.say; if (d.say) ai.textContent = `${d.say.m} “${d.say.t}”`;
    const say = $("verdict"), sub = $("verdict-sub"), go = $("drink"), al = $("alarm");
    const cut0 = Calc.latestCutoffTime(d.caffeine_mg, S.bed, hl(), Calc.SAFE_MG, 0), canAlarm = !cut0.alwaysSafe && !cut0.impossible && !cut0.daysBefore;
    document.body.dataset.level = L ? Calc.lampStatus(j.had) : j.status;
    if (L) {
      const c = Calc.clearTime(S.tray, S.bed, hl(), Calc.SAFE_MG, new Date()), st = LEVEL[Calc.lampStatus(j.had)];
      say.replaceChildren(S.reopened ? `지금까지 ${S.tray.length}잔, 잘 때 카페인 ` : `${L.loggedAtMs > Date.now() + 6e4 ? `${t24(L.timeMin)}에 ${verb(d).will} 것으로 넣음. 잘 때` : `${verb(d).done}. 잘 때 카페인`} `, b(`${window.NightCurve.showMg(j.had)}mg ${st.word}`, st.cls));
      sub.textContent = c.alreadyClear ? "25mg 아래라 불을 꺼도 되는 상태입니다" : `불 꺼질 시간은 ${c.dayPrefix}${t24(c.clearMin)}입니다`;
      go.textContent = "내 해독 곡선 보기"; go.onclick = () => $("curve").scrollIntoView({ behavior: "smooth" });
      al.hidden = !canAlarm; al.textContent = `내일 ${t24(cut0.cutoffMin)} 마감 알림`; paintDay();
      return;
    }
    // The answer is the name of this work: the time my light goes out if I drink this
    const size = S.ml ? `${S.ml}${unit(d)}` : one(d), add = { mg: d.caffeine_mg * (S.ml ? S.ml / d.volume_ml : 1), timeMin: S.min }; add.loggedAtMs = S.live ? minuteMs(new Date()) : Calc.drinkEpochMs(S.min, S.bed);
    const out = Calc.clearTime([...S.tray, add], S.bed, hl(), Calc.SAFE_MG, new Date()), lead = S.tray.length && j.had >= 1 ? `${size} 더 ${isPast() ? verb(d).whenPast : verb(d).when} ` : `${size} ${isPast() ? verb(d).whenPast : verb(d).when} `;
    if (out.alreadyClear) say.replaceChildren(`${size} ${verb(d).ok} `, b("불이 켜지지 않음", "ok")); else say.replaceChildren(lead, b(`${out.dayPrefix}${t24(out.clearMin)}`, j.cls), "에 불 꺼짐");
    const when = S.live ? "지금은" : `${t24(S.min)}에는`, tail = j.over ? "하루 권고량을 넘습니다" : j.part ? `${when} ${j.part}${unit(d)}까지` : j.status === "off" ? (j.cut.alwaysSafe || S.ml ? "" : `${j.cut.label}까지 ${verb(d).ok} 됨`) : j.had >= Calc.SAFE_MG ? "이미 마신 것이 남아 있습니다" : "";
    sub.replaceChildren("잘 때 카페인 ", b(`${j.mg}mg ${j.word}`, j.cls), tail && `. ${tail}`);
    go.textContent = $("amount-drink").textContent = verb(d).go; go.onclick = log;
    al.hidden = !canAlarm; const whole = S.ml ? judge(d) : j; al.textContent = whole.minsLeft > 0 && S.live ? `${t24(whole.cut.cutoffMin)} 마감 알림` : `내일 ${t24(cut0.cutoffMin)} 마감 알림`;
    paintDay();
  }
  /** 고른 음료가 없을 때: 지금까지 마신 것만으로 본 내 방 */
  function empty(j) {
    const st = LEVEL[Calc.lampStatus(j.had)], n = S.tray.length, go = $("drink"); document.body.dataset.level = Calc.lampStatus(j.had);
    $("pick-img").style.visibility = "hidden"; $("pick-src").hidden = $("ai-say").hidden = $("alarm").hidden = true;
    $("pick-name").textContent = n ? `지금까지 ${n}잔` : "탁자가 비어 있습니다";
    $("verdict").replaceChildren(...(n ? ["잘 때 ", b(`${window.NightCurve.showMg(j.had)}mg ${st.word}`, st.cls)] : ["마실 음료를 눌러 보세요"]));
    $("verdict-sub").textContent = "누르면 탁자에 놓이고, 한 번 더 누르면 치워집니다";
    go.disabled = !n; go.textContent = n ? "내 해독 곡선 보기" : "마시기"; go.onclick = () => $("curve").scrollIntoView({ behavior: "smooth" }); paintDay();
  }
  const b = (text, cls) => Object.assign(document.createElement("b"), { textContent: text, className: "v-" + cls });

  let curveKey = "";
  function paintDay() {
    const now = new Date(), d = drink(), today = cups(now), old = S.tray.filter((t) => !today.includes(t)), ln = $("last-night");
    ln.hidden = !old.length;
    if (old.length) {
      const c = Calc.clearTime(old, S.bed, hl(), Calc.SAFE_MG, new Date(Math.max(...old.map((t) => Calc.itemEpochMs(t, now)))));
      const off = Calc.formatMoment(Math.ceil(c.clearEpochMs / 60000 - 1e-6) * 60000, now);
      ln.textContent = c.clearEpochMs > now.getTime() ? `어제 마신 ${old.length}잔이 아직 남아 있습니다. ${off}에 불이 꺼집니다` : `${off.replace("어제 ", "어젯밤 ")}에 내 방 불이 꺼졌습니다`;
    }
    $("curve").hidden = !d && !S.tray.length; if (!d && !S.tray.length) { curveKey = ""; $("cups").replaceChildren(); $("share").hidden = true; return; }
    const mine = S.tray.length > 0, items = mine ? S.tray : [{ mg: d.caffeine_mg * (S.ml ? S.ml / d.volume_ml : 1), timeMin: S.min }];
    const key = JSON.stringify([items.map((i) => [i.mg, i.timeMin, i.loggedAtMs]), S.bed, hl(), innerWidth]); if (key === curveKey) return; curveKey = key;
    $("curve-title").textContent = mine ? `내 해독 곡선` : `${name(d)} ${S.ml ? `${S.ml}${unit(d)}` : one(d)}, 이렇게 빠집니다`;
    $("curve-sub").textContent = mine ? "마신 것을 모두 더했습니다. 내일 아침에 열면 불 꺼진 시각이 맨 위에 나옵니다." : `${verb(d).go}를 누르면 이 자리가 내 해독 곡선이 됩니다. 내일 아침에 열면 어젯밤 불 꺼진 시각이 맨 위에 나옵니다.`;
    window.NightCurve.draw($("curve-host"), { items, bedMin: S.bed, halfLife: hl(), title: "" });
    $("cups-title").hidden = !mine; $("cups-title").textContent = `내가 마신 음료 ${S.tray.length}`;
    $("cups").replaceChildren(...S.tray.map((t, k) => {
      const li = document.createElement("li"), pic = new Image(), x = Object.assign(document.createElement("button"), { type: "button", textContent: "빼기" }), known = S.data.byId[t.id];
      pic.alt = ""; pic.src = known ? img(known) : `./img/${t.container}-cut.webp`; x.setAttribute("aria-label", `${t.brand} 빼기`); x.onclick = () => remove(k);
      const what = document.createElement("p"); what.append(Object.assign(document.createElement("b"), { textContent: t.brand }), Object.assign(document.createElement("span"), { textContent: `${Calc.formatLoggedTime(t, now)}, ${t.menu.length < 8 ? t.menu : "한 잔"}` }));
      li.append(pic, what, Object.assign(document.createElement("i"), { textContent: `카페인 ${Math.round(t.mg)}mg` }), x); return li;
    }));
    $("share").hidden = !mine;
  }

  async function share() {
    const url = new URL("./room/" + Calc.buildRoomHash(S.tray, hl()), location.href).href;
    try { if (navigator.share) await navigator.share({ title: "내 방 불빛", url }); else { await navigator.clipboard.writeText(url); toast("링크를 복사했습니다. 받은 친구에게 지금 내 방 불빛이 보입니다"); } } catch (e) { if (e.name !== "AbortError") toast("링크를 복사하지 못했습니다"); }
  }

  function bind() {
    const r = $("range"); r.addEventListener("input", () => setMin(+r.value));
    $("live").onclick = () => setMin(nowMin(), true);
    $("alarm").onclick = alarm; $("share").onclick = share;
    $("clock").onclick = () => window.NightDial.open("drink"); $("bed").onclick = () => window.NightDial.open("bed");
    document.querySelectorAll("[data-hl]").forEach((x) => { x.onclick = () => { S.hl = +x.dataset.hl; S.profile = "adult"; save(); mark(); changed(); }; });
    document.querySelectorAll("[data-prof]").forEach((x) => { x.onclick = () => { S.profile = x.dataset.prof; save(); mark(); changed(); }; });
    let w = innerWidth; addEventListener("resize", () => { if (innerWidth !== w) { w = innerWidth; changed(); } });
    setInterval(() => { if (S.live && S.min !== nowMin() && !S.justLogged) { S.min = nowMin(); changed(); } }, 5000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden && S.live) { S.min = nowMin(); changed(); } });
    mark();
  }
  function mark() {
    document.querySelectorAll("[data-hl]").forEach((x) => x.setAttribute("aria-pressed", String(S.profile !== "pregnant" && +x.dataset.hl === S.hl)));
    document.querySelectorAll("[data-prof]").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.prof === S.profile)));
  }

  /** data.json을 받는다. 늦으면 안내, 실패하면 까닭과 다시 시도, 그동안 계산 단추는 잠근다. */
  async function start() {
    const UI = window.UIStates, panel = $("now-panel"); panel.setAttribute("aria-busy", "true"); $("drink").disabled = true;
    const slow = setTimeout(() => UI.notice("slow"), 900), stop = new AbortController(), limit = setTimeout(() => stop.abort(), 12000);
    try {
      const res = await fetch("./data.json", { signal: stop.signal }); if (!res.ok) throw new Error(`서버 응답 ${res.status}`);
      const data = await res.json(); if (!data.drinks?.length) throw new Error("빈 응답");
      data.byId = Object.fromEntries(data.drinks.map((d) => [d.id, d])); S.data = data;
      const q = new URLSearchParams(location.search), at = /^(\d{1,2}):?(\d{2})$/.exec(q.get("at") || "");
      const ask = q.get("drink") || S.id; S.id = data.byId[ask]?.caffeine_mg != null && !data.byId[ask].is_medicine ? ask : "monster-energy";
      if (!at && !q.get("drink") && cups().length) { S.justLogged = cups().at(-1); S.reopened = true; if (data.byId[S.justLogged.id]) S.id = S.justLogged.id; }
      if (at) { S.min = (+at[1] * 60 + +at[2]) % 1440; S.live = false; } else S.min = nowMin();
      UI.notice(null); $("drink").disabled = false; panel.removeAttribute("aria-busy"); S.ready = true;
      bind(); paint(); paintDay(); subs.forEach((f) => f(S, true));
    } catch (e) { $("verdict").textContent = "음료 정보를 받지 못했습니다"; $("verdict-sub").textContent = "다시 불러오면 이어서 계산합니다"; UI.notice("error", e.name === "AbortError" ? "응답이 12초 넘게 없었습니다" : e.message, () => { start(); }); }
    finally { clearTimeout(slow); clearTimeout(limit); }
  }

  load(); S.min = nowMin();
  window.Night = { verb, note: () => (S.tray.length ? "한 잔 더 마시면" : whenSay()), S, on: (f) => { subs.push(f); if (S.ready) f(S, true); }, judge, answers, until, pick, log, setAmount(ml) { S.ml = ml; changed(); }, setMin, setBed(m) { S.bed = Calc.normClockMin(m); Calc.pinBedAfterDrink(S.min, S.bed); S.justLogged = null; save(); changed(); }, name, img, one, unit, drink, nowMin, level: LEVEL, hl, start, changed };
})();
