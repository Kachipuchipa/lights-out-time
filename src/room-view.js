/* 내 방: 고른 음료를 탁자에 놓고, 잘 때 남는 카페인만큼 스탠드를 켠다. */
(function () {
  "use strict";
  const N = window.Night, Calc = window.CaffeineCalc, cv = document.getElementById("bedroom-canvas"), cap = document.getElementById("room-cap");
  if (!cv || !window.BedroomStage) return;
  const stage = window.BedroomStage.createStage(cv, { plainClock: true }); let seen = false;
  N.on((s) => {
    const d = N.drink(), j = N.judge(d, s.min, s.ml), rem = s.justLogged || !d ? j.had : j.rem, st = Calc.lampStatus(rem);
    const cups = s.tray.slice(-11).map((t) => ({ container: N.S.data.byId[t.id] ? N.img(N.S.data.byId[t.id]).slice(6, -9) : t.container, label: "" }));
    stage.setState({ status: st, remMg: st === "off" ? Math.min(rem, Calc.SAFE_MG - 1) : rem, peakMg: Math.max(150, rem), overLimit: false, clockStr: Calc.formatTime24(s.bed), showClock: true, dayNote: "잘 시각", nightstandItems: cups, drinkItem: d && !s.justLogged ? N.img(d).slice(6, -9) : null, hudLabel: "", snap: !seen });
    seen = true; cap.textContent = st === "off" ? `잘 시각 ${Calc.formatTime24(s.bed)}, 내 방 불을 끕니다` : `잘 시각 ${Calc.formatTime24(s.bed)}, 내 방 불을 못 끕니다`; cap.className = st === "off" ? "" : "is-lit";
    window.NightWall?.set(Math.min(1, st === "off" ? 0 : rem / 160), false);
  });
})();
