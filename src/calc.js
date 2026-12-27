/**
 * Pure deterministic caffeine pharmacokinetics & sleep cutoff calculator.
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
  const PREGNANT_HALF_LIFE = 10.0;
  const REDBULL_MG = 62.5;
  const BACCHUS_MG = 30;
  const HOT6_MG = 60;
  const MONSTER_MG = 100;

  /**
   * Local calendar date key "YYYY-MM-DD" (avoids UTC midnight / KST 09:00 rollover bug).
   */
  function localDateKey(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  /**
   * Map a clock minute (0..1439) onto the continuous daytime-to-late-night axis:
   * 05:00..23:59 -> 300..1439, 00:00..04:59 -> 1440..1739.
   */
  function toNightAxis(min) {
    if (min >= 1260) return min; // already on night axis (21:00..03:00+)
    const norm = ((min % 1440) + 1440) % 1440;
    return norm < 300 ? norm + 1440 : norm;
  }

  /**
   * Hours remaining from `drinkTimeMin` until `bedtimeMin` (continuous night axis 1260..1620).
   * If `drinkTimeMin` is ALREADY at or past `bedtimeMin`, returns { hours: 0, pastBedtime: true, diffMins }
   * instead of wrapping +24 hours to tomorrow night!
   */
  function hoursToBedtime(drinkTimeMin, bedtimeMin) {
    const bedAxis = bedtimeMin >= 1260 ? bedtimeMin : toNightAxis(bedtimeMin);
    const drinkAxis = toNightAxis(drinkTimeMin);
    const diff = bedAxis - drinkAxis;
    if (diff <= 0) {
      return { hours: 0, pastBedtime: true, diffMins: diff };
    }
    return { hours: diff / 60, pastBedtime: false, diffMins: diff };
  }

  /**
   * Unambiguous day + 24h time string on the continuous day/night axis:
   * 300..1439 -> "오늘 HH:MM", 1440+ -> "내일 HH:MM".
   */
  function formatDayTime(min) {
    const axis = toNightAxis(min);
    const day = axis >= 1440 ? "내일" : "오늘";
    return `${day} ${formatTime24(axis)}`;
  }

  /**
   * Human-readable gap between drinkTimeMin and bedtimeMin.
   */
  function formatGapKo(drinkTimeMin, bedtimeMin) {
    const { pastBedtime, diffMins } = hoursToBedtime(drinkTimeMin, bedtimeMin);
    const absM = Math.abs(Math.round(diffMins));
    const h = Math.floor(absM / 60);
    const m = absM % 60;
    const span = h === 0 ? `${m}분` : m === 0 ? `${h}시간` : `${h}시간 ${m}분`;
    if (absM === 0) return "취침 시각과 동일";
    return pastBedtime ? `취침 시각 ${span} 지남` : `취침까지 ${span}`;
  }

  /**
   * Effective caffeine half-life accounting for pregnancy (CYP1A2 slows 2-3x in pregnancy).
   */
  function effectiveHalfLife(profile = "adult", selectedHalfLife = 5.0) {
    if (profile === "pregnant") return Math.max(PREGNANT_HALF_LIFE, selectedHalfLife);
    return selectedHalfLife;
  }

  /**
   * Hours elapsed from startMin (0..1439) to targetMin (0..1439).
   * If targetMin < startMin, assumes target is the next day (e.g. 16:00 -> 01:00 = 9h).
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
    if (doseMg === null || doseMg === undefined || doseMg <= 0) return 0;
    if (elapsedHours <= 0) return doseMg;
    return doseMg * Math.pow(0.5, elapsedHours / halfLifeHours);
  }

  /**
   * Compute total remaining caffeine at bedtimeMin from a list of intake items:
   * items: [{ mg: number, timeMin: number }]
   * Never wraps past-bedtime intakes +24h into tomorrow night.
   */
  function totalRemainingAtBedtime(items, bedtimeMin, halfLifeHours = 5.0) {
    let total = 0;
    for (const it of items) {
      if (it.mg === null || it.mg === undefined || it.mg <= 0) continue;
      const { hours } = hoursToBedtime(it.timeMin, bedtimeMin);
      total += remainingMg(it.mg, hours, halfLifeHours);
    }
    return total;
  }

  /**
   * Latest time (minutes from 00:00) you can drink doseMg so that
   * remaining caffeine at bedtimeMin stays below targetMg (default SAFE_MG=25).
   * Returns { cutoffMin, hoursBeforeBed, alwaysSafe }.
   */
  function latestCutoffTime(doseMg, bedtimeMin, halfLifeHours = 5.0, targetMg = SAFE_MG) {
    if (doseMg <= targetMg) {
      return { cutoffMin: bedtimeMin, hoursBeforeBed: 0, alwaysSafe: true };
    }
    const hoursNeeded = halfLifeHours * Math.log2(doseMg / targetMg);
    const minsNeeded = Math.ceil(hoursNeeded * 60);
    const cutoffMin = ((bedtimeMin - minsNeeded) % 1440 + 1440) % 1440;
    return {
      cutoffMin,
      hoursBeforeBed: hoursNeeded,
      alwaysSafe: false,
    };
  }

  /**
   * Sleep status lamp state:
   * - "off": < 25mg (불 꺼짐 · 안심)
   * - "dim": 25..49.9mg (노란 스탠드 · 민감군 주의)
   * - "on": >= 50mg (눈 번쩍 켜짐 · 각성 주의)
   */
  function lampStatus(remMg) {
    if (remMg < SAFE_MG) return "off";
    if (remMg < CAUTION_MG) return "dim";
    return "on";
  }

  /**
   * Daily MFDS recommended limit (mg).
   * profile: "adult" | "pregnant" | "teen"
   */
  function dailyLimitMg(profile = "adult", weightKg = 60) {
    if (profile === "pregnant") return 300;
    if (profile === "teen") return Math.round(Math.max(25, Math.min(120, weightKg)) * 2.5);
    return 400;
  }

  /**
   * Format minutes (0..1439) as "HH:MM" or Korean "오후 3:30".
   */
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
   * Convert mg to a vivid, familiar Korean drink equivalent.
   */
  function familiarEquivalent(mg) {
    if (mg < 8) return "거의 없음";
    if (mg < 45) return `박카스 ${(mg / BACCHUS_MG).toFixed(1)}병 분량`;
    if (mg < 90) return `레드불 ${(mg / REDBULL_MG).toFixed(1)}캔 분량`;
    return `몬스터 ${(mg / MONSTER_MG).toFixed(1)}캔 분량`;
  }

  /**
   * Generate hourly decay curve points from drinkMin for durationHours.
   */
  function buildDecaySeries(items, startMin, durationHours = 12, halfLifeHours = 5.0) {
    const pts = [];
    for (let step = 0; step <= durationHours * 2; step++) {
      const offsetH = step * 0.5;
      const tMin = (startMin + Math.round(offsetH * 60)) % 1440;
      let total = 0;
      for (const it of items) {
        // Compute elapsed hours relative to timeline point
        let elapsed = (startMin + offsetH * 60 - it.timeMin) / 60;
        if (elapsed < -12) elapsed += 24;
        if (elapsed >= 0) {
          total += remainingMg(it.mg, elapsed, halfLifeHours);
        }
      }
      pts.push({ offsetH, timeMin: tMin, mg: Math.round(total * 10) / 10 });
    }
    return pts;
  }

  /**
   * Remaining caffeine mg from `items` at a specific reference time `atMin` (0..1439).
   * Counts intakes whose timeMin <= atMin (or from earlier in the same 24h cycle).
   */
  function remainingAtTime(items, atMin, halfLifeHours = 5.0) {
    let total = 0;
    for (const it of items) {
      let elapsed = (atMin - it.timeMin) / 60;
      if (elapsed < -12) elapsed += 24;
      if (elapsed >= 0) {
        total += remainingMg(it.mg, elapsed, halfLifeHours);
      }
    }
    return total;
  }

  /**
   * Compute exact clock time (minutes from 00:00) when total remaining caffeine
   * from `items` (at or after `refMin`) decays below `targetMg`.
   * Returns { clearMin, hoursFromRef, nextDay, alreadyClear }.
   */
  function actualClearTime(items, refMin, halfLifeHours = 5.0, targetMg = SAFE_MG) {
    const currentMg = remainingAtTime(items, refMin, halfLifeHours);
    if (currentMg < targetMg) {
      return { clearMin: refMin % 1440, hoursFromRef: 0, nextDay: false, alreadyClear: true };
    }
    const hoursNeeded = halfLifeHours * Math.log2(currentMg / targetMg);
    const totalMin = refMin + Math.ceil(hoursNeeded * 60);
    return {
      clearMin: ((totalMin % 1440) + 1440) % 1440,
      hoursFromRef: Math.round(hoursNeeded * 10) / 10,
      nextDay: totalMin >= 1440,
      alreadyClear: false,
    };
  }

  /**
   * Compute how much later the caffeine clearance line (< targetMg) is pushed
   * if the user adds `addonMg` at `addonTimeMin` on top of `baseItems`.
   */
  function nightAddonDelay(baseItems, addonMg, addonTimeMin, halfLifeHours = 5.0, targetMg = CAUTION_MG) {
    const baseClear = actualClearTime(baseItems, addonTimeMin, halfLifeHours, targetMg);
    if (addonMg <= 0) {
      return {
        baseClear,
        withAddon: baseClear,
        delayMins: 0,
      };
    }
    const combined = baseItems.concat([{ mg: addonMg, timeMin: addonTimeMin }]);
    const withAddon = actualClearTime(combined, addonTimeMin, halfLifeHours, targetMg);
    const delayMins = Math.max(0, Math.round((withAddon.hoursFromRef - baseClear.hoursFromRef) * 60));
    return {
      baseClear,
      withAddon,
      delayMins,
    };
  }

  /**
   * Build a downloadable .ics calendar reminder for tomorrow's cutoff time.
   */
  function buildCutoffICS(drinkName, cutoffMin, bedtimeMin, baseDate = new Date()) {
    const d = new Date(baseDate.getTime());
    d.setDate(d.getDate() + 1);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const h = Math.floor(((cutoffMin % 1440) + 1440) % 1440 / 60);
    const mi = Math.round(((cutoffMin % 1440) + 1440) % 1440 % 60);
    const start = `${yyyy}${mm}${dd}T${String(h).padStart(2, "0")}${String(mi).padStart(2, "0")}00`;
    const endDate = new Date(yyyy, d.getMonth(), d.getDate(), h, mi + 15);
    const end = `${endDate.getFullYear()}${String(endDate.getMonth() + 1).padStart(2, "0")}${String(endDate.getDate()).padStart(2, "0")}T${String(endDate.getHours()).padStart(2, "0")}${String(endDate.getMinutes()).padStart(2, "0")}00`;
    const stamp = `${yyyy}${mm}${dd}T000000Z`;
    return [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//LightsOutCaffeine//GenRank2027//KO",
      "BEGIN:VEVENT",
      `UID:lightsout-${yyyy}${mm}${dd}-${h}${mi}@caffeine`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:[불 꺼질 시간] ${drinkName} 마지막 마감 시각`,
      `DESCRIPTION:${formatTimeKo(bedtimeMin)} 취침 기준, ${drinkName}은(는) 지금까지만 마셔야 잠들 때 카페인이 25mg 아래로 내려갑니다. 출처: GenRank.com`,
      "BEGIN:VALARM",
      "TRIGGER:-PT10M",
      "ACTION:DISPLAY",
      `DESCRIPTION:${drinkName} 마실 수 있는 마감 10분 전입니다.`,
      "END:VALARM",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
  }

  return {
    SAFE_MG,
    CAUTION_MG,
    PREGNANT_HALF_LIFE,
    REDBULL_MG,
    BACCHUS_MG,
    HOT6_MG,
    MONSTER_MG,
    localDateKey,
    toNightAxis,
    hoursToBedtime,
    effectiveHalfLife,
    hoursBetween,
    remainingMg,
    totalRemainingAtBedtime,
    latestCutoffTime,
    lampStatus,
    dailyLimitMg,
    formatTime24,
    formatTimeKo,
    formatDayTime,
    formatGapKo,
    familiarEquivalent,
    buildDecaySeries,
    remainingAtTime,
    actualClearTime,
    nightAddonDelay,
    buildCutoffICS,
  };
});
