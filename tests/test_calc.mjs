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
  assert.equal(Calc.remainingMg(null, 5, 5), 0);
});

test("latestCutoffTime handles normal, multi-day pregnant (B2), and existing tray (B7)", () => {
  // 100mg -> 25mg requires 2 half-lives = 10 hours before 23:30 => 13:30
  const res = Calc.latestCutoffTime(100, 23 * 60 + 30, 5.0, 25);
  assert.equal(res.alwaysSafe, false);
  assert.equal(res.daysBefore, 0);
  assert.equal(Calc.formatTime24(res.cutoffMin), "13:30");

  // B2: Pregnant (10.5h) with 236mg -> ~34h before 23:30 => previous day!
  const preg = Calc.latestCutoffTime(236, 23 * 60 + 30, 10.5, 25);
  assert.equal(preg.daysBefore, 1);
  assert.ok(preg.label.startsWith("전날 "), `expected 전날 prefix, got ${preg.label}`);

  // B7: Existing tray already over 25mg at bedtime -> impossible for caffeinated drink
  const over = Calc.latestCutoffTime(62.5, 23 * 60 + 30, 5.0, 25, 40);
  assert.equal(over.impossible, true);
});

test("B1: midnight rollover preserves late-night drinks via loggedAtMs and prunes old entries", () => {
  // Logged 22:00 on Dec 27; reopened at 00:05 on Dec 28 with bedtime 01:00 (Dec 28) -> 3h elapsed
  const loggedAtMs = new Date(2026, 11, 27, 22, 0, 0).getTime();
  const reopenDate = new Date(2026, 11, 28, 0, 5, 0);
  const tray = Calc.sanitizeAndPruneTray([{ id: "mega", brand: "메가", mg: 236, timeMin: 22 * 60, loggedAtMs }], reopenDate.getTime());
  assert.equal(tray.length, 1);
  const bedRem = Calc.totalRemainingAtBedtime(tray, 25 * 60, 5.0, reopenDate);
  const expected = 236 * Math.pow(0.5, 3 / 5);
  assert.ok(Math.abs(bedRem - expected) < 0.1, `expected ~${expected}, got ${bedRem}`);

  // Prunes items > 30h old & ignores corrupt null entries
  const old = Calc.sanitizeAndPruneTray([null, {}, { id: "old", mg: 150, timeMin: 600, loggedAtMs: loggedAtMs - 40 * 3600 * 1000 }], reopenDate.getTime());
  assert.equal(old.length, 0);
});

test("B3: latestIntakeAxis finds latest drink regardless of logging order", () => {
  const items = [
    { mg: 236, timeMin: 16 * 60 },
    { mg: 150, timeMin: 9 * 60 },
  ];
  assert.equal(Calc.latestIntakeAxis(items), 16 * 60);
  const c50 = Calc.actualClearTime(items, Calc.latestIntakeAxis(items), 5.0, 50);
  assert.equal(c50.dayOffset, 1);
  assert.equal(Calc.formatTime24(c50.clearMin), "04:46");
});

test("B9 & B11: post-midnight day labels, multi-day 모레 prefix, and native Korean copula", () => {
  assert.equal(Calc.formatDayTime(30, 0), "오늘 새벽 00:30");
  assert.equal(Calc.formatDayTime(9 * 60, 14), "오늘 09:00");
  assert.equal(Calc.formatDayTime(1470, 14), "내일 00:30");
  assert.equal(Calc.formatTimeKoWas(7 * 60 + 18), "오전 7시 18분이었습니다");
  assert.equal(Calc.formatTimeKoWas(7 * 60), "오전 7시였습니다");

  // Pregnant 10.5h half-life with 236mg at 16:00 -> <25mg takes ~34h -> dayOffset=2 ('모레 ')
  const c25 = Calc.actualClearTime([{ mg: 236, timeMin: 16 * 60 }], 16 * 60, 10.5, 25);
  assert.equal(c25.dayOffset, 2);
  assert.equal(c25.dayPrefix, "모레 ");
});

test("B10: buildCutoffICS at 00:30 schedules upcoming morning cutoff on SAME day", () => {
  const base = new Date(2026, 11, 28, 0, 30, 0);
  const ics = Calc.buildCutoffICS("메가커피", { cutoffMin: 7 * 60 + 18, daysBefore: 0 }, 23 * 60 + 30, base);
  assert.ok(ics.includes("DTSTART:20261228T071800"), `expected Dec 28 morning, got:\n${ics}`);
});

test("hoursToBedtime does not wrap +24h when bedtime has just passed", () => {
  const past = Calc.hoursToBedtime(23 * 60 + 35, 23 * 60 + 30);
  assert.equal(past.pastBedtime, true);
  assert.equal(past.hours, 0);
  const rem = Calc.totalRemainingAtBedtime([{ mg: 236, timeMin: 23 * 60 + 35 }], 23 * 60 + 30, 5.0);
  assert.equal(rem, 236);
  assert.equal(Calc.lampStatus(rem), "on");
});

test("dailyLimitMg and pregnant effectiveHalfLife follow verified standards", () => {
  assert.equal(Calc.dailyLimitMg("adult"), 400);
  assert.equal(Calc.dailyLimitMg("pregnant"), 300);
  assert.equal(Calc.dailyLimitMg("teen", 60), 150);
  assert.equal(Calc.effectiveHalfLife("adult", 5.0), 5.0);
  assert.equal(Calc.effectiveHalfLife("pregnant", 5.0), 10.5);
});
