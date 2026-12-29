/**
 * Pure deterministic caffeine pharmacokinetics & sleep reference calculator.
 * Shared between browser UI and Node unit tests.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.CaffeineCalc = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const SAFE_MG = 25;
  const CAUTION_MG = 50;
  const PREGNANT_HALF_LIFE = 10.5; // PMID 6954898 last-4-weeks pregnancy mean
  const REDBULL_MG = 62.5;
  const BACCHUS_MG = 30;
  const HOT6_MG = 60;
  const MONSTER_MG = 100;

  /**
   * Local calendar date key "YYYY-MM-DD".
   */
  function localDateKey(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  /**
   * Map a clock minute onto the continuous daytime-to-late-night axis:
   * 05:00..23:59 -> 300..1439, 00:00..04:59 -> 1440..1739.
   */
  function toNightAxis(min) {
    if (min >= 1260 && min <= 1800) return min;
    const norm = ((Math.round(min) % 1440) + 1440) % 1440;
    return norm < 300 ? norm + 1440 : norm;
  }

  /**
   * Normalize any minute value onto a 24-hour clock (0..1439).
   */
  function normClockMin(min) {
    return ((Math.round(min) % 1440) + 1440) % 1440;
  }

  /**
   * Reference bedtime axis for cutoff calculations and multi-hour offsets.
   * Evening/night bedtimes (21:00..04:59) stay on the continuous night axis (1260..1739),
   * while daytime/morning bedtimes (05:00..20:59) keep their exact 0..1439 clock minute.
   */
  function bedtimeAxisFor(bedtimeMin) {
    if (bedtimeMin >= 1260 && bedtimeMin <= 1800) return bedtimeMin;
    const c = normClockMin(bedtimeMin);
    return c < 300 ? c + 1440 : c;
  }

  /** How long a time still belongs to the bedtime just passed: until 05:00 for night sleepers, 3 hours for daytime ones. */
  function graceMinsFor(bedtimeMin) {
    const c = normClockMin(bedtimeMin);
    return c >= 1260 || c < 300 ? Math.max(180, 1739 - bedtimeAxisFor(c)) : 180;
  }

  /**
   * Hours remaining from `drinkTimeMin` until ANY 24-hour `bedtimeMin` (00:00..23:59).
   * Post-bedtime grace zone (see graceMinsFor): if `drinkTimeMin` falls inside it
   * AFTER `bedtimeMin`, returns { hours: 0, pastBedtime: true, diffMins <= 0 }.
   * Works identically for night sleepers (23:30), owls (02:00), shift workers (08:00), and naps (14:30).
   */
  function hoursToBedtime(drinkTimeMin, bedtimeMin) {
    const d = normClockMin(drinkTimeMin);
    const b = normClockMin(bedtimeMin);
    const forwardDiff = (b - d + 1440) % 1440;
    if (pinnedBed(b)) {
      const mins = forwardDiff || 1440;
      return { hours: mins / 60, pastBedtime: false, diffMins: mins };
    }
    if (forwardDiff === 0) {
      return { hours: 0, pastBedtime: true, diffMins: 0 };
    }
    if (forwardDiff >= 1440 - graceMinsFor(b)) {
      return { hours: 0, pastBedtime: true, diffMins: forwardDiff - 1440 };
    }
    return { hours: forwardDiff / 60, pastBedtime: false, diffMins: forwardDiff };
  }

  /**
   * Adaptive 20-hour scrubber window [min, max] around ANY 24-hour bedtime.
   * Night sleepers (21:00..03:00) use the familiar 06:00..02:00 window;
   * daytime/shift bedtimes (e.g. 08:00, 14:30, 20:00) dynamically center [bed - 18h .. bed + 2h].
   */
  function getScrubberWindow(bedtimeMin) {
    const c = normClockMin(bedtimeMin);
    const isNightBed = c >= 21 * 60 || c <= 3 * 60;
    if (isNightBed) {
      return {
        min: 360,
        max: 1560,
        bedAxis: bedtimeAxisFor(bedtimeMin),
        ticks: bedtimeAxisFor(bedtimeMin) >= 1560 ? [360, 720, 1080, 1320, 1560] : [360, 720, 1080, bedtimeAxisFor(bedtimeMin), 1560],
      };
    }
    const bedAxis = c < 18 * 60 ? c + 1440 : c;
    const min = bedAxis - 18 * 60;
    const max = bedAxis + 2 * 60;
    return {
      min,
      max,
      bedAxis,
      ticks: [min, min + 360, min + 720, bedAxis, max],
    };
  }

  /**
   * Effective caffeine half-life accounting for pregnancy (PMID 6954898 mean 10.5h).
   */
  function effectiveHalfLife(profile = "adult", selectedHalfLife = 5.0) {
    if (profile === "pregnant") return Math.max(PREGNANT_HALF_LIFE, selectedHalfLife);
    return selectedHalfLife;
  }

  /**
   * Hours elapsed from startMin (0..1439) to targetMin (0..1439).
   */
  function hoursBetween(startMin, targetMin) {
    let diff = targetMin - startMin;
    if (diff < 0) diff += 1440;
    return diff / 60;
  }

  /**
   * Remaining caffeine mg after elapsedHours given halfLifeHours.
   */
  function remainingMg(doseMg, elapsedHours, halfLifeHours = 5.0) {
    if (doseMg === null || doseMg === undefined || Number.isNaN(doseMg) || doseMg <= 0) return 0;
    if (elapsedHours <= 0) return doseMg;
    return doseMg * Math.pow(0.5, elapsedHours / halfLifeHours);
  }

  /**
   * Convert a tray item's drink time to an epoch ms timestamp relative to `nowDate`,
   * preserving `it.loggedAtMs` if already stored so midnight rollover never wipes or shifts it.
   */
  function itemEpochMs(it, nowDate = new Date()) {
    if (typeof it.loggedAtMs === "number" && Number.isFinite(it.loggedAtMs)) {
      return it.loggedAtMs;
    }
    const base = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate(), 0, 0, 0, 0);
    const axis = toNightAxis(it.timeMin);
    const nowH = nowDate.getHours();
    // If current time is after midnight (00:00..04:59) and item was evening (e.g. 22:00), it was yesterday evening
    if (nowH < 5 && axis < 1440) {
      base.setDate(base.getDate() - 1);
      return base.getTime() + axis * 60000;
    }
    return base.getTime() + (axis % 1440) * 60000 + (axis >= 1440 && nowH >= 5 ? 86400000 : 0);
  }

  /**
   * A bedtime set on the dial always means the next one after the drink, never one that has already gone by.
   * It is remembered as a real date only when the clock times alone would say otherwise, and lapses once reached.
   */
  let bedPin = 0;
  function pinnedBed(bedClock, nowMs = Date.now()) {
    if (!(bedPin > nowMs)) return 0;
    const d = new Date(bedPin);
    return d.getHours() * 60 + d.getMinutes() === bedClock ? bedPin : 0;
  }
  function pinBedAfterDrink(drinkTimeMin, bedtimeMin, nowDate = new Date()) {
    bedPin = 0;
    const d = normClockMin(drinkTimeMin);
    const gap = (normClockMin(bedtimeMin) - d + 1440) % 1440 || 1440;
    const next = itemEpochMs({ timeMin: d }, nowDate) + gap * 60000;
    if (hoursToBedtime(d, bedtimeMin).pastBedtime || bedtimeEpochMs(bedtimeMin, nowDate) !== next) bedPin = next;
    return bedPin;
  }
  function setBedPin(epochMs) {
    bedPin = Number.isFinite(epochMs) ? epochMs : 0;
  }
  const getBedPin = () => bedPin;

  /**
   * Target bedtime epoch ms relative to `nowDate` across all 24 hours.
   */
  function bedtimeEpochMs(bedtimeMin, nowDate = new Date()) {
    const b = normClockMin(bedtimeMin);
    const pinned = pinnedBed(b, nowDate.getTime());
    if (pinned) return pinned;
    const nowM = nowDate.getHours() * 60 + nowDate.getMinutes();
    const forwardDiff = (b - nowM + 1440) % 1440;
    const base = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate(), 0, 0, 0, 0);
    if (forwardDiff === 0 || forwardDiff >= 1440 - graceMinsFor(b)) {
      // Bedtime is right now or has just passed (graceMinsFor)
      const pastMins = forwardDiff === 0 ? 0 : 1440 - forwardDiff;
      return base.getTime() + (nowM - pastMins) * 60000;
    }
    const todayBed = base.getTime() + b * 60000;
    return b >= nowM ? todayBed : todayBed + 86400000;
  }

  /**
   * Date-aware moment for a clock time the visitor picked, tied to the bedtime being shown.
   * Keeps "preview" and "after drinking" on the same day for every clock (04:00, shift workers, past midnight).
   */
  function drinkEpochMs(timeMin, bedtimeMin, nowDate = new Date()) {
    return bedtimeEpochMs(bedtimeMin, nowDate) - hoursToBedtime(timeMin, bedtimeMin).diffMins * 60000;
  }

  /** Whole calendar days from `nowDate` to `epochMs` (yesterday = -1, today = 0, tomorrow = 1). */
  function dayDiff(epochMs, nowDate = new Date()) {
    const d = new Date(epochMs);
    const a = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    const b = Date.UTC(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
    return Math.round((a - b) / 86400000);
  }

  /** When the total of all items falls below `targetMg`, as a real date and time. */
  function clearTime(items, bedtimeMin, halfLifeHours = 5.0, targetMg = SAFE_MG, nowDate = new Date()) {
    const its = (items || []).map((it) => ({
      mg: it.mg,
      timeMin: it.timeMin,
      loggedAtMs: Number.isFinite(it.loggedAtMs) ? it.loggedAtMs : drinkEpochMs(it.timeMin, bedtimeMin, nowDate),
    }));
    const refEpochMs = Math.max(nowDate.getTime(), ...its.map((it) => it.loggedAtMs));
    const cur = remainingAtTime(its, 0, halfLifeHours, refEpochMs);
    const alreadyClear = cur < targetMg;
    const hoursFromRef = alreadyClear ? 0 : halfLifeHours * Math.log2(cur / targetMg);
    const clearEpochMs = refEpochMs + hoursFromRef * 3600000;
    const shown = new Date(Math.ceil(clearEpochMs / 60000 - 1e-6) * 60000);
    const dayOffset = alreadyClear ? 0 : Math.max(0, dayDiff(shown.getTime(), nowDate));
    return {
      clearMin: shown.getHours() * 60 + shown.getMinutes(),
      hoursFromRef,
      clearEpochMs,
      refEpochMs,
      dayOffset,
      // 00:00-04:59 still belongs to "last night": used only for the dawn window drawing
      nightOffset: dayOffset + (nowDate.getHours() < 5 ? 1 : 0),
      dayPrefix: dayOffset === 0 ? "" : dayOffset === 1 ? "내일 " : dayOffset === 2 ? "모레 " : `${dayOffset}일 뒤 `,
      nextDay: dayOffset >= 1,
      alreadyClear,
    };
  }

  /**
   * Prune tray items older than 36 hours (or invalid entries) so yesterday's coffee
   * never lingers forever or corrupts state.
   */
  function sanitizeAndPruneTray(rawTray, nowMs = Date.now()) {
    if (!Array.isArray(rawTray)) return [];
    const maxAgeMs = 36 * 3600 * 1000;
    const out = [];
    for (const it of rawTray) {
      if (!it || typeof it !== "object") continue;
      const mg = Number(it.mg);
      const timeMin = Number(it.timeMin);
      if (!Number.isFinite(mg) || mg < 0 || !Number.isFinite(timeMin)) continue;
      if (typeof it.loggedAtMs === "number" && Number.isFinite(it.loggedAtMs)) {
        if (nowMs - it.loggedAtMs > maxAgeMs) continue;
        if (it.loggedAtMs - nowMs > 24 * 3600 * 1000) continue;
      }
      out.push({
        id: String(it.id || "custom"),
        brand: String(it.brand || "음료"),
        menu: String(it.menu || ""),
        mg,
        timeMin: ((Math.round(timeMin) % 1440) + 1440) % 1440,
        loggedAtMs: typeof it.loggedAtMs === "number" && Number.isFinite(it.loggedAtMs) ? it.loggedAtMs : undefined,
        container: typeof it.container === "string" ? it.container : undefined,
        is_medicine: !!it.is_medicine,
      });
    }
    return out;
  }

  /**
   * Unambiguous label for a logged tray item ("어제 20:00" vs "오늘 16:00").
   * Fixes #11: opening next morning never shows yesterday's 20:00 drink as "오늘 20:00"!
   */
  function formatLoggedTime(item, nowDate = new Date()) {
    if (item && typeof item.loggedAtMs === "number" && Number.isFinite(item.loggedAtMs)) {
      const itemDate = new Date(item.loggedAtMs);
      const itemKey = localDateKey(itemDate);
      const nowKey = localDateKey(nowDate);
      const tStr = formatTime24(itemDate.getHours() * 60 + itemDate.getMinutes());
      if (itemKey < nowKey) return `어제 ${tStr}`;
      if (itemKey > nowKey) return `내일 ${tStr}`;
      return `오늘 ${tStr}`;
    }
    return formatTime24(item ? item.timeMin : 0);
  }

  /**
   * Compute total remaining caffeine at bedtimeMin from a list of intake items.
   * Uses exact `loggedAtMs` when present (midnight-safe), else continuous night-axis difference.
   */
  function totalRemainingAtBedtime(items, bedtimeMin, halfLifeHours = 5.0, nowDate = null) {
    let total = 0;
    const bedMs = nowDate ? bedtimeEpochMs(bedtimeMin, nowDate) : null;
    for (const it of items) {
      if (!it || it.mg === null || it.mg === undefined || it.mg <= 0) continue;
      let hours;
      if (nowDate && typeof it.loggedAtMs === "number" && Number.isFinite(it.loggedAtMs)) {
        hours = Math.max(0, (bedMs - it.loggedAtMs) / 3600000);
      } else {
        hours = hoursToBedtime(it.timeMin, bedtimeMin).hours;
      }
      total += remainingMg(it.mg, hours, halfLifeHours);
    }
    return total;
  }

  /**
   * Compute remaining caffeine from `items` at `bedtimeMin + offsetMin` (supports all 24h bedtimes & multi-day offsets).
   */
  function remainingAtBedtimeOffset(items, bedtimeMin, offsetMin = 0, halfLifeHours = 5.0, nowDate = null) {
    let total = 0;
    const targetMs = nowDate ? bedtimeEpochMs(bedtimeMin, nowDate) + offsetMin * 60000 : null;
    for (const it of items) {
      if (!it || it.mg === null || it.mg === undefined || it.mg <= 0) continue;
      let hours;
      if (targetMs !== null && typeof it.loggedAtMs === "number" && Number.isFinite(it.loggedAtMs)) {
        hours = (targetMs - it.loggedAtMs) / 3600000;
      } else {
        const hb = hoursToBedtime(it.timeMin, bedtimeMin);
        const totalMins = hb.diffMins + offsetMin;
        if (offsetMin === 0 && hb.pastBedtime) {
          hours = 0;
        } else {
          hours = totalMins / 60;
        }
      }
      if (hours >= 0) {
        total += remainingMg(it.mg, hours, halfLifeHours);
      }
    }
    return total;
  }

  /**
   * Remaining caffeine mg from `items` at a specific reference time `atMin` (night axis) or `atEpochMs`.
   */
  function remainingAtTime(items, atMin, halfLifeHours = 5.0, atEpochMs = null) {
    let total = 0;
    const atAxis = toNightAxis(atMin);
    for (const it of items) {
      if (!it || it.mg === null || it.mg === undefined || it.mg <= 0) continue;
      let elapsed;
      if (atEpochMs !== null && typeof it.loggedAtMs === "number" && Number.isFinite(it.loggedAtMs)) {
        elapsed = (atEpochMs - it.loggedAtMs) / 3600000;
      } else {
        const itAxis = toNightAxis(it.timeMin);
        elapsed = (atAxis - itAxis) / 60;
      }
      if (elapsed >= 0) {
        total += remainingMg(it.mg, elapsed, halfLifeHours);
      }
    }
    return total;
  }

  /**
   * Latest time you can drink `doseMg` so remaining at `bedtimeMin` stays below `targetMg`,
   * accounting for `existingRemAtBed` and multi-day offsets (`daysBefore`, e.g. pregnant half-life).
   */
  function latestCutoffTime(doseMg, bedtimeMin, halfLifeHours = 5.0, targetMg = SAFE_MG, existingRemAtBed = 0) {
    const bedAxis = bedtimeAxisFor(bedtimeMin);
    if (existingRemAtBed >= targetMg) {
      return {
        cutoffMin: bedAxis % 1440,
        hoursBeforeBed: 0,
        alwaysSafe: doseMg <= 0,
        impossible: doseMg > 0,
        daysBefore: 0,
        label: doseMg <= 0 ? "언제든 가능" : `이미 ${targetMg}mg 이상`,
      };
    }
    const budget = targetMg - existingRemAtBed;
    if (doseMg <= budget) {
      return {
        cutoffMin: bedAxis % 1440,
        hoursBeforeBed: 0,
        alwaysSafe: true,
        impossible: false,
        daysBefore: 0,
        label: "언제든 가능",
      };
    }
    const hoursNeeded = halfLifeHours * Math.log2(doseMg / budget);
    const minsNeeded = Math.ceil(hoursNeeded * 60);
    const rawMin = bedAxis - minsNeeded; // relative to today 00:00
    const daysBefore = rawMin < 0 ? Math.ceil(Math.abs(rawMin) / 1440) : 0;
    const cutoffMin = ((rawMin % 1440) + 1440) % 1440;
    let label = "";
    if (daysBefore >= 2) {
      label = `${daysBefore}일 전 ${formatTime24(cutoffMin)}`;
    } else if (daysBefore === 1) {
      label = `전날 ${formatTime24(cutoffMin)}`;
    } else if (rawMin >= 1440) {
      label = `내일 ${formatTime24(cutoffMin)}`;
    } else {
      label = formatTime24(cutoffMin);
    }
    return {
      cutoffMin,
      hoursBeforeBed: hoursNeeded,
      alwaysSafe: false,
      impossible: false,
      daysBefore,
      label,
    };
  }

  /**
   * Reference display status (always judged on UNROUNDED exact mg!).
   */
  function lampStatus(remMg) {
    if (remMg < SAFE_MG + 1e-6) return "off"; // 마감 시각 정각은 딱 25mg이다. "13:30까지"와 판정이 같아야 한다
    if (remMg < CAUTION_MG) return "dim";
    return "on";
  }

  /**
   * Daily MFDS recommended limit (mg).
   */
  function dailyLimitMg(profile = "adult", weightKg = 60) {
    if (profile === "pregnant") return 300;
    if (profile === "teen") {
      const w = Number.isFinite(weightKg) ? Math.max(25, Math.min(120, weightKg)) : 60;
      return Math.round(w * 2.5);
    }
    return 400;
  }

  function formatTime24(mins) {
    const m = ((Math.round(mins) % 1440) + 1440) % 1440;
    const h = Math.floor(m / 60);
    const mm = m % 60;
    return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  }

  function formatTimeKo(mins) {
    const m = ((Math.round(mins) % 1440) + 1440) % 1440;
    const h = Math.floor(m / 60);
    const mm = m % 60;
    if (h === 0 && mm === 0) return "자정(00:00)";
    const period = h < 12 ? "오전" : "오후";
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return mm === 0 ? `${period} ${h12}시` : `${period} ${h12}시 ${mm}분`;
  }

  /**
   * Native Korean past-tense copula for clock strings: "7시 18분이었습니다", "7시였습니다".
   */
  function formatTimeKoWas(mins) {
    const s = formatTimeKo(mins);
    return s.endsWith("분") ? `${s}이었습니다` : `${s}였습니다`;
  }

  /**
   * Unambiguous day + 24h time string accounting for post-midnight clock hours (00:00..04:59).
   */
  function formatDayTime(min, nowHour = 12) {
    const axis = toNightAxis(min);
    if (nowHour < 5) {
      const day = axis >= 1440 ? "오늘 새벽" : "어제";
      return `${day} ${formatTime24(axis)}`;
    }
    const day = axis >= 1440 ? "내일" : "오늘";
    return `${day} ${formatTime24(axis)}`;
  }

  function formatGapKo(drinkTimeMin, bedtimeMin) {
    const { pastBedtime, diffMins } = hoursToBedtime(drinkTimeMin, bedtimeMin);
    const absM = Math.abs(Math.round(diffMins));
    const h = Math.floor(absM / 60);
    const m = absM % 60;
    const span = h === 0 ? `${m}분` : m === 0 ? `${h}시간` : `${h}시간 ${m}분`;
    if (absM === 0) return "잘 시각에 바로 마심";
    return pastBedtime ? `잘 시각보다 ${span} 늦게 마심` : `마시고 ${span} 뒤에 잠`;
  }

  function familiarEquivalent(mg) {
    if (mg < 8) return "거의 없음";
    if (mg < 45) return `박카스 ${(mg / BACCHUS_MG).toFixed(1)}병 분량`;
    if (mg < 90) return `레드불 ${(mg / REDBULL_MG).toFixed(1)}캔 분량`;
    return `몬스터 ${(mg / MONSTER_MG).toFixed(1)}캔 분량`;
  }

  /**
   * Latest intake minute on the continuous night axis across `items`.
   */
  function latestIntakeAxis(items, fallbackMin = 960) {
    if (!items || items.length === 0) return toNightAxis(fallbackMin);
    let mx = -Infinity;
    for (const it of items) {
      const a = toNightAxis(it.timeMin);
      if (a > mx) mx = a;
    }
    return mx === -Infinity ? toNightAxis(fallbackMin) : mx;
  }

  /**
   * Generate decay curve points starting from `startMin` for `durationHours`.
   * Optional `stepMin` (default 30, pass 10 for smooth high-res interactive scrubbing).
   */
  function buildDecaySeries(items, startMin, durationHours = 12, halfLifeHours = 5.0, stepMin = 30) {
    const pts = [];
    const startAxis = toNightAxis(startMin);
    const totalMins = Math.round(durationHours * 60);
    const safeStep = Math.max(5, Math.round(stepMin));
    for (let m = 0; m <= totalMins; m += safeStep) {
      const offsetH = m / 60;
      const curAxis = startAxis + m;
      let total = 0;
      for (const it of items) {
        if (!it || it.mg === null || it.mg === undefined || it.mg <= 0) continue;
        const elapsed = (curAxis - toNightAxis(it.timeMin)) / 60;
        if (elapsed >= 0) {
          total += remainingMg(it.mg, elapsed, halfLifeHours);
        }
      }
      pts.push({ offsetH, offsetMin: m, axisMin: curAxis, timeMin: ((curAxis % 1440) + 1440) % 1440, mg: total });
    }
    return pts;
  }

  /**
   * Compute exact clock time when total remaining caffeine decays below `targetMg`.
   * Returns exact `hoursFromRef` (unrounded float), `dayOffset` (0=오늘, 1=내일, 2=모레...), and `dayPrefix`.
   */
  function actualClearTime(items, refMin, halfLifeHours = 5.0, targetMg = SAFE_MG, refEpochMs = null) {
    const refAxis = toNightAxis(refMin);
    const currentMg = remainingAtTime(items, refAxis, halfLifeHours, refEpochMs);
    if (currentMg < targetMg) {
      return {
        clearMin: ((refAxis % 1440) + 1440) % 1440,
        hoursFromRef: 0,
        dayOffset: 0,
        dayPrefix: "",
        nextDay: false,
        alreadyClear: true,
      };
    }
    const hoursNeeded = halfLifeHours * Math.log2(currentMg / targetMg);
    const totalMin = refAxis + Math.ceil(hoursNeeded * 60);
    const dayOffset = Math.floor(totalMin / 1440);
    const dayPrefix = dayOffset === 0 ? "" : dayOffset === 1 ? "내일 " : dayOffset === 2 ? "모레 " : `${dayOffset}일 뒤 `;
    return {
      clearMin: ((totalMin % 1440) + 1440) % 1440,
      hoursFromRef: hoursNeeded,
      dayOffset,
      dayPrefix,
      nextDay: dayOffset >= 1,
      alreadyClear: false,
    };
  }

  /**
   * Exact minute-level delay caused by adding `addonMg` at `addonTimeMin`.
   */
  function nightAddonDelay(baseItems, addonMg, addonTimeMin, halfLifeHours = 5.0, targetMg = CAUTION_MG) {
    const baseClear = actualClearTime(baseItems, addonTimeMin, halfLifeHours, targetMg);
    if (!addonMg || addonMg <= 0) {
      return { baseClear, withAddon: baseClear, delayMins: 0 };
    }
    const combined = baseItems.concat([{ mg: addonMg, timeMin: addonTimeMin }]);
    const withAddon = actualClearTime(combined, addonTimeMin, halfLifeHours, targetMg);
    const delayMins = Math.max(0, Math.round((withAddon.hoursFromRef - baseClear.hoursFromRef) * 60));
    return { baseClear, withAddon, delayMins };
  }

  /**
   * Build downloadable .ics calendar reminder scheduled for the next upcoming occurrence of `cutoffMin`.
   * Fixes B2 (prev-day pregnant cutoff) and B10 (after-midnight 00:30 scheduling for today morning, not +1 day).
   */
  function buildCutoffICS(drinkName, cutoffInfo, bedtimeMin, baseDate = new Date(), pageUrl = "") {
    const cutoffMin = typeof cutoffInfo === "object" ? cutoffInfo.cutoffMin : cutoffInfo;
    const daysBefore = typeof cutoffInfo === "object" ? cutoffInfo.daysBefore || 0 : 0;
    const nowMin = baseDate.getHours() * 60 + baseDate.getMinutes();

    const d = new Date(baseDate.getTime());
    // Schedule for today if cutoffMin is still ahead today, otherwise tomorrow
    if (cutoffMin <= nowMin) {
      d.setDate(d.getDate() + 1);
    }
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const normCut = ((Math.round(cutoffMin) % 1440) + 1440) % 1440;
    const h = Math.floor(normCut / 60);
    const mi = normCut % 60;
    const start = `${yyyy}${mm}${dd}T${String(h).padStart(2, "0")}${String(mi).padStart(2, "0")}00`;
    const endDate = new Date(yyyy, d.getMonth(), d.getDate(), h, mi + 15);
    const end = `${endDate.getFullYear()}${String(endDate.getMonth() + 1).padStart(2, "0")}${String(endDate.getDate()).padStart(2, "0")}T${String(endDate.getHours()).padStart(2, "0")}${String(endDate.getMinutes()).padStart(2, "0")}00`;
    const stamp = `${yyyy}${mm}${dd}T000000Z`;
    const prevNote = daysBefore >= 1 ? ` (취침 ${daysBefore}일 전 마감 기준)` : "";
    return [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//LightsOutCaffeine//GenRank2027//KO",
      "BEGIN:VEVENT",
      `UID:lightsout-${yyyy}${mm}${dd}-${h}${mi}@caffeine`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:[불 꺼질 시간] ${drinkName} 25mg 참고선 마감${prevNote}`,
      `DESCRIPTION:${formatTimeKo(bedtimeMin)} 취침 기준${prevNote}, ${drinkName}의 체내 추정 잔량을 25mg 아래로 두기 위한 참고 마감 시각입니다. 출처: GenRank.com`,
      ...(pageUrl ? [`URL:${pageUrl}`] : []),
      "BEGIN:VALARM",
      "TRIGGER:-PT10M",
      "ACTION:DISPLAY",
      `DESCRIPTION:${drinkName} 참고 마감 10분 전입니다.`,
      "END:VALARM",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
  }

  /**
   * Deterministic solar civil-twilight & sunrise time for Seoul (37.5665°N, 126.9780°E, KST UTC+9)
   * using NOAA solar declination & hour-angle equations (matches KASI 출몰시각 within ~1 min, 0 runtime API cost).
   */
  function seoulSunTimes(date = new Date(), latDeg = 37.5665, lonDeg = 126.978) {
    const startOfYear = new Date(date.getFullYear(), 0, 0);
    const dayOfYear = Math.floor((date - startOfYear) / 86400000);
    const gamma = (2 * Math.PI / 365) * (dayOfYear - 1);
    const eqtime =
      229.18 *
      (0.000075 +
        0.001868 * Math.cos(gamma) -
        0.032077 * Math.sin(gamma) -
        0.014615 * Math.cos(2 * gamma) -
        0.040849 * Math.sin(2 * gamma));
    const decl =
      0.006918 -
      0.399912 * Math.cos(gamma) +
      0.070257 * Math.sin(gamma) -
      0.006758 * Math.cos(2 * gamma) +
      0.000907 * Math.sin(2 * gamma) -
      0.002697 * Math.cos(3 * gamma) +
      0.00148 * Math.sin(3 * gamma);

    const latRad = (latDeg * Math.PI) / 180;
    const calcZenithMin = (zenithDeg) => {
      const zenRad = (zenithDeg * Math.PI) / 180;
      const cosH =
        (Math.cos(zenRad) - Math.sin(latRad) * Math.sin(decl)) /
        (Math.cos(latRad) * Math.cos(decl));
      const clamped = Math.max(-1, Math.min(1, cosH));
      const haDeg = (Math.acos(clamped) * 180) / Math.PI;
      // UTC minutes + KST(+540)
      const utcMin = 720 - 4 * (lonDeg + haDeg) - eqtime;
      return Math.round(utcMin + 540);
    };

    const twilightMin = calcZenithMin(96.0); // Civil twilight (시민박명)
    const sunriseMin = calcZenithMin(90.833); // Official sunrise (일출)
    return {
      twilightMin,
      sunriseMin,
      twilightStr: formatTime24(twilightMin),
      sunriseStr: formatTime24(sunriseMin),
    };
  }

  /**
   * Map 25mg clear time against tomorrow's Seoul twilight & sunrise to drive the bedroom window dawn effect.
   * Returns { dawnLevel: 0..1, pastDawn: bool, pastSunrise: bool, sunriseStr, twilightStr }.
   */
  function dawnWindowProgress(clearInfo, status, date = new Date()) {
    const tomorrow = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
    const sun = seoulSunTimes(tomorrow);
    if (!clearInfo || clearInfo.alreadyClear || status === "off") {
      return { dawnLevel: 0, pastDawn: false, pastSunrise: false, ...sun };
    }
    const dayOff = clearInfo.dayOffset || (clearInfo.nextDay ? 1 : 0);
    if (dayOff >= 2) {
      return { dawnLevel: 1, pastDawn: true, pastSunrise: true, ...sun };
    }
    if (dayOff === 0) {
      return { dawnLevel: 0, pastDawn: false, pastSunrise: false, ...sun };
    }
    const m = clearInfo.clearMin;
    const preDawnStart = sun.twilightMin - 30;
    if (m < preDawnStart) {
      return { dawnLevel: 0, pastDawn: false, pastSunrise: false, ...sun };
    }
    if (m < sun.sunriseMin) {
      const frac = (m - preDawnStart) / Math.max(1, sun.sunriseMin - preDawnStart);
      return {
        dawnLevel: Math.max(0.15, Math.min(0.55, frac * 0.55)),
        pastDawn: true,
        pastSunrise: false,
        ...sun,
      };
    }
    // Past official sunrise -> warm morning light fills the window!
    const afterFrac = Math.min(1, (m - sun.sunriseMin) / 90);
    return {
      dawnLevel: 0.65 + afterFrac * 0.35,
      pastDawn: true,
      pastSunrise: true,
      ...sun,
    };
  }

  /**
   * "내 방 불빛 보내기": a link carries only when, how many mg were in the body then, and the half-life.
   * Several cups become one amount at the last cup, which decays exactly the same from there on.
   * Cups planned for later are left out. Returns null when nothing has been drunk yet.
   */
  const ROOM_MAX_MG = 2000;
  const ROOM_HALF_LIVES = [3.5, 5, 6.5, PREGNANT_HALF_LIFE];
  const ROOM_CLOCK_SLACK_MS = 10 * 60000;
  const ROOM_OLDEST_MS = Date.UTC(2020, 0, 1);

  function buildRoomHash(items, halfLifeHours = 5.0, nowMs = Date.now()) {
    const drunk = (items || []).filter((it) => it && it.mg > 0 && Number.isFinite(it.loggedAtMs) && it.loggedAtMs <= nowMs);
    if (!drunk.length) return null;
    const at = Math.round(Math.max(...drunk.map((it) => it.loggedAtMs)));
    const mg = drunk.reduce((sum, it) => sum + remainingMg(it.mg, (at - it.loggedAtMs) / 3600000, halfLifeHours), 0);
    const hash = `#t=${at}&mg=${Number(Math.min(ROOM_MAX_MG, mg).toFixed(4))}&hl=${halfLifeHours}`;
    return parseRoomHash(hash) ? hash : null;
  }

  /** Strict: anything that is not a plain number in range gives null, never a guess. */
  function parseRoomHash(hash) {
    const sp = new URLSearchParams(String(hash || "").replace(/^#/, ""));
    const num = (key, pattern) => (pattern.test(sp.get(key) || "") ? Number(sp.get(key)) : NaN);
    const at = num("t", /^\d{13}$/);
    const mg = num("mg", /^\d{1,4}(\.\d{1,4})?$/);
    const halfLife = num("hl", /^\d{1,2}(\.\d)?$/);
    if (!(at >= ROOM_OLDEST_MS) || !(mg > 0 && mg <= ROOM_MAX_MG) || !ROOM_HALF_LIVES.includes(halfLife)) return null;
    return { at, mg, halfLife };
  }

  /**
   * The sender's lamp at `nowMs`. `offAt` is the whole minute shown on screen, and the lamp goes out exactly then.
   * phase: "on" | "off" (offAt is null when it was never lit) | "future" (beyond a small clock difference)
   */
  function roomLight(room, nowMs = Date.now()) {
    if (room.at - nowMs > ROOM_CLOCK_SLACK_MS) return { phase: "future", mg: 0, offAt: null };
    const mg = remainingMg(room.mg, (nowMs - room.at) / 3600000, room.halfLife);
    if (room.mg < SAFE_MG) return { phase: "off", mg, offAt: null };
    const offMs = room.at + room.halfLife * Math.log2(room.mg / SAFE_MG) * 3600000;
    const offAt = Math.ceil(offMs / 60000 - 1e-6) * 60000;
    return nowMs < offAt ? { phase: "on", mg: Math.max(SAFE_MG, mg), offAt } : { phase: "off", mg, offAt };
  }

  /** "05:07", "내일 05:07", "어제 23:40", "12월 20일 05:07" in the time zone of whoever is looking. */
  function formatMoment(epochMs, nowDate = new Date()) {
    const d = new Date(epochMs);
    const days = dayDiff(epochMs, nowDate);
    const day = { 0: "", 1: "내일 ", 2: "모레 ", "-1": "어제 " }[days] ?? `${d.getMonth() + 1}월 ${d.getDate()}일 `;
    return day + formatTime24(d.getHours() * 60 + d.getMinutes());
  }

  return {
    buildRoomHash,
    parseRoomHash,
    roomLight,
    formatMoment,
    SAFE_MG,
    CAUTION_MG,
    PREGNANT_HALF_LIFE,
    REDBULL_MG,
    BACCHUS_MG,
    HOT6_MG,
    MONSTER_MG,
    localDateKey,
    normClockMin,
    bedtimeAxisFor,
    getScrubberWindow,
    toNightAxis,
    hoursToBedtime,
    effectiveHalfLife,
    hoursBetween,
    remainingMg,
    itemEpochMs,
    bedtimeEpochMs,
    pinBedAfterDrink,
    setBedPin,
    getBedPin,
    sanitizeAndPruneTray,
    totalRemainingAtBedtime,
    remainingAtBedtimeOffset,
    remainingAtTime,
    latestCutoffTime,
    lampStatus,
    dailyLimitMg,
    formatTime24,
    formatTimeKo,
    formatTimeKoWas,
    formatDayTime,
    formatLoggedTime,
    formatGapKo,
    familiarEquivalent,
    latestIntakeAxis,
    buildDecaySeries,
    actualClearTime,
    drinkEpochMs,
    dayDiff,
    clearTime,
    nightAddonDelay,
    buildCutoffICS,
    seoulSunTimes,
    dawnWindowProgress,
  };
});
