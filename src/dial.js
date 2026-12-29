/* 24시간 시계: 바늘을 끌어 마실 시각이나 잘 시각을 맞춘다. 열려 있는 동안 두 시각 사이가 호로 보인다. */
(function () {
  "use strict";
  const Calc = window.CaffeineCalc, $ = (id) => document.getElementById(id), C = 130, R = 98;
  let mode = "bed", mounted = false;
  const pt = (min, r = R) => { const a = (min / 1440) * 2 * Math.PI - Math.PI / 2; return [C + r * Math.cos(a), C + r * Math.sin(a)]; };
  const set = (min) => { const m = ((min % 1440) + 1440) % 1440; if (mode === "bed") window.Night.setBed(m); else window.Night.setMin(m); render(); };
  function mount() {
    if (mounted) return; mounted = true; let t = "";
    for (let h = 0; h < 24; h++) { const big = h % 3 === 0, [a, b] = pt(h * 60, R - (big ? 10 : 5)), [c, d] = pt(h * 60, R + 2); t += `<line x1="${a}" y1="${b}" x2="${c}" y2="${d}" stroke="rgba(242,237,228,${big ? 0.5 : 0.18})"/>`; if (big) { const [x, y] = pt(h * 60, R - 24); t += `<text x="${x}" y="${y + 5}" fill="#b9b1a6" font-size="13" text-anchor="middle">${String(h).padStart(2, "0")}</text>`; } }
    $("dial-face").innerHTML = `<svg viewBox="0 0 260 260" role="slider" tabindex="0" aria-label="24시간 시계" aria-valuemin="0" aria-valuemax="1439"><circle cx="${C}" cy="${C}" r="${R + 12}" fill="#0c0e14"/><circle cx="${C}" cy="${C}" r="${R}" fill="none" stroke="rgba(242,237,228,.1)" stroke-width="14"/>${t}<path fill="none" stroke="#dfa554" stroke-opacity=".6" stroke-width="10" stroke-linecap="round"/><line x1="${C}" y1="${C}" stroke="#dfa554" stroke-width="2.4" stroke-linecap="round"/><circle data-o r="6.5" fill="#0f0e0d" stroke="#f2ede4" stroke-width="2"/><circle data-h r="18" fill="rgba(223,165,84,.24)"/><circle data-k r="9.5" fill="#dfa554" stroke="#0b0b0c" stroke-width="2.5"/></svg>`;
    const s = $("dial-face").firstChild; let drag = false;
    const at = (e) => { const b = s.getBoundingClientRect(), a = Math.atan2(e.clientY - b.top - b.height / 2, e.clientX - b.left - b.width / 2) + Math.PI / 2; set((Math.round((((a + 2 * Math.PI) % (2 * Math.PI)) / (2 * Math.PI)) * 288) * 5) % 1440); };
    s.addEventListener("pointerdown", (e) => { e.preventDefault(); drag = true; try { s.setPointerCapture(e.pointerId); } catch (_) {} at(e); });
    s.addEventListener("pointermove", (e) => { if (drag) at(e); });
    for (const n of ["pointerup", "pointercancel"]) s.addEventListener(n, () => { drag = false; });
    s.addEventListener("keydown", (e) => { const k = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 60, PageDown: -60 }[e.key]; if (k) { e.preventDefault(); set(val() + k); } });
    document.querySelectorAll("[data-dial]").forEach((b) => { b.onclick = () => { mode = b.dataset.dial; render(); }; });
    document.querySelectorAll("[data-step]").forEach((b) => { b.onclick = () => set(val() + +b.dataset.step); });
    $("dial-done").onclick = () => $("dial").close();
    $("dial").addEventListener("click", (e) => { if (e.target === $("dial")) $("dial").close(); });
  }
  const val = () => (mode === "bed" ? window.Night.S.bed : window.Night.S.min);
  function render() {
    const { min, bed } = window.Night.S, s = $("dial-face").firstChild, gap = Calc.hoursToBedtime(min, bed), v = val(), span = gap.pastBedtime ? 0 : Math.min(1430, gap.diffMins);
    const [a, b] = pt(min), [c, d] = pt(bed), [x, y] = pt(v), [ox, oy] = pt(mode === "bed" ? min : bed), [hx, hy] = pt(v, R - 11), put = (q, o) => { const n = s.querySelector(q); for (const k in o) n.setAttribute(k, o[k]); };
    put("path", { d: span ? `M${a} ${b}A${R} ${R} 0 ${span > 720 ? 1 : 0} 1 ${c} ${d}` : "" }); put("line[stroke-width='2.4']", { x2: hx, y2: hy });
    put("[data-o]", { cx: ox, cy: oy }); put("[data-h]", { cx: x, cy: y }); put("[data-k]", { cx: x, cy: y }); s.setAttribute("aria-valuenow", v); s.setAttribute("aria-valuetext", Calc.formatTime24(v));
    $("dial-min").textContent = Calc.formatTime24(min); $("dial-bed").textContent = Calc.formatTime24(bed); $("dial-gap").textContent = Calc.formatGapKo(min, bed);
    document.querySelectorAll("[data-dial]").forEach((q) => q.setAttribute("aria-pressed", String(q.dataset.dial === mode)));
  }
  window.NightDial = { open(m) { mode = m; mount(); render(); $("dial").showModal(); } };
})();
