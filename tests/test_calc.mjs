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
  const res = Calc.latestCutoffTime(100, 23 * 60 + 30, 5.0, 25);
  assert.equal(res.alwaysSafe, false);
  assert.equal(res.daysBefore, 0);
  assert.equal(Calc.formatTime24(res.cutoffMin), "13:30");

  // Pregnant (10.5h) with 236mg -> ~34h before 23:30 => previous day!
  const preg = Calc.latestCutoffTime(236, 23 * 60 + 30, 10.5, 25);
  assert.equal(preg.daysBefore, 1);
  assert.ok(preg.label.startsWith("전날 "), `expected 전날 prefix, got ${preg.label}`);

  // Existing tray already over 25mg at bedtime -> impossible for caffeinated drink
  const over = Calc.latestCutoffTime(62.5, 23 * 60 + 30, 5.0, 25, 40);
  assert.equal(over.impossible, true);
});

test("Item 11: midnight rollover preserves drinks and next-morning label shows 어제 20:00", () => {
  const loggedAtMs = new Date(2026, 11, 27, 20, 0, 0).getTime();
  const nextMorning = new Date(2026, 11, 28, 8, 30, 0);
  const tray = Calc.sanitizeAndPruneTray(
    [{ id: "mega", brand: "메가MGC커피", mg: 236, timeMin: 20 * 60, loggedAtMs }],
    nextMorning.getTime()
  );
  assert.equal(tray.length, 1);
  assert.equal(Calc.formatLoggedTime(tray[0], nextMorning), "어제 20:00");
  assert.equal(Calc.formatLoggedTime(tray[0], new Date(2026, 11, 27, 21, 0, 0)), "오늘 20:00");

  // At 00:05 Dec 28 with bedtime 01:00 Dec 28 -> 5h elapsed since 20:00 Dec 27 -> 118mg
  const midnightReopen = new Date(2026, 11, 28, 0, 5, 0);
  const bedRem = Calc.totalRemainingAtBedtime(tray, 25 * 60, 5.0, midnightReopen);
  assert.ok(Math.abs(bedRem - 118) < 0.1, `expected ~118, got ${bedRem}`);

  // Prunes items > 24h old & ignores corrupt entries
  const old = Calc.sanitizeAndPruneTray(
    [null, {}, { id: "old", mg: 150, timeMin: 600, loggedAtMs: loggedAtMs - 30 * 3600 * 1000 }],
    nextMorning.getTime()
  );
  assert.equal(old.length, 0);
});

test("Item 13: latestIntakeAxis finds latest drink regardless of logging order", () => {
  const items = [
    { mg: 236, timeMin: 16 * 60 },
    { mg: 150, timeMin: 9 * 60 },
  ];
  assert.equal(Calc.latestIntakeAxis(items), 16 * 60);
  const c50 = Calc.actualClearTime(items, Calc.latestIntakeAxis(items), 5.0, 50);
  assert.equal(c50.dayOffset, 1);
  assert.equal(Calc.formatTime24(c50.clearMin), "04:46");
});

