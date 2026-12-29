/* 창밖의 동네: AI가 맨 먼저 추천한 음료마다 건물 한 채, 창문 하나가 그 음료를 추천한 답 한 편.
 * 고른 시각에 마시면 잘 때 25mg 이상 남는 음료의 건물에 불이 켜진다. 건물을 누르면 그 음료가 내 방에 놓인다. */
(function () {
  "use strict";
  const N = window.Night, host = document.getElementById("town"), cv = document.getElementById("town-canvas"), hits = document.getElementById("town-hits"), inner = document.getElementById("town-in");
  if (!host) return;
  const rnd = (n) => { let t = (n + 1) * 0x6d2b79f5; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const LABEL = { "baristarules-espresso": "바리스타", "dream-cacao-82": "초콜릿", "starbucks-rtd-latte": "스벅컵", "starbucks-americano": "스벅", "hot6-theking": "더킹", "coke-zero": "코크 제로" }; // short names that fit under a house
  let homes = [], cells = [], W = 0, H = 0, dpr = 1, base = null, glow = 0, glowTo = 0, raf = 0, last = 0, ready = false, narrow = false, shown = "";

  function gather() {
    const n = {}; for (const w of N.S.data.windows) if (w.mg !== undefined) n[w.d] = (n[w.d] || 0) + 1;
    homes = Object.keys(n).map((id) => ({ d: N.drink(id), n: n[id] })).filter((h) => h.d.caffeine_mg > 25);
    homes.sort((a, b) => b.d.caffeine_mg - a.d.caffeine_mg); // strongest on the left, so the light spreads from left to right as the day goes on
    hits.replaceChildren(...homes.map((h) => {
      const b = document.createElement("button"); b.type = "button"; b.dataset.id = h.d.id;
      b.innerHTML = '<img alt="" width="30" height="48"><strong></strong><span></span>'; b.querySelector("img").src = N.img(h.d); b.querySelector("strong").textContent = LABEL[h.d.id] || N.name(h.d);
      b.onclick = () => N.pick(h.d.id); h.b = b; h.note = b.querySelector("span"); return b;
    }));
  }

  function layout() {
    W = host.clientWidth; if (!W) return; const phone = W < 520; W = phone ? Math.round(homes.length * Math.max(62, W / 6)) : W; inner.style.width = phone ? W + "px" : ""; dpr = Math.min(2, devicePixelRatio || 1);
    narrow = phone; const rows = 1, per = Math.ceil(homes.length / rows), gap = phone ? 10 : 5, side = phone ? 4 : 12, label = phone ? 70 : 92;
    const hNow = phone ? 0 : host.clientHeight; const ch = phone ? 15 : 27, street = phone ? 4 * ch + 52 : hNow - label;
    H = phone ? rows * (street + label) : hNow; cells = [];
    if (phone) host.style.height = H + "px"; else host.style.height = "";
    homes.forEach((h, k) => {
      const r = Math.floor(k / per), c = k % per, inRow = Math.min(per, homes.length - r * per), bw = (W - side * 2 - gap * (inRow - 1)) / inRow;
      const cols = phone ? 3 : 2, fl = Math.max(2, Math.ceil(h.n / cols)), pad = phone ? 3 : 5, ground = r * (street + label) + street;
      Object.assign(h, { x: side + c * (bw + gap), w: bw, y: ground - fl * ch - 10, ground, h: fl * ch + 10, ch });
      const cw = (bw - pad * 2) / cols;
      for (let i = 0; i < fl * cols; i++) { const mx = cw * 0.13, my = ch * 0.17, x = h.x + pad + (i % cols) * cw, y = h.y + 7 + Math.floor(i / cols) * ch; cells.push({ home: h, real: i < h.n, x: x + mx, y: y + my, w: cw - mx * 2, h: ch - my * 2, on: 0, to: 0, delay: 0, r: rnd(k * 31 + i * 7 + 5), r2: rnd(k * 17 + i * 13 + 11) }); }
      Object.assign(h.b.style, { left: h.x - gap / 2 + "px", top: ground - street + "px", width: bw + gap + "px", height: street + label + "px", paddingTop: street + (phone ? 3 : 6) + "px" });
    });
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.height = H + "px"; paintBase(phone); light(true);
  }

  function paintBase(phone) {
    base = document.createElement("canvas"); base.width = cv.width; base.height = cv.height; const g = base.getContext("2d"); g.scale(dpr, dpr);
    const sky = g.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, "#0a1020"); sky.addColorStop(0.7, "#18243c"); sky.addColorStop(1, "#0d131f"); g.fillStyle = sky; g.fillRect(0, 0, W, H);
    for (let i = 0; i < W / 9; i++) { const r = rnd(i + 850); g.fillStyle = `rgba(220,230,250,${0.15 + r * 0.5})`; g.fillRect(rnd(i + 800) * W, rnd(i + 830) * H * 0.4, r > 0.85 ? 1.7 : 1, r > 0.85 ? 1.7 : 1); }
    const grounds = [...new Set(homes.map((h) => h.ground))];
    for (const gy of grounds) for (let i = 0, x = -10; x < W; i++) { // a dim far skyline behind the houses
      const w = 20 + rnd(i + 400) * 40, h = (phone ? 24 : 60) + rnd(i + 500 + gy) * (phone ? 40 : 110); g.fillStyle = `rgba(36,50,78,${0.35 + rnd(i + 600) * 0.3})`; g.fillRect(x, gy - h, w, h);
      g.fillStyle = "rgba(214,178,120,.3)"; for (let j = 0; j < 6; j++) if (rnd(i * 31 + j) > 0.5) g.fillRect(x + 3 + rnd(i * 7 + j) * (w - 6), gy - h + 5 + rnd(i * 11 + j) * (h - 10), 1.2, 1.2); x += w + 3; }
    homes.forEach((h, k) => {
      const f = g.createLinearGradient(h.x, h.y, h.x + h.w * 0.5, h.y + h.h); f.addColorStop(0, "#3a4459"); f.addColorStop(0.6, "#2a3243"); f.addColorStop(1, "#1d2330");
      g.fillStyle = "#2b3447"; const tw = h.w * 0.34, tx = h.x + h.w * (0.12 + 0.45 * rnd(k + 90)); g.fillRect(tx, h.y - 11, tw, 11); g.strokeStyle = "#46526d"; g.beginPath(); g.moveTo(tx + tw * 0.7, h.y - 11); g.lineTo(tx + tw * 0.7, h.y - 24); g.stroke(); g.fillStyle = "rgba(240,110,90,.9)"; g.beginPath(); g.arc(tx + tw * 0.7, h.y - 24, 1.4, 0, 7); g.fill();
      g.fillStyle = f; g.fillRect(h.x, h.y, h.w, h.h); g.fillStyle = "rgba(180,205,245,.16)"; g.fillRect(h.x, h.y, 1.5, h.h); g.fillStyle = "rgba(0,0,0,.28)"; g.fillRect(h.x + h.w - 4, h.y, 4, h.h); g.fillStyle = "#4a5670"; g.fillRect(h.x - 2, h.y - 2.5, h.w + 4, 3.5);
      for (let r = 1; r * h.ch + 7 < h.h; r++) { g.fillStyle = "rgba(0,0,0,.25)"; g.fillRect(h.x, h.y + 6 + r * h.ch, h.w, 1.6); }
    });
    for (const c of cells) dark(g, c);
    for (const gy of grounds) { g.fillStyle = "#0a0e16"; g.fillRect(0, gy - 3, W, 6); for (let i = 0, x = -6; x < W + 8; i++) { const r = 4 + rnd(i + 700) * 6; g.beginPath(); g.ellipse(x, gy + 2, r * 1.3, r, 0, 0, 7); g.fill(); x += r * 1.6; } }
  }
  function dark(g, c) {
    if (!c.real) { g.fillStyle = "rgba(0,0,0,.16)"; g.fillRect(c.x, c.y, c.w, c.h); return; } // bricked up: no answer behind it
    g.fillStyle = "#0a0e16"; g.fillRect(c.x - 1, c.y - 1, c.w + 2, c.h + 2); const s = g.createLinearGradient(c.x, c.y, c.x + c.w, c.y + c.h); s.addColorStop(0, "#2a3852"); s.addColorStop(1, "#101724"); g.fillStyle = s; g.fillRect(c.x, c.y, c.w, c.h); frame(g, c);
  }
  function frame(g, c) { g.fillStyle = "rgba(8,11,17,.85)"; g.fillRect(c.x + c.w * 0.5 - 0.7, c.y, 1.4, c.h); }
  function lit(g, c, a) {
    const hi = c.r < 0.72 ? "255,214,150" : "250,232,205", lo = c.r < 0.72 ? "200,116,46" : "192,154,110", lx = c.x + c.w * (0.25 + 0.5 * c.r2), ly = c.y + c.h * 0.22;
    g.save(); g.beginPath(); g.rect(c.x, c.y, c.w, c.h); g.clip(); g.globalAlpha = a; g.fillStyle = `rgb(${lo})`; g.fillRect(c.x, c.y, c.w, c.h);
    const s = g.createRadialGradient(lx, ly, 0, lx, ly, c.w); s.addColorStop(0, `rgba(${hi},1)`); s.addColorStop(0.35, `rgba(${hi},.75)`); s.addColorStop(1, `rgba(${lo},0)`); g.fillStyle = s; g.fillRect(c.x, c.y, c.w, c.h);
    if (c.r2 > 0.45) { const w = c.w * 0.2; g.fillStyle = "rgba(112,58,24,.45)"; g.fillRect(c.r > 0.5 ? c.x : c.x + c.w - w, c.y, w, c.h); }
    if (c.r2 < 0.25) { const u = c.h * 0.14, px = c.x + c.w * (0.65 - c.r * 0.3), by = c.y + c.h; g.fillStyle = "rgba(48,24,12,.65)"; g.beginPath(); g.arc(px, by - u * 3.3, u, 0, 7); g.fill(); g.beginPath(); g.ellipse(px, by - u * 0.5, u * 1.7, u * 2, 0, 0, 7); g.fill(); }
    g.restore(); frame(g, c);
  }
  function draw() {
    const g = cv.getContext("2d"); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(base, 0, 0); g.scale(dpr, dpr);
    for (const c of cells) if (c.on > 0.01) lit(g, c, Math.min(1, c.on * 1.3));
    g.globalCompositeOperation = "lighter";
    for (const c of cells) if (c.on > 0.01) { const x = c.x + c.w / 2, y = c.y + c.h / 2, r = c.w * 1.6, s = g.createRadialGradient(x, y, c.w * 0.2, x, y, r); s.addColorStop(0, `rgba(255,170,84,${0.15 * c.on})`); s.addColorStop(1, "rgba(255,150,70,0)"); g.fillStyle = s; g.fillRect(x - r, y - r, r * 2, r * 2); }
    g.globalCompositeOperation = "source-over";
    const lh = narrow ? 70 : 92, mix = (p, q) => p.map((v, i) => Math.round(v + (q[i] - v) * glow)).join();
    for (const gy of new Set(homes.map((h) => h.ground))) { // the window sill, the same wood as the bedside table; it brightens with my lamp
      const w = g.createLinearGradient(0, gy + 8, 0, gy + lh); g.fillStyle = "#07080c"; g.fillRect(0, gy + 3, W, 5);
      w.addColorStop(0, `rgb(${mix([44, 31, 28], [128, 72, 41])})`); w.addColorStop(0.3, `rgb(${mix([32, 23, 22], [80, 42, 25])})`); w.addColorStop(0.34, `rgb(${mix([17, 13, 14], [44, 23, 15])})`); w.addColorStop(1, `rgb(${mix([15, 12, 13], [34, 18, 12])})`); g.fillStyle = w; g.fillRect(0, gy + 8, W, lh - 8);
    }
    if (!narrow) { const gy = homes[0].ground; g.fillStyle = "#0b0c11"; g.fillRect(W * 0.5 - 5, 0, 10, gy + 4); g.fillStyle = "rgba(170,190,225,.14)"; g.fillRect(W * 0.5 + 5, 0, 1.5, gy + 4); }
    const p = homes.find((h) => h.d.id === N.S.id); if (p) { g.strokeStyle = "#ffd48f"; g.lineWidth = 2; g.strokeRect(p.x - 4, p.y - 5, p.w + 8, p.h + 5);
      const text = `창문 ${p.n}개 = AI가 추천한 답 ${p.n}편`; g.font = "600 13px Pretendard, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif"; const tw = g.measureText(text).width, lo = narrow ? host.scrollLeft + 10 : 18, hi = (narrow ? host.scrollLeft + host.clientWidth : W) - tw - 14;
      const tx = Math.max(lo, Math.min(hi, p.x + p.w / 2 - tw / 2)), ty = Math.max(16, p.y - 32); g.fillStyle = "rgba(10,16,32,.72)"; g.fillRect(tx - 6, ty - 13, tw + 12, 19); g.fillStyle = "#ffd48f"; g.fillText(text, tx, ty); }
  }
  function tick(t) {
    raf = 0; const dt = Math.min(64, t - (last || t)); last = t; let busy = false;
    for (const c of cells) { if (c.delay > 0) { c.delay -= dt; busy = true; continue; } const d = c.to - c.on; if (Math.abs(d) > 0.004) { c.on += d * Math.min(1, dt / 120); busy = true; } else c.on = c.to; }
    if (Math.abs(glowTo - glow) > 0.01) { glow += (glowTo - glow) * Math.min(1, dt / 220); busy = true; } else glow = glowTo;
    draw(); if (busy) raf = requestAnimationFrame(tick); else last = 0;
  }
  /** 불 켜진 창문의 수. 제목의 숫자와 늘 같아야 한다. */
  window.NightTown = { litWindows: () => cells.filter((c) => c.real && c.to > 0).length };
  function light(snap) {
    if (narrow && shown !== N.S.id) { shown = N.S.id; const h = homes.find((x) => x.d.id === shown); if (h && (h.x < host.scrollLeft + 10 || h.x + h.w > host.scrollLeft + host.clientWidth - 10)) host.scrollTo({ left: h.x - host.clientWidth / 2 + h.w / 2, behavior: snap ? "auto" : "smooth" }); }
    const mine = N.judge(N.drink(), N.S.min, N.S.ml), rem = N.S.justLogged || !N.drink() ? mine.had : mine.rem; glowTo = window.CaffeineCalc.lampStatus(rem) === "off" ? 0 : Math.min(1, 0.45 + rem / 110); if (snap || still.matches) glow = glowTo;
    const how = new Map(homes.map((h) => { const j = N.judge(h.d); if (N.S.justLogged && h.d.id === N.S.id) { const st = window.CaffeineCalc.lampStatus(mine.had); h.note.textContent = N.verb(h.d).mark; h.note.className = "v-" + N.level[st].cls; h.b.setAttribute("aria-pressed", "true"); return [h, st === "off" ? 0 : st === "dim" ? 0.55 : 1]; } h.note.textContent = j.status === "off" ? N.until(j).replace(/^(\d\d:\d\d)까지$/, "~$1") : j.word; h.note.className = "v-" + j.cls; h.b.setAttribute("aria-pressed", String(h.d.id === N.S.id)); h.b.setAttribute("aria-label", `${h.d.brand}, ${j.word}, AI의 답 ${h.n}편이 맨 먼저 추천`); return [h, j.status === "off" ? 0 : j.status === "dim" ? 0.55 : 1]; }));
    for (const c of cells) { const to = c.real ? how.get(c.home) : 0; if (to !== c.to) { c.to = to; c.delay = snap ? 0 : c.r2 * 300; } if (snap) c.on = to; }
    if (snap || still.matches) { cells.forEach((c) => { c.on = c.to; }); draw(); } else if (!raf) raf = requestAnimationFrame(tick);
  }
  /** 휴대폰: 거리가 더 이어지는 쪽 끝만 흐려진다. 이름이 뚝 잘려 보이지 않고, 더 밀 수 있다는 것도 보인다. */
  function ends() { const left = host.scrollLeft, right = host.scrollWidth - host.clientWidth - left; host.style.setProperty("--l", `${Math.min(40, Math.max(0, left))}px`); host.style.setProperty("--r", `${Math.min(40, Math.max(0, right))}px`); }
  host.addEventListener("scroll", ends, { passive: true });
  N.on(() => { if (!ready) { ready = true; gather(); layout(); ends(); let w = host.clientWidth; new ResizeObserver(() => { if (host.clientWidth !== w) { w = host.clientWidth; layout(); } }).observe(host); } else light(false); });
})();
