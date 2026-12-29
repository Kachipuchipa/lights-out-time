/* 음료 찾기: AI의 답에 나온 음료를 사진으로 늘어놓고, 누르면 그 음료로 바로 계산한다. */
(function () {
  "use strict";
  const host = document.getElementById("shelf"); if (!host) return;
  const N = window.Night, input = document.getElementById("find"), only = document.getElementById("only-ok"), empty = document.getElementById("shelf-empty");
  const GROUP = [["커피", (d) => ["low-cafe", "franchise", "rtd"].includes(d.shelf)], ["에너지·피로회복", (d) => d.shelf === "energy"], ["디카페인·차·간식", () => true]];
  let cells = [];
  function build() {
    const all = N.S.data.drinks.filter((d) => !d.is_medicine), used = new Set();
    host.replaceChildren(...GROUP.map(([title, want]) => {
      const sec = document.createElement("section"), ul = document.createElement("ul"); sec.append(Object.assign(document.createElement("h3"), { textContent: title }), ul);
      for (const d of all) { if (used.has(d.id) || !want(d)) continue; used.add(d.id);
        const li = document.createElement("li"), b = document.createElement("button"); b.type = "button"; b.dataset.id = d.id;
        b.innerHTML = `<img alt="" loading="lazy" width="56" height="72"><strong></strong><span></span>`; b.querySelector("img").src = N.img(d); b.querySelector("strong").textContent = N.name(d);
        b.onclick = () => N.pick(d.id, { scroll: true }); li.append(b); ul.append(li);
        cells.push({ d, li, b, sec, note: b.querySelector("span"), key: [d.brand, N.name(d), d.menu, ...(d.search_terms || [])].join(" ").toLowerCase().replace(/\s/g, "") }); }
      return sec;
    }));
    input.oninput = only.onchange = show; document.getElementById("shelf-reset").onclick = () => { input.value = ""; only.checked = false; show(); input.focus(); };
  }
  function show() {
    const q = input.value.trim().toLowerCase().replace(/\s/g, ""); let n = 0;
    for (const c of cells) { const j = N.judge(c.d); c.note.textContent = N.until(j); c.note.className = j.unknown ? "" : "v-" + (j.free ? "ok" : j.cls); c.b.setAttribute("aria-pressed", String(c.d.id === N.S.id)); const on = (!q || c.key.includes(q)) && (!only.checked || (j.status === "off" || j.free)); c.li.hidden = !on; n += on; }
    new Set(cells.map((c) => c.sec)).forEach((s) => { s.hidden = !s.querySelector("li:not([hidden])"); });
    empty.hidden = n > 0;
  }
  N.on((s, first) => { if (first) build(); show(); });
})();