test("Items 17 & B11: post-midnight day labels, multi-day 모레 prefix, and native Korean copula", () => {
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

test("Item 17: buildCutoffICS at 00:30 schedules upcoming morning cutoff on SAME day", () => {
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

test("seoulSunTimes and dawnWindowProgress accurately detect sunrise crossing", () => {
  const dec = Calc.seoulSunTimes(new Date(2026, 11, 28));
  assert.ok(dec.sunriseMin >= 464 && dec.sunriseMin <= 469, `Dec 28 Seoul sunrise ~07:46, got ${dec.sunriseStr}`);
  assert.ok(dec.twilightMin >= 434 && dec.twilightMin <= 440, `Dec 28 Seoul twilight ~07:16, got ${dec.twilightStr}`);

  // 04:40 clear time is dark night (dawnLevel = 0)
  const dark = Calc.dawnWindowProgress({ dayOffset: 1, clearMin: 280, alreadyClear: false }, "on", new Date(2026, 11, 27));
  assert.equal(dark.dawnLevel, 0);
  assert.equal(dark.pastSunrise, false);

  // 10:32 clear time crosses sunrise (dawnLevel >= 0.65, pastSunrise = true)
  const sunny = Calc.dawnWindowProgress({ dayOffset: 1, clearMin: 632, alreadyClear: false }, "on", new Date(2026, 11, 27));
  assert.equal(sunny.pastSunrise, true);
  assert.ok(sunny.dawnLevel >= 0.65);

  // When lights can turn off at bedtime, window always stays night
  const off = Calc.dawnWindowProgress({ dayOffset: 1, clearMin: 632, alreadyClear: false }, "off", new Date(2026, 11, 27));
  assert.equal(off.dawnLevel, 0);
});

test("remainingAtBedtimeOffset smoothly decays across midnight into next morning", () => {
  const items = [{ mg: 236, timeMin: 16 * 60 }];
  // 23:30 (+0h, 7.5h elapsed) -> ~83.44mg
  const atBed = Calc.remainingAtBedtimeOffset(items, 23 * 60 + 30, 0, 5.0);
  assert.ok(Math.abs(atBed - 83.44) < 0.2, `expected ~83.44, got ${atBed}`);
  // 03:30 (+4h, 11.5h elapsed) -> ~47.92mg
  const at330 = Calc.remainingAtBedtimeOffset(items, 23 * 60 + 30, 240, 5.0);
  assert.ok(Math.abs(at330 - 47.92) < 0.2, `expected ~47.92, got ${at330}`);
  // 08:30 (+9h, 16.5h elapsed) -> ~23.96mg (< 25mg lights out!)
  const at830 = Calc.remainingAtBedtimeOffset(items, 23 * 60 + 30, 540, 5.0);
  assert.ok(at830 < 25 && at830 > 23.5, `expected ~23.96, got ${at830}`);

  // 3 cups of Mega Coffee (708mg) at 22:00 -> needs ~24h (well past +12h!) to drop below 25mg
  const threeCups = [
    { mg: 236, timeMin: 22 * 60 },
    { mg: 236, timeMin: 22 * 60 },
    { mg: 236, timeMin: 22 * 60 },
  ];
  const at12h = Calc.remainingAtBedtimeOffset(threeCups, 23 * 60 + 30, 720, 5.0);
  const at23h = Calc.remainingAtBedtimeOffset(threeCups, 23 * 60 + 30, 23 * 60, 5.0);
  assert.ok(at12h > 100, `3 cups at +12h still high (~109mg), got ${at12h}`);
  assert.ok(at23h < 25, `3 cups at +23h drops below 25mg, got ${at23h}`);
});

test("log-scale caffeineToIntensity dims visibly across 700mg -> 300mg -> 120mg -> 25mg -> 0", () => {
  const Stage = require("../src/stage.js");
  const i700 = Stage.caffeineToIntensity(700, { peakMg: 700 });
  const i350 = Stage.caffeineToIntensity(350, { peakMg: 700 });
  const i140 = Stage.caffeineToIntensity(140, { peakMg: 700 });
  const i40 = Stage.caffeineToIntensity(40, { peakMg: 700 });
  const i20 = Stage.caffeineToIntensity(20, { peakMg: 700 });
  assert.ok(i700 > i350 + 0.12, `expected visible drop 700->350: ${i700} vs ${i350}`);
  assert.ok(i350 > i140 + 0.15, `expected visible drop 350->140: ${i350} vs ${i140}`);
  assert.ok(i140 > i40 + 0.2, `expected visible drop 140->40: ${i140} vs ${i40}`);
  assert.equal(i20, 0);
});

test("full 24-hour bedtime support: shift worker (08:00), afternoon nap (14:30), early sleeper (20:00)", () => {
  // Shift worker sleeping at 08:00, drinking at 22:00 -> 10 hours before sleep -> 236mg -> 59mg
  const shift = Calc.hoursToBedtime(22 * 60, 8 * 60);
  assert.equal(shift.pastBedtime, false);
  assert.equal(shift.hours, 10);
  const shiftRem = Calc.remainingAtBedtimeOffset([{ mg: 236, timeMin: 22 * 60 }], 8 * 60, 0, 5.0);
  assert.ok(Math.abs(shiftRem - 59) < 0.1, `expected 59mg, got ${shiftRem}`);

  // 15 min past 08:00 shift bedtime (08:15) -> pastBedtime true
  const shiftPast = Calc.hoursToBedtime(8 * 60 + 15, 8 * 60);
  assert.equal(shiftPast.pastBedtime, true);
  assert.equal(shiftPast.hours, 0);

  // Afternoon nap at 14:30, drinking at 12:30 -> 2 hours before nap
  const nap = Calc.hoursToBedtime(12 * 60 + 30, 14 * 60 + 30);
  assert.equal(nap.pastBedtime, false);
  assert.equal(nap.hours, 2);

  // Adaptive scrubber window centers around 08:00 shift bedtime
  const win = Calc.getScrubberWindow(8 * 60);
  assert.equal(win.max - win.min, 20 * 60);
  assert.equal(Calc.formatTime24(win.bedAxis), "08:00");
});

test("drinkEpochMs keeps preview and record on the same day around midnight and for shift workers", () => {
  const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();
  // 22:00 now, bed 08:00 -> 05:30 is tomorrow morning
  assert.equal(Calc.drinkEpochMs(330, 480, new Date(at(28, 22))), at(29, 5, 30));
  // 04:00 now, bed 08:00 -> 04:00 is right now
  assert.equal(Calc.drinkEpochMs(240, 480, new Date(at(28, 4))), at(28, 4));
  // 00:30 now, bed 23:30 (just passed) -> 22:00 was yesterday
  assert.equal(Calc.drinkEpochMs(1320, 1410, new Date(at(28, 0, 30))), at(27, 22));
});

test("clearTime says 오늘/내일 by the real calendar and matches the hand calculation", () => {
  const now = new Date(2026, 11, 28, 0, 30);
  const c = Calc.clearTime([{ mg: 62.5, timeMin: 30, loggedAtMs: now.getTime() }], 1410, 5, 25, now);
  assert.equal(c.dayPrefix, "");
  assert.equal(Calc.formatTime24(c.clearMin), "07:07");
  const later = new Date(2026, 11, 28, 14, 4);
  const d = Calc.clearTime([{ mg: 62.5, timeMin: 840, loggedAtMs: new Date(2026, 11, 28, 14, 0).getTime() }], 1410, 5, 25, later);
  assert.equal(Calc.formatTime24(d.clearMin), "20:37");
});

test("a bedtime set on the dial is always the next one after the drink", () => {
  const at = new Date();
  at.setHours(14, 0, 0, 0);
  const day = 86400000;
  try {
    if (at.getTime() + 23 * 3600000 > Date.now()) {
      Calc.pinBedAfterDrink(840, 780, at); // drink 14:00, dial turned to 13:00
      assert.equal(Calc.hoursToBedtime(840, 780).hours, 23);
      assert.equal(Calc.hoursToBedtime(840, 780).pastBedtime, false);
      assert.equal(Calc.bedtimeEpochMs(780, at), at.getTime() + day - 3600000);
      assert.equal(Calc.drinkEpochMs(840, 780, at), at.getTime());
    }
    Calc.pinBedAfterDrink(840, 1410, at); // the usual evening needs no date
    assert.equal(Calc.getBedPin(), 0);
  } finally {
    Calc.setBedPin(0);
  }
  // Sliding the drink past bedtime is still drinking late
  assert.equal(Calc.hoursToBedtime(30, 1410).pastBedtime, true);
  assert.equal(Calc.formatGapKo(30, 1410), "잘 시각보다 1시간 늦게 마심");
});

test("room link: the hash round-trips and goes dark at the minute the app shows", () => {
  const at = new Date(2026, 11, 28, 22, 30, 12, 345).getTime();
  const now = at + 60000;
  const hash = Calc.buildRoomHash([{ mg: 62.5, loggedAtMs: at }], 5, now);
  assert.equal(hash, `#t=${at}&mg=62.5&hl=5`);
  const room = Calc.parseRoomHash(hash);
  const { offAt } = Calc.roomLight(room, now);
  const clear = Calc.clearTime([{ mg: 62.5, timeMin: 1350, loggedAtMs: at }], 1410, 5, 25, new Date(now));
  assert.equal(new Date(offAt).getHours() * 60 + new Date(offAt).getMinutes(), clear.clearMin);
  assert.equal(Calc.roomLight(room, offAt - 1).phase, "on");
  assert.ok(Calc.roomLight(room, offAt - 1).mg >= 25);
  assert.equal(Calc.roomLight(room, offAt).phase, "off");
  assert.equal(Calc.roomLight(room, at + 5 * 3600000).mg, 31.25);
});

test("room link: several cups decay as their sum, later cups are left out", () => {
  const at = Date.UTC(2026, 11, 28, 1);
  const h = 3600000;
  const cups = [{ mg: 236, loggedAtMs: at }, { mg: 62.5, loggedAtMs: at + 5 * h }, { mg: 100, loggedAtMs: at + 9 * h }];
  const room = Calc.parseRoomHash(Calc.buildRoomHash(cups, 5, at + 6 * h));
  assert.equal(room.at, at + 5 * h);
  assert.equal(room.mg, 180.5);
  const want = Calc.remainingAtTime(cups.slice(0, 2), 0, 5, at + 8 * h);
  assert.ok(Math.abs(Calc.roomLight(room, at + 8 * h).mg - want) < 0.001);
  assert.equal(Calc.buildRoomHash([cups[2]], 5, at), null);
  assert.equal(Calc.buildRoomHash([], 5, at), null);
});

test("room link: broken, huge and future values never light a room", () => {
  const t = Date.UTC(2026, 11, 28);
  for (const bad of [
    "", "#", "#t=&mg=&hl=", `#t=${t}&mg=62.5`, `#t=${t}&mg=0&hl=5`, `#t=${t}&mg=-5&hl=5`, `#t=${t}&mg=2001&hl=5`,
    `#t=${t}&mg=1e3&hl=5`, `#t=${t}&mg=NaN&hl=5`, `#t=${t}&mg=62.5&hl=0`, `#t=${t}&mg=62.5&hl=99`, `#t=1&mg=62.5&hl=5`,
    `#t=99999999999999&mg=62.5&hl=5`, `#t=${t}&mg=<img src=x>&hl=5`, "#%E0%A4%A",
  ]) assert.equal(Calc.parseRoomHash(bad), null, bad);
  const room = Calc.parseRoomHash(`#t=${t}&mg=62.5&hl=5`);
  assert.equal(Calc.roomLight(room, t - 11 * 60000).phase, "future");
  // The friend's clock runs a few minutes behind: treat it as just drunk
  assert.deepEqual([Calc.roomLight(room, t - 5 * 60000).phase, Calc.roomLight(room, t - 5 * 60000).mg], ["on", 62.5]);
  assert.deepEqual(Calc.roomLight({ at: t, mg: 20, halfLife: 5 }, t).offAt, null);
});

test("formatMoment names the day as the viewer sees it", () => {
  const now = new Date(2026, 11, 28, 23, 50);
  const at = (d, h, m) => new Date(2026, 11, d, h, m).getTime();
  assert.equal(Calc.formatMoment(at(29, 5, 7), now), "내일 05:07");
  assert.equal(Calc.formatMoment(at(28, 5, 7), now), "05:07");
  assert.equal(Calc.formatMoment(at(27, 5, 7), now), "어제 05:07");
  assert.equal(Calc.formatMoment(at(20, 5, 7), now), "12월 20일 05:07");
});

test("until 05:00 the night still belongs to the bedtime just passed", () => {
  for (const [h, m] of [[2, 20], [2, 40], [4, 59]]) {
    const now = new Date(2026, 11, 30, h, m);
    assert.equal(new Date(Calc.bedtimeEpochMs(1410, now)).getDate(), 29, `${h}:${m}`);
    assert.equal(Calc.hoursToBedtime(h * 60 + m, 1410).pastBedtime, true);
  }
  assert.equal(Calc.hoursToBedtime(300, 1410).pastBedtime, false);
  assert.equal(new Date(Calc.bedtimeEpochMs(1410, new Date(2026, 11, 30, 5, 0))).getDate(), 30);
  // A daytime sleeper keeps the 3 hours
  assert.equal(Calc.hoursToBedtime(660, 480).pastBedtime, true);
  assert.equal(Calc.hoursToBedtime(661, 480).pastBedtime, false);
});
