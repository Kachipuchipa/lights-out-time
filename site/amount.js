/* 양 맞추기: 고른 음료의 캔, 병, 컵이 끄는 만큼 차오른다. 지금 마셔도 되는 양에는 선이 그어져 있다. */
(function () {
  "use strict";
  const N = window.Night, $ = (id) => document.getElementById(id), box = $("amount-box"), cup = $("cup"); if (!box) return;
  let d = null, ml = 0, safe = 0, step = 10;
  function set(v) {
    const max = d.volume_ml; v = Math.max(step, Math.min(max, max - v < step / 2 ? max : Math.round(v / step) * step));
    if (safe && Math.abs(v - safe) < step * 1.2) v = safe; // the line is easy to land on
    ml = v; N.setAmount(ml >= max ? null : ml); show();
  }
  function show() {
    const j = N.judge(d, N.S.min, ml), u = N.unit(d), p = (100 * ml) / d.volume_ml;
    cup.style.setProperty("--fill", `${p}%`); cup.setAttribute("aria-valuenow", ml); cup.setAttribute("aria-valuetext", `${ml}${u}, 잘 때 카페인 ${j.mg}mg ${j.word}`);
    $("amount-now").textContent = `${ml}${u}`; $("amount-mg").textContent = `잘 때 카페인 ${j.mg}mg ${j.word}`; $("amount-mg").className = "v-" + j.cls;
  }
  N.openAmount = () => {
    d = N.drink(); if (!d) return; const j = N.judge(d), u = N.unit(d); step = d.volume_ml < 200 ? 5 : 10; safe = j.part; ml = N.S.ml || d.volume_ml;
    $("amount-name").textContent = d.brand; cup.querySelectorAll("img").forEach((i) => { i.src = N.img(d); }); cup.setAttribute("aria-valuemin", step); cup.setAttribute("aria-valuemax", d.volume_ml);
    const line = $("amount-safe"); line.hidden = !safe; line.style.bottom = `${(100 * safe) / d.volume_ml}%`; line.textContent = `${safe}${u}까지 괜찮음`;
    show(); box.showModal(); cup.focus({ preventScroll: true });
  };
  const at = (e) => { const r = cup.getBoundingClientRect(); set(((r.bottom - e.clientY) / r.height) * d.volume_ml); };
  cup.addEventListener("pointerdown", (e) => { cup.setPointerCapture(e.pointerId); at(e); });
  cup.addEventListener("pointermove", (e) => { if (cup.hasPointerCapture(e.pointerId)) at(e); });
  cup.addEventListener("keydown", (e) => { const k = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step, PageUp: step * 5, PageDown: -step * 5 }[e.key]; if (k) { e.preventDefault(); const t = ml + k; safe = 0; set(t); safe = N.judge(d).part; } });
  $("amount-safe").onclick = () => set(safe);
  $("amount-drink").onclick = () => { box.close(); N.log(); };
  $("amount-close").onclick = () => box.close();
  box.addEventListener("click", (e) => { if (e.target === box) box.close(); });
  $("amount").onclick = N.openAmount;
})();
