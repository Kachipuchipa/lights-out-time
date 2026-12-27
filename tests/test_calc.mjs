import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Calc = require("../src/calc.js");

test("hoursBetween handles same-day and across-midnight", () => {
  assert.equal(Calc.hoursBetween(16 * 60, 23 * 60 + 30), 7.5);
  assert.equal(Calc.hoursBetween(22 * 60, 1 * 60), 3.0);
  assert.equal(Calc.hoursBetween(14 * 60, 14 * 60), 0);
});

test("remainingMg halves every half-life", () => {
  assert.equal(Calc.remainingMg(200, 5, 5), 100);
  assert.equal(Calc.remainingMg(200, 10, 5), 50);
  assert.equal(Calc.remainingMg(0, 5, 5), 0);
});

test("latestCutoffTime computes accurate cutoff before bedtime", () => {
  // 100mg -> 25mg requires 2 half-lives = 10 hours before 23:30 => 13:30
  const res = Calc.latestCutoffTime(100, 23 * 60 + 30, 5.0, 25);
  assert.equal(res.alwaysSafe, false);
  assert.equal(Calc.formatTime24(res.cutoffMin), "13:30");

  // 10mg decaf is always safe (< 25mg)
  const decaf = Calc.latestCutoffTime(10, 23 * 60 + 30, 5.0, 25);
  assert.equal(decaf.alwaysSafe, true);
});

test("totalRemainingAtBedtime sums multiple intakes properly", () => {
  // 09:00 150mg + 16:00 236mg -> at 23:30 (14.5h and 7.5h elapsed, HL=5)
  const rem = Calc.totalRemainingAtBedtime(
    [
      { mg: 150, timeMin: 9 * 60 },
      { mg: 236, timeMin: 16 * 60 },
    ],
    23 * 60 + 30,
    5.0
  );
  const expected = 150 * Math.pow(0.5, 14.5 / 5) + 236 * Math.pow(0.5, 7.5 / 5);
  assert.ok(Math.abs(rem - expected) < 0.01);
  assert.equal(Calc.lampStatus(rem), "on");
});

test("dailyLimitMg follows MFDS thresholds", () => {
  assert.equal(Calc.dailyLimitMg("adult"), 400);
  assert.equal(Calc.dailyLimitMg("pregnant"), 300);
  assert.equal(Calc.dailyLimitMg("teen", 60), 150);
});

test("buildCutoffICS produces valid VCALENDAR string", () => {
  const ics = Calc.buildCutoffICS("메가커피 아메리카노", 12 * 60 + 50, 23 * 60 + 30, new Date("2026-12-27T16:00:00+09:00"));
  assert.ok(ics.includes("BEGIN:VCALENDAR"));
  assert.ok(ics.includes("SUMMARY:[불 꺼질 시간] 메가커피 아메리카노 마지막 마감 시각"));
  assert.ok(ics.includes("DTSTART:20261228T125000"));
  assert.ok(ics.includes("END:VCALENDAR"));
});

test("actualClearTime and nightAddonDelay compute accurate clearance and zero-mg non-delay", () => {
  // 15:00 200mg -> at 20:00 (1 HL = 5h) 100mg remains -> needs 5h more for 50mg (01:00 next day)
  const base = [{ mg: 200, timeMin: 15 * 60 }];
  const c50 = Calc.actualClearTime(base, 20 * 60, 5.0, 50);
  assert.equal(c50.alreadyClear, false);
  assert.equal(c50.nextDay, true);
  assert.equal(Calc.formatTime24(c50.clearMin), "01:00");

  // Adding 0mg herbal tea at 21:00 causes 0 delay
  const zeroDelay = Calc.nightAddonDelay(base, 0, 21 * 60, 5.0, 50);
  assert.equal(zeroDelay.delayMins, 0);

  // Adding 50mg black tea at 21:00 significantly delays <50mg clearance
  const trapDelay = Calc.nightAddonDelay(base, 50, 21 * 60, 5.0, 50);
  assert.ok(trapDelay.delayMins >= 140 && trapDelay.delayMins <= 220, `unexpected delay: ${trapDelay.delayMins}`);

  // remainingAtTime at 20:00 (5h after 15:00 200mg) equals 100mg
  assert.equal(Calc.remainingAtTime(base, 20 * 60, 5.0), 100);
});

test("hoursToBedtime does not wrap +24h when bedtime has just passed", () => {
  // 23:35 drinking with 23:30 bedtime -> pastBedtime=true, hours=0 (stays 100% dose!)
  const past = Calc.hoursToBedtime(23 * 60 + 35, 23 * 60 + 30);
  assert.equal(past.pastBedtime, true);
  assert.equal(past.hours, 0);

  const rem = Calc.totalRemainingAtBedtime([{ mg: 236, timeMin: 23 * 60 + 35 }], 23 * 60 + 30, 5.0);
  assert.equal(rem, 236);
  assert.equal(Calc.lampStatus(rem), "on");

  // 00:15 drinking with 01:00 (1500) bedtime -> 0.75h remaining
  const late = Calc.hoursToBedtime(15, 25 * 60);
  assert.equal(late.pastBedtime, false);
  assert.equal(late.hours, 0.75);
});

test("localDateKey uses local calendar date and effectiveHalfLife slows for pregnancy", () => {
  assert.equal(Calc.localDateKey(new Date(2026, 11, 27, 8, 30)), "2026-12-27");
  assert.equal(Calc.effectiveHalfLife("adult", 5.0), 5.0);
  assert.equal(Calc.effectiveHalfLife("pregnant", 5.0), 10.0);
  assert.equal(Calc.formatDayTime(9 * 60), "오늘 09:00");
  assert.equal(Calc.formatDayTime(1470), "내일 00:30");
  assert.equal(Calc.formatGapKo(16 * 60, 23 * 60 + 30), "취침까지 7시간 30분");
  assert.equal(Calc.formatGapKo(23 * 60 + 35, 23 * 60 + 30), "취침 시각 5분 지남");
});
