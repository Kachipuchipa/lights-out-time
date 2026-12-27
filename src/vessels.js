/**
 * Detailed proportional SVG drink vessels, visual can-ratio comparison,
 * and interactive radial night-clock SVG renderer.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.CaffeineVessels = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function paletteFor(status) {
    if (status === "off") {
      return {
        liquidTop: "#7eb8a0",
        liquidBot: "#315447",
        glow: "rgba(126, 184, 160, 0.2)",
        rim: "#75726b",
        body: "#141416",
        label: "#7eb8a0",
      };
    }
    if (status === "dim") {
      return {
        liquidTop: "#dfa554",
        liquidBot: "#7d5422",
        glow: "rgba(223, 165, 84, 0.3)",
        rim: "#9a825f",
        body: "#161412",
        label: "#dfa554",
      };
    }
    return {
      liquidTop: "#d4694a",
      liquidBot: "#7a3222",
      glow: "rgba(212, 105, 74, 0.32)",
      rim: "#a06d5c",
      body: "#181312",
      label: "#d4694a",
    };
  }

  /**
   * Render a proportional SVG drink vessel (width=64, height=92 viewBox)
   * with live glowing liquid level proportional to caffeine mg.
   */
  function vesselSVG(container, caffeineMg, status, uid) {
    const p = paletteFor(status);
    const fillFrac = caffeineMg <= 0 ? 0.08 : Math.min(0.92, Math.max(0.18, caffeineMg / 250));
    const gid = `liq-${uid}`;
    const cid = `clip-${uid}`;

    if (container === "cup-tall") {
      // 710mL Mega / Paik tall iced cup with straw & ice cubes
      const liqY = 82 - fillFrac * 52;
      return `<svg class="vessel-svg v-tall" viewBox="0 0 64 92" aria-hidden="true">
        <defs>
          <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${p.liquidTop}"/>
            <stop offset="100%" stop-color="${p.liquidBot}"/>
          </linearGradient>
          <clipPath id="${cid}"><polygon points="15,26 49,26 44,84 20,84"/></clipPath>
        </defs>
        <line x1="36" y1="6" x2="31" y2="26" stroke="${p.rim}" stroke-width="2.6" stroke-linecap="round"/>
        <path d="M14,26 C14,15 50,15 50,26 Z" fill="${p.body}" stroke="${p.rim}" stroke-width="1.4"/>
        <polygon points="15,26 49,26 44,84 20,84" fill="${p.body}" stroke="${p.rim}" stroke-width="1.5" stroke-linejoin="round"/>
        <g clip-path="url(#${cid})">
          <rect x="14" y="${liqY.toFixed(1)}" width="36" height="${(86 - liqY).toFixed(1)}" fill="url(#${gid})" opacity="0.92"/>
          <rect x="22" y="${(liqY + 5).toFixed(1)}" width="8" height="8" rx="1.5" fill="#fff" opacity="0.24" transform="rotate(-10 26 ${(liqY + 9).toFixed(1)})"/>
          <rect x="33" y="${(liqY + 9).toFixed(1)}" width="7" height="7" rx="1.5" fill="#fff" opacity="0.2" transform="rotate(12 36 ${(liqY + 12).toFixed(1)})"/>
          <line x1="16" y1="${liqY.toFixed(1)}" x2="48" y2="${liqY.toFixed(1)}" stroke="#fff" stroke-opacity="0.45" stroke-width="1"/>
        </g>
        <line x1="12" y1="26" x2="52" y2="26" stroke="${p.rim}" stroke-width="2" stroke-linecap="round"/>
        <line x1="22" y1="32" x2="25" y2="78" stroke="#fff" stroke-opacity="0.16" stroke-width="1.5" stroke-linecap="round"/>
      </svg>`;
    }

    if (container === "cup-cafe") {
      // Standard cafe cup (355~520mL) with sleeve
      const liqY = 82 - fillFrac * 42;
      return `<svg class="vessel-svg v-cafe" viewBox="0 0 64 92" aria-hidden="true">
        <defs>
          <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${p.liquidTop}"/>
            <stop offset="100%" stop-color="${p.liquidBot}"/>
          </linearGradient>
          <clipPath id="${cid}"><polygon points="17,36 47,36 43,84 21,84"/></clipPath>
        </defs>
        <rect x="15" y="30" width="34" height="6" rx="2" fill="${p.body}" stroke="${p.rim}" stroke-width="1.5"/>
        <polygon points="17,36 47,36 43,84 21,84" fill="${p.body}" stroke="${p.rim}" stroke-width="1.5"/>
        <g clip-path="url(#${cid})">
          <rect x="16" y="${liqY.toFixed(1)}" width="32" height="${(86 - liqY).toFixed(1)}" fill="url(#${gid})" opacity="0.9"/>
          <polygon points="18,52 46,52 44.5,68 19.5,68" fill="#111318" opacity="0.42"/>
        </g>
        <circle cx="32" cy="60" r="4.5" fill="none" stroke="${p.label}" stroke-width="1.4" opacity="0.9"/>
      </svg>`;
    }

    if (container === "rtd-cup") {
      // Convenience store RTD cup coffee (220~270mL) with foil cap & side straw
      const liqY = 82 - fillFrac * 38;
      return `<svg class="vessel-svg v-rtd" viewBox="0 0 64 92" aria-hidden="true">
        <defs>
          <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${p.liquidTop}"/>
            <stop offset="100%" stop-color="${p.liquidBot}"/>
          </linearGradient>
          <clipPath id="${cid}"><polygon points="19,40 45,40 42,84 22,84"/></clipPath>
        </defs>
        <line x1="48" y1="42" x2="45" y2="80" stroke="${p.rim}" stroke-width="2" stroke-linecap="round" opacity="0.65"/>
        <ellipse cx="32" cy="40" rx="14" ry="3.2" fill="${p.rim}" opacity="0.4"/>
        <polygon points="19,40 45,40 42,84 22,84" fill="${p.body}" stroke="${p.rim}" stroke-width="1.5"/>
        <g clip-path="url(#${cid})">
          <rect x="18" y="${liqY.toFixed(1)}" width="28" height="${(86 - liqY).toFixed(1)}" fill="url(#${gid})" opacity="0.92"/>
        </g>
        <line x1="17" y1="40" x2="47" y2="40" stroke="${p.rim}" stroke-width="2" stroke-linecap="round"/>
      </svg>`;
    }

    if (container === "can-tall") {
      // 355mL tall energy can (Monster / Hot6 The King)
      const liqY = 82 - fillFrac * 48;
      return `<svg class="vessel-svg v-cantall" viewBox="0 0 64 92" aria-hidden="true">
        <defs>
          <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${p.liquidTop}"/>
            <stop offset="100%" stop-color="${p.liquidBot}"/>
          </linearGradient>
          <clipPath id="${cid}"><rect x="19" y="28" width="26" height="56" rx="4"/></clipPath>
        </defs>
        <path d="M22,28 L24,24 L40,24 L42,28" fill="${p.body}" stroke="${p.rim}" stroke-width="1.4"/>
        <rect x="19" y="28" width="26" height="56" rx="4" fill="${p.body}" stroke="${p.rim}" stroke-width="1.5"/>
        <g clip-path="url(#${cid})">
          <rect x="19" y="${liqY.toFixed(1)}" width="26" height="${(85 - liqY).toFixed(1)}" fill="url(#${gid})" opacity="0.9"/>
          <path d="M33,44 L28,56 L33,56 L30,68 L38,53 L33,53 Z" fill="#fff" opacity="0.35"/>
        </g>
        <line x1="23" y1="32" x2="23" y2="79" stroke="#fff" stroke-opacity="0.18" stroke-width="1.5" stroke-linecap="round"/>
      </svg>`;
    }

    if (container === "can") {
      // 250mL slim energy can (Red Bull / Hot6 / Vita500)
      const liqY = 82 - fillFrac * 38;
      return `<svg class="vessel-svg v-can" viewBox="0 0 64 92" aria-hidden="true">
        <defs>
          <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${p.liquidTop}"/>
            <stop offset="100%" stop-color="${p.liquidBot}"/>
          </linearGradient>
          <clipPath id="${cid}"><rect x="21" y="38" width="22" height="46" rx="3.5"/></clipPath>
        </defs>
        <path d="M23,38 L25,35 L39,35 L41,38" fill="${p.body}" stroke="${p.rim}" stroke-width="1.4"/>
        <rect x="21" y="38" width="22" height="46" rx="3.5" fill="${p.body}" stroke="${p.rim}" stroke-width="1.5"/>
        <g clip-path="url(#${cid})">
          <rect x="21" y="${liqY.toFixed(1)}" width="22" height="${(85 - liqY).toFixed(1)}" fill="url(#${gid})" opacity="0.9"/>
        </g>
        <line x1="25" y1="42" x2="25" y2="80" stroke="#fff" stroke-opacity="0.2" stroke-width="1.4" stroke-linecap="round"/>
      </svg>`;
    }

    if (container === "bottle") {
      // 120mL Bacchus brown glass bottle
      const liqY = 82 - fillFrac * 26;
      return `<svg class="vessel-svg v-bottle" viewBox="0 0 64 92" aria-hidden="true">
        <defs>
          <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${p.liquidTop}"/>
            <stop offset="100%" stop-color="${p.liquidBot}"/>
          </linearGradient>
          <clipPath id="${cid}"><path d="M27,48 L37,48 L41,56 L41,84 L23,84 L23,56 Z"/></clipPath>
        </defs>
        <rect x="26" y="42" width="12" height="6" rx="1.5" fill="${p.rim}" opacity="0.8"/>
        <path d="M27,48 L37,48 L41,56 L41,84 L23,84 L23,56 Z" fill="${p.body}" stroke="${p.rim}" stroke-width="1.5" stroke-linejoin="round"/>
        <g clip-path="url(#${cid})">
          <rect x="22" y="${liqY.toFixed(1)}" width="20" height="${(85 - liqY).toFixed(1)}" fill="url(#${gid})" opacity="0.92"/>
        </g>
        <rect x="24.5" y="61" width="15" height="12" rx="1" fill="#111318" opacity="0.45"/>
      </svg>`;
    }

    // Default: ceramic mug (tea / stick / capsule)
    const liqY = 82 - fillFrac * 26;
    return `<svg class="vessel-svg v-mug" viewBox="0 0 64 92" aria-hidden="true">
      <defs>
        <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${p.liquidTop}"/>
          <stop offset="100%" stop-color="${p.liquidBot}"/>
        </linearGradient>
        <clipPath id="${cid}"><rect x="16" y="52" width="28" height="32" rx="4"/></clipPath>
      </defs>
      <path d="M44,58 C53,58 53,75 44,75" fill="none" stroke="${p.rim}" stroke-width="2.4" stroke-linecap="round"/>
      <rect x="16" y="52" width="28" height="32" rx="4" fill="${p.body}" stroke="${p.rim}" stroke-width="1.5"/>
      <g clip-path="url(#${cid})">
        <rect x="16" y="${liqY.toFixed(1)}" width="28" height="${(85 - liqY).toFixed(1)}" fill="url(#${gid})" opacity="0.88"/>
      </g>
      <path d="M25,45 Q27,40 25,36 M33,44 Q35,39 33,35" fill="none" stroke="${p.rim}" stroke-width="1.3" stroke-linecap="round" opacity="0.55"/>
    </svg>`;
  }

  /**
   * Visual "1 Cup = N Cans of Red Bull" comparison graphic SVG.
   */
  function ratioComparisonSVG(drink, status) {
    const ratio = drink.caffeine_mg / 62.5;
    const fullCans = Math.floor(ratio);
    const frac = ratio - fullCans;
    const totalSlots = Math.max(1, Math.min(5, Math.ceil(ratio)));
    const p = paletteFor(status);

    let cansHtml = "";
    for (let i = 0; i < totalSlots; i++) {
      const fillAmt = i < fullCans ? 1 : i === fullCans ? Math.max(0.08, frac) : 0;
      const x = 132 + i * 44;
      const h = Math.round(fillAmt * 42);
      const y = 76 - h;
      cansHtml += `
        <g transform="translate(${x}, 0)">
          <path d="M6,34 L8,31 L22,31 L24,34" fill="#1b2230" stroke="#7d8aa3" stroke-width="1.2"/>
          <rect x="4" y="34" width="22" height="42" rx="3" fill="#171d29" stroke="#7d8aa3" stroke-width="1.3"/>
          <rect x="5" y="${y}" width="20" height="${h}" rx="2" fill="${p.liquidTop}" opacity="${fillAmt >= 0.99 ? "0.9" : "0.75"}"/>
          <text x="15" y="90" fill="#8b96ab" font-size="9" text-anchor="middle" font-family="ui-monospace,monospace">${fillAmt >= 0.99 ? "1캔" : `${fillAmt.toFixed(1)}`}</text>
        </g>`;
    }

    const svgW = Math.max(300, 140 + totalSlots * 44 + 10);
    return `<svg class="ratio-svg" viewBox="0 0 ${svgW} 102" role="img" aria-label="${drink.brand} 1잔은 레드불 ${ratio.toFixed(1)}캔 분량">
      <g transform="translate(18, 2)">
        <polygon points="10,20 44,20 39,74 15,74" fill="#1c2230" stroke="${p.rim}" stroke-width="1.5"/>
        <polygon points="12,28 42,28 38,73 16,73" fill="${p.liquidTop}" opacity="0.88"/>
        <line x1="7" y1="20" x2="47" y2="20" stroke="${p.rim}" stroke-width="2" stroke-linecap="round"/>
        <text x="27" y="90" fill="#f3f0e8" font-size="10" font-weight="700" text-anchor="middle">${drink.caffeine_mg}mg</text>
      </g>
      <text x="98" y="56" fill="#9da6b8" font-size="22" font-weight="700" text-anchor="middle">=</text>
      ${cansHtml}
    </svg>`;
  }

  /**
   * Build interactive 24-hour night arc clock SVG showing:
   * - drinking time marker
   * - bedtime draggable handle
   * - caffeine glowing arc across the evening
   */
  function nightClockSVG(drinkTimeMin, bedtimeMin, cutoffMin, alwaysSafe, status) {
    // Clock maps 12:00 (720) at left (-150deg) -> 03:00 (1620) at right (+150deg) = 15h span over 270deg arc!
    const START = 12 * 60; // 720
    const SPAN = 15 * 60; // 900 mins (12:00 .. 03:00)
    const cx = 110;
    const cy = 110;
    const R = 82;

    function normNight(m) {
      let v = m;
      if (v < 6 * 60) v += 1440; // 00:00..05:59 -> 1440..1799
      return Math.max(START, Math.min(START + SPAN, v));
    }
    function angleOf(m) {
      const frac = (normNight(m) - START) / SPAN;
      // -225 deg to +45 deg (top arch!)
      return ((-225 + frac * 270) * Math.PI) / 180;
    }
    function pt(ang, r = R) {
      return { x: cx + r * Math.cos(ang), y: cy + r * Math.sin(ang) };
    }
    function arcPath(m1, m2, r = R) {
      const a1 = angleOf(m1);
      const a2 = angleOf(m2);
      const p1 = pt(a1, r);
      const p2 = pt(a2, r);
      const large = Math.abs(a2 - a1) > Math.PI ? 1 : 0;
      const sweep = a2 >= a1 ? 1 : 0;
      return `M${p1.x.toFixed(1)},${p1.y.toFixed(1)} A${r},${r} 0 ${large},${sweep} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
    }

    const col = status === "off" ? "#5fd3a4" : status === "dim" ? "#f5a623" : "#ff6b4a";
    const bgArc = arcPath(START, START + SPAN, R);
    const activeStart = normNight(drinkTimeMin);
    const activeEnd = normNight(bedtimeMin);
    const caffArc = activeEnd > activeStart ? arcPath(activeStart, activeEnd, R) : "";

    const bedPt = pt(angleOf(bedtimeMin), R);
    const drinkPt = pt(angleOf(drinkTimeMin), R);

    const ticks = [
      [12 * 60, "12"],
      [15 * 60, "15"],
      [18 * 60, "18"],
      [21 * 60, "21"],
      [24 * 60, "00"],
      [27 * 60, "03"],
    ]
      .map(([m, lbl]) => {
        const a = angleOf(m);
        const pIn = pt(a, R - 9);
        const pOut = pt(a, R - 4);
        const pTxt = pt(a, R - 20);
        return `<line x1="${pIn.x.toFixed(1)}" y1="${pIn.y.toFixed(1)}" x2="${pOut.x.toFixed(1)}" y2="${pOut.y.toFixed(1)}" stroke="#4a556e" stroke-width="1.4"/>
          <text x="${pTxt.x.toFixed(1)}" y="${(pTxt.y + 3).toFixed(1)}" fill="#7f8ba3" font-size="9.5" text-anchor="middle" font-family="ui-monospace,monospace">${lbl}</text>`;
      })
      .join("");

    const bedH = Math.floor((bedtimeMin % 1440) / 60);
    const bedM = bedtimeMin % 60;
    const bedStr = `${String(bedH).padStart(2, "0")}:${String(bedM).padStart(2, "0")}`;

    return `<svg class="night-clock-svg" id="night-clock-svg" viewBox="0 0 220 194" role="img" aria-label="취침 시각 원형 시계 ${bedStr}">
      <path d="${bgArc}" fill="none" stroke="#232b3b" stroke-width="10" stroke-linecap="round"/>
      ${caffArc ? `<path d="${caffArc}" fill="none" stroke="${col}" stroke-width="10" stroke-linecap="round" opacity="0.88"/>` : ""}
      ${ticks}
      <circle cx="${drinkPt.x.toFixed(1)}" cy="${drinkPt.y.toFixed(1)}" r="5" fill="#f3efe6" stroke="#111318" stroke-width="2"/>
      <circle cx="${bedPt.x.toFixed(1)}" cy="${bedPt.y.toFixed(1)}" r="9" fill="${col}" stroke="#111318" stroke-width="2.5" class="clock-handle"/>
      <text x="${cx}" y="${cy - 14}" fill="#9ca6ba" font-size="10" text-anchor="middle" font-weight="700">오늘 잘 시각</text>
      <text x="${cx}" y="${cy + 14}" fill="${col}" font-size="27" font-weight="800" text-anchor="middle" font-family="ui-monospace,monospace">${bedStr}</text>
      <text x="${cx}" y="${cy + 66}" fill="#7f8ba3" font-size="10" text-anchor="middle">${alwaysSafe ? "언제 마셔도 소등" : "다이얼 · 막대로 조절"}</text>
    </svg>`;
  }

  return {
    vesselSVG,
    ratioComparisonSVG,
    nightClockSVG,
  };
});
