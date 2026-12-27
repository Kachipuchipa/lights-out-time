/**
 * Deterministic Korean beverage/tea ingredient caffeine scanner.
 * Runs 100% locally in browser & Node with zero runtime LLM calls.
 *
 * Returns one of 3 honest statuses:
 *  - "found": Explicit caffeine-bearing botanical or caffeine ingredient detected.
 *  - "check": Ambiguous flavoring/decaf/blended term found; label double-check needed.
 *  - "none_detected": No caffeine-bearing ingredient found in the pasted text
 *    (intentionally NEVER claims "0mg guaranteed").
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.IngredientScanner = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  // Safe / false-positive exclusion phrases masked out before matching tea/caffeine keywords
  const SAFE_MASKS = [
    /디카페인/gi,
    /무카페인/gi,
    /카페인\s*프리/gi,
    /카페인\s*무첨가/gi,
    /카페인\s*0\s*mg/gi,
    /카페인\s*없/gi,
    /보리차/gi,
    /옥수수수염차/gi,
    /옥수수차/gi,
    /결명자차/gi,
    /둥굴레차/gi,
    /루이보스차/gi,
    /루이보스/gi,
    /캐모마일/gi,
    /카모마일/gi,
    /페퍼민트/gi,
    /레몬밤/gi,
    /히비스커스/gi,
    /유자차/gi,
    /생강차/gi,
    /오미자차/gi,
    /메밀차/gi,
    /율무차/gi,
    /도라지차/gi,
    /대추차/gi,
    /국화차/gi,
    /작두콩차/gi,
    /우엉차/gi,
    /연근차/gi,
    /모과차/gi,
    /쌍화차/gi,
    /수정과/gi,
    /식혜/gi,
    /허브차/gi,
    /곡물차/gi,
    /과일차/gi,
  ];

  // Flavoring-only patterns -> "check" (need label check, not confirmed tea leaf)
  const CHECK_RULES = [
    {
      id: "flavor-tea",
      label: "차·커피 향료",
      regex: /(?:녹차향|홍차향|말차향|커피향|얼그레이향|초콜릿향|코코아향|카카오향|합성향료\([^)]*(?:홍차|녹차|커피)[^)]*\))/gi,
      note: "향료 표기만으로는 실제 찻잎·원두 카페인 함유 여부를 알 수 없어 제품 표기를 확인해야 합니다.",
      genrank_slug: "tea-brands-relaxation-winding-down-ko",
    },
    {
      id: "decaf-mention",
      label: "디카페인 원료",
      regex: /디카페인/gi,
      note: "디카페인도 제조 방식에 따라 소량(약 2~10mg 내외)의 카페인이 남을 수 있습니다.",
      genrank_slug: "food-coffee-best-decaf-coffee",
    },
    {
      id: "kombucha-ferment",
      label: "콤부차 발효 원료",
      regex: /콤부차/gi,
      note: "콤부차는 대개 홍차·녹차를 발효해 만들어 소량의 카페인이 포함될 수 있습니다.",
      genrank_slug: "food-tea-best-kombucha",
    },
  ];

  // Confirmed caffeine-bearing botanical / chemical ingredients -> "found"
  const FOUND_RULES = [
    {
      id: "post-fermented-tea",
      label: "후발효차 (찻잎)",
      regex: /(?:유기농\s*)?후발효차|보이차|흑차/gi,
      note: "차나무(Camellia sinensis) 찻잎을 발효한 차로, 천연 카페인이 들어 있습니다.",
      genrank_slug: "tea-brands-relaxation-winding-down-ko",
      related_drink_id: "osulloc-moonwalk",
    },
    {
      id: "black-tea",
      label: "홍차 (찻잎)",
      regex: /(?:유기농\s*)?홍차(?:엽|추출(?:물|액|분말)?|잎|티백)?|얼그레이|아쌈|다즐링|실론(?:티)?|잉글리시\s*브렉퍼스트|우바\s*홍차|black\s*tea/gi,
      note: "홍차 찻잎 기반 원료로 카페인이 함유되어 있습니다.",
      genrank_slug: "tea-brands-relaxation-winding-down-ko",
      related_drink_id: "lipton-yellow-blacktea",
    },
    {
      id: "green-tea",
      label: "녹차·말차 (찻잎)",
      regex: /(?:유기농\s*)?(?:녹차(?:엽|추출(?:물|액|분말)?|잎)?|말차|세작|우전|현미녹차|옥로|전차|green\s*tea|matcha)/gi,
      note: "녹차·말차 찻잎 원료로 카페인이 함유되어 있습니다.",
      genrank_slug: "food-tea-best-green-tea",
      related_drink_id: "osulloc-greentea",
    },
    {
      id: "oolong-white-tea",
      label: "우롱차·백차 (찻잎)",
      regex: /우롱차|청차|백차|철관음|동방미인|oolong/gi,
      note: "차나무 찻잎 기반 원료로 카페인이 함유되어 있습니다.",
      genrank_slug: "tea-brands-relaxation-winding-down-ko",
      related_drink_id: "osulloc-moonwalk",
    },
    {
      id: "mate-guarana",
      label: "마테·과라나",
      regex: /예르바\s*마테|마테(?:잎|추출(?:물|액|분말)?|차)?|과라나(?:추출(?:물|분말)?|씨앗?)?|mat[eé]|guarana/gi,
      note: "마테·과라나는 카페인을 함유한 식물 원료입니다.",
      genrank_slug: "tea-brands-relaxation-winding-down-ko",
      related_drink_id: "kusmi-boost",
    },
    {
      id: "explicit-caffeine",
      label: "카페인 성분 표기",
      regex: /카페인\s*무수물|무수\s*카페인|천연\s*카페인|합성\s*카페인|그린\s*카페인|카페인(?:\s*\d+|\s*함유)?/gi,
      note: "원재료명에 카페인 성분이 직접 표기되어 있습니다.",
      genrank_slug: "food-energy-drinks-best-stamina-fatigue",
      related_drink_id: "redbull-original",
    },
    {
      id: "coffee",
      label: "커피 원두·추출액",
      regex: /커피\s*(?:원두|추출(?:물|액|분말)?|농축액|파우더|빈)|에스프레소|콜드브루|아라비카|로부스타|원두\s*커피|인스턴트\s*커피/gi,
      note: "커피 원두·추출 원료로 카페인이 들어 있습니다.",
      genrank_slug: "cafes-transactional-general",
      related_drink_id: "mega-americano",
    },
    {
      id: "cocoa-cacao",
      label: "코코아·카카오 매스/분말",
      regex: /코코아\s*(?:매스|분말|파우더)|카카오\s*(?:매스|분말|파우더|닙스)|다크\s*초콜릿/gi,
      note: "카카오 고형분(매스·분말)에는 천연 카페인과 테오브로민이 들어 있습니다.",
      genrank_slug: "food-chocolate-best-dark-chocolate",
      related_drink_id: "dream-cacao-82",
    },
  ];

  function maskPattern(str, regex) {
    return str.replace(regex, (m) => " ".repeat(m.length));
  }

  function scanIngredients(rawText) {
    const text = String(rawText || "").trim();
    if (!text) {
      return { status: "empty", found: [], checks: [], spans: [] };
    }

    // Step 1: Collect flavoring/decaf check matches first on original text
    const checks = [];
    const checkSpans = [];
    let maskedForFound = text;

    for (const rule of CHECK_RULES) {
      rule.regex.lastIndex = 0;
      let m;
      const hits = [];
      while ((m = rule.regex.exec(text)) !== null) {
        hits.push(m[0]);
        checkSpans.push({ start: m.index, end: m.index + m[0].length, kind: "check", label: rule.label });
      }
      if (hits.length > 0) {
        checks.push({
          id: rule.id,
          label: rule.label,
          terms: Array.from(new Set(hits)),
          note: rule.note,
          genrank_slug: rule.genrank_slug,
        });
        // Mask out flavoring terms (e.g. 녹차향) and 디카페인 so they don't trigger confirmed FOUND_RULES
        maskedForFound = maskPattern(maskedForFound, rule.regex);
      }
    }

    // Step 2: Mask safe herbal/grain/decaf phrases so 보리차/무카페인 never false-positive
    for (const sm of SAFE_MASKS) {
      maskedForFound = maskPattern(maskedForFound, sm);
    }

    // Also mask "카페인 0" / "카페인 없음" patterns
    maskedForFound = maskPattern(maskedForFound, /카페인\s*[:：]?\s*0(?:\.0+)?\s*mg/gi);

    // Step 3: Match confirmed caffeine-bearing ingredients
    const found = [];
    const foundSpans = [];
    for (const rule of FOUND_RULES) {
      rule.regex.lastIndex = 0;
      let m;
      const hits = [];
      while ((m = rule.regex.exec(maskedForFound)) !== null) {
        hits.push(text.slice(m.index, m.index + m[0].length));
        foundSpans.push({ start: m.index, end: m.index + m[0].length, kind: "found", label: rule.label });
      }
      if (hits.length > 0) {
        found.push({
          id: rule.id,
          label: rule.label,
          terms: Array.from(new Set(hits)),
          note: rule.note,
          genrank_slug: rule.genrank_slug,
          related_drink_id: rule.related_drink_id,
        });
      }
    }

    // Merge non-overlapping highlight spans sorted by start
    const allSpans = foundSpans.concat(checkSpans).sort((a, b) => a.start - b.start || (a.kind === "found" ? -1 : 1));
    const mergedSpans = [];
    let lastEnd = -1;
    for (const sp of allSpans) {
      if (sp.start >= lastEnd) {
        mergedSpans.push(sp);
        lastEnd = sp.end;
      }
    }

    const status = found.length > 0 ? "found" : checks.length > 0 ? "check" : "none_detected";
    return { status, found, checks, spans: mergedSpans };
  }

  return { scanIngredients };
});
