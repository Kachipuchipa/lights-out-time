/* 받은 방: 링크 안의 값(시각, mg, 반감기)과 이 기기의 지금 시각만으로 보낸 사람 방의 불을 켜고 끈다. */
(function () {
  "use strict";
  const Calc = window.CaffeineCalc;
  const lead = document.getElementById("room-lead");
  const sub = document.getElementById("room-sub");
  const stage = window.BedroomStage.createStage(document.getElementById("room-canvas"), { plainClock: true });
  const SOON_MS = 30 * 60000;
  let room = null;

  function words(light, now) {
    if (!room) return ["이 링크로는 방을 볼 수 없어요", "링크가 잘렸거나 값이 맞지 않아요. 다시 보내 달라고 해 주세요."];
    if (light.phase === "future") return ["아직 볼 수 없는 방이에요", "링크의 시각이 지금보다 뒤예요. 이 기기의 시계가 맞는지 확인해 주세요."];
    const clock = Calc.formatTime24(now.getHours() * 60 + now.getMinutes());
    if (light.phase === "on") {
      const left = light.offAt - now.getTime();
      return [
        left <= SOON_MS ? "이 방은 곧 불이 꺼져요" : "이 방은 아직 불이 켜져 있어요",
        `${clock} 지금 카페인 ${Math.round(light.mg)}mg · ${Calc.formatMoment(light.offAt, now)}에 꺼집니다`,
      ];
    }
    if (light.offAt === null) return ["이 방은 불이 꺼져 있어요", `남은 카페인이 ${Calc.SAFE_MG}mg보다 적어요.`];
    // Only guess about sleep on the same night; caffeine being low does not mean asleep
    const night = now.getHours() >= 21 || now.getHours() < 9;
    const recent = now.getTime() - light.offAt < 8 * 3600000;
    return [
      `${Calc.formatMoment(light.offAt, now)}에 불이 꺼졌어요`,
      `카페인이 ${Calc.SAFE_MG}mg 아래예요.${night && recent ? " 자고 있을지도 몰라요." : ""}`,
    ];
  }

  function show(snap) {
    const now = new Date();
    const light = room ? Calc.roomLight(room, now.getTime()) : { phase: "none", mg: 0 };
    const on = light.phase === "on";
    const [a, b] = words(light, now);
    if (lead.textContent !== a) lead.textContent = a;
    if (sub.textContent !== b) sub.textContent = b;
    stage.setState({
      status: on ? Calc.lampStatus(light.mg) : "off",
      remMg: on ? light.mg : 0,
      peakMg: room ? room.mg : 150,
      clockStr: Calc.formatTime24(now.getHours() * 60 + now.getMinutes()),
      dayNote: "지금",
      snap,
    });
  }

  function open() {
    room = Calc.parseRoomHash(window.location.hash);
    show(true);
  }

  window.addEventListener("hashchange", open);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) show(true);
  });
  setInterval(() => show(false), 1000);
  open();
})();
