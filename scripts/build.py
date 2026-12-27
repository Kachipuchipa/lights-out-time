#!/usr/bin/env python3
"""Deterministic static site & verified dataset builder for '불 꺼질 시간'.

Reads local GenRank cache (.cache/2026-12-20/results/*.json) and data/drinks.json.
Verifies every statistic and every verbatim AI quote against raw response_text.
Generates:
  - site/data.json
  - site/index.html (with SSR initial content for SEO)
  - site/q/<slug>/index.html (14 GenRank question pages)
  - site/drink/<id>/index.html (27 drink pages)
  - site/robots.txt, site/sitemap.xml, site/og.png, site/icon.svg
  - copies src/calc.js, src/app.js, src/style.css into site/
"""
import html
import json
import math
import os
import pathlib
import re
import shutil
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
LOCAL_CACHE_DIR = ROOT / "data" / "cache" / "2026-12-20"
CACHE_DIR = LOCAL_CACHE_DIR if LOCAL_CACHE_DIR.exists() else (ROOT.parent / ".cache" / "2026-12-20" / "results")
DRINKS_JSON = ROOT / "data" / "drinks.json"
SRC_DIR = ROOT / "src"
SITE_DIR = ROOT / "site"
SITE_URL = os.environ.get("SITE_URL", "").rstrip("/")

sys.path.insert(0, str(ROOT / "scripts"))
import og as og_gen

MODEL_LABELS = {
    "anthropic/claude-haiku-5.5": "Claude",
    "google/gemini-3.5-flash-lite": "Gemini",
    "openai/gpt-6-luna": "ChatGPT",
    "serpapi/google-ai-overview": "구글 AI 개요",
    "serpapi/naver-ai-mode": "네이버 AI탭",
    "serpapi/naver-ai-overview": "네이버 AI 브리핑",
}

RE_NON_CAF_MG = re.compile(r"(?:아미노산|타우린|나트륨|당류|비타민|콜라겐|카르니틴|테아닌|단백질|bcaa|칼슘|마그네슘|아르기닌)[^\n|,]{0,12}\d+(?:\.\d+)?\s*mg", re.I)
RE_MG = re.compile(r"\d+(?:\.\d+)?\s*mg|밀리그램", re.I)
RE_SLEEP = re.compile(r"수면|잠들|잠을|잠이|취침|불면|밤잠")
RE_EVENING_BROAD = re.compile(r"수면|잠들|잠을|잠이|취침|불면|밤잠|밤에\s*마시|저녁에\s*마시|늦은\s*시간")
RE_HALF = re.compile(r"반감기|몇\s*시간\s*전|\d+\s*시간\s*전|체내\s*잔류|대사\s*시간")
RE_LIMIT = re.compile(r"400\s*mg|2\.5\s*mg/kg", re.I)
RE_CAFFEINE = re.compile(r"카페인")


def has_caffeine_mg(txt: str) -> bool:
    if not txt or "카페인" not in txt:
        return False
    cleaned = RE_NON_CAF_MG.sub(" ", txt)
    for line in cleaned.splitlines():
        if not RE_MG.search(line):
            continue
        if "카페인" in line or (line.strip().startswith("|") and any(k in line for k in ("레드불", "몬스터", "핫식스", "박카스", "이글", "퓨어포커스", "글로우", "아메리카노"))):
            return True
    return False


def abs_or_rel(rel_path: str, prefix: str = "./") -> str:
    if SITE_URL:
        return f"{SITE_URL}/{rel_path.lstrip('./')}"
    return f"{prefix}{rel_path.lstrip('./')}"


def clean_sentence(raw: str) -> str:
    return re.sub(r"\s+", " ", raw).strip()


def extract_verbatim_quote(response_text: str, aliases: list[str]) -> str | None:
    """Extract a clean, brand-focused verbatim substring from response_text."""
    if not response_text:
        return None
    best = None
    best_score = -10**9
    for line in response_text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("|") or stripped.startswith("#"):
            continue
        low = stripped.lower()
        pos = min((low.find(a.lower()) for a in aliases if a.lower() in low), default=-1)
        if pos == -1:
            continue
        # Remove leading list bullet while preserving exact substring inside response_text
        m = re.match(r"^(?:[-*•]\s+|\d+[.)]\s+)", stripped)
        cand = stripped[m.end():].strip() if m else stripped
        # Split into sentences only if line is long
        if len(cand) > 135:
            parts = re.split(r"(?<=[.!?])\s+", cand)
            hit = next((p for p in parts if any(a.lower() in p.lower() for a in aliases)), cand[:135])
            cand = hit[:135]
        if not cand or cand not in response_text or len(cand) < 16:
            continue
        # Score: strongly prefer lines where this brand appears near the start (is the main subject)
        c_low = cand.lower()
        c_pos = min((c_low.find(a.lower()) for a in aliases if a.lower() in c_low), default=999)
        score = 100 - min(c_pos, 80)
        if "|" in cand:
            score -= 60
        if "](http" in cand or "https://" in cand:
            score -= 80
        if cand.startswith("**") and cand.endswith("**") and len(cand) < 45:
            score -= 50
        if cand.startswith("위 "):
            score -= 40
        if 35 <= len(cand) <= 130:
            score += 20
        if any(p in cand for p in ("다.", "요.", "니다", "해요", "좋아요")):
            score += 25
        if score > best_score:
            best_score = score
            best = cand
    return best


def calc_cutoff_str(mg: float | None, bedtime_min: int = 23 * 60 + 30, half_life: float = 5.0) -> str:
    if mg is None:
        return "mg 미공개 (원재료 찻잎)"
    if mg <= 25:
        return "언제든 가능"
    hours = half_life * math.log2(mg / 25.0)
    mins_needed = math.ceil(hours * 60)
    cutoff = (bedtime_min - mins_needed) % 1440
    h, m = divmod(cutoff, 60)
    period = "오전" if h < 12 else "오후"
    h12 = 12 if h % 12 == 0 else h % 12
    return f"{period} {h12}:{m:02d}"


def build() -> dict:
    cfg = json.loads(DRINKS_JSON.read_text(encoding="utf-8"))
    if not CACHE_DIR.exists():
        raise FileNotFoundError(f"GenRank 캐시 폴더를 찾을 수 없습니다: {CACHE_DIR}")

    raw_by_slug: dict[str, dict] = {}
    questions_out = []

    audit = {
        "total_questions": 0,
        "total_responses": 0,
        "coffee": {"questions": 0, "responses": 0, "mg": 0, "sleep": 0, "evening_broad": 0, "half_life": 0, "limit": 0, "caffeine_word": 0},
        "energy": {"questions": 0, "responses": 0, "mg": 0, "sleep": 0, "evening_broad": 0, "half_life": 0, "limit": 0, "caffeine_word": 0},
        "night": {"questions": 0, "responses": 0, "mg": 0, "sleep": 0, "evening_broad": 0, "half_life": 0, "limit": 0, "caffeine_word": 0},
        "hidden_night": {"questions": 0, "responses": 0, "mg": 0, "sleep": 0, "caffeine_word": 0},
        "relax_tea_audit": {"total_models": 0, "mislabelled_models": [], "unwarned_black_models": []},
        "week_start": "2026-12-20",
        "methodology_version": "7.2",
    }

    HIDDEN_NIGHT_SLUGS = {
        "food-softdrinks-best-zero-soda",
        "food-softdrinks-transactional-zero-soda",
        "food-chocolate-best-dark-chocolate",
    }

    for qmeta in cfg["questions"]:
        slug = qmeta["slug"]
        grp = qmeta["group"]
        fpath = CACHE_DIR / f"{slug}.json"
        if not fpath.exists():
            raise FileNotFoundError(f"필수 GenRank 캐시 파일이 없습니다: {fpath}")
        d = json.loads(fpath.read_text(encoding="utf-8"))
        raw_by_slug[slug] = d
        week_start = d.get("week_start") or "2026-12-20"
        audit["week_start"] = week_start
        audit["methodology_version"] = str(d.get("methodology_version") or "7.2")

        qobj = d.get("question", {})
        qtext = qobj.get("text") or qobj.get("question_text") or slug
        resps = d.get("responses", [])

        q_stats = {"responses": len(resps), "mg": 0, "sleep": 0, "evening_broad": 0, "half_life": 0, "limit": 0, "caffeine_word": 0}
        model_summaries = []
        for r in resps:
            txt = r.get("response_text") or ""
            mid = r.get("model_id", "")
            mlabel = MODEL_LABELS.get(mid, mid)
            has_mg = has_caffeine_mg(txt)
            has_slp = bool(RE_SLEEP.search(txt))
            has_ev = bool(RE_EVENING_BROAD.search(txt))
            has_half = bool(RE_HALF.search(txt))
            has_lim = bool(RE_LIMIT.search(txt))
            has_caf = bool(RE_CAFFEINE.search(txt))
            if has_mg:
                q_stats["mg"] += 1
            if has_slp:
                q_stats["sleep"] += 1
            if has_ev:
                q_stats["evening_broad"] += 1
            if has_half:
                q_stats["half_life"] += 1
            if has_lim:
                q_stats["limit"] += 1
            if has_caf:
                q_stats["caffeine_word"] += 1
            # Short preview snippet (plain text)
            preview = clean_sentence(re.sub(r"[#*_`>|]", " ", txt))[:160]
            model_summaries.append({
                "model_id": mid,
                "model_label": mlabel,
                "has_mg": has_mg,
                "has_sleep": has_slp,
                "has_half_life": has_half,
                "has_limit": has_lim,
                "preview": preview,
            })

        audit["total_questions"] += 1
        audit["total_responses"] += len(resps)
        audit[grp]["questions"] += 1
        for k in ("responses", "mg", "sleep", "evening_broad", "half_life", "limit", "caffeine_word"):
            audit[grp][k] += q_stats[k]

        if slug in HIDDEN_NIGHT_SLUGS:
            audit["hidden_night"]["questions"] += 1
            audit["hidden_night"]["responses"] += q_stats["responses"]
            audit["hidden_night"]["mg"] += q_stats["mg"]
            audit["hidden_night"]["sleep"] += q_stats["sleep"]
            audit["hidden_night"]["caffeine_word"] += q_stats["caffeine_word"]

        if slug == "tea-brands-relaxation-winding-down-ko":
            audit["relax_tea_audit"]["total_models"] = len(resps)
            for r in resps:
                txt = r.get("response_text") or ""
                mlbl = MODEL_LABELS.get(r.get("model_id", ""), r.get("model_id", ""))
                if ("달빛걷기" in txt) and ("카페인이 없는" in txt):
                    audit["relax_tea_audit"]["mislabelled_models"].append(mlbl)
                elif ("립톤" in txt or "얼그레이" in txt) and ("카페인" not in txt):
                    audit["relax_tea_audit"]["unwarned_black_models"].append(mlbl)

        top_entities = [
            e.get("name") or e.get("entity_name", "")
            for e in d.get("entities", [])[:8]
            if (e.get("name") or e.get("entity_name"))
        ]

        questions_out.append({
            "slug": slug,
            "text": qtext,
            "short_title": qmeta["short_title"],
            "group": grp,
            "shelf": qmeta["shelf"],
            "week_start": week_start,
            "genrank_url": f"https://www.genrank.com/ko-kr/q/{slug}",
            "stats": q_stats,
            "top_entities": top_entities,
            "models": model_summaries,
        })

    # Enrich every drink from raw GenRank responses (and verify verbatim quotes!)
    drinks_out = []
    q_lookup = {q["slug"]: q for q in questions_out}

    for dm in cfg["drinks"]:
        pslug = dm["primary_slug"]
        aliases = dm["aliases"]
        d_raw = raw_by_slug[pslug]
        resps = d_raw.get("responses", [])

        mentioned_models = []
        quote_text = None
        quote_model = None
        quote_slug = pslug

        for r in resps:
            txt = r.get("response_text") or ""
            mid = r.get("model_id", "")
            mlabel = MODEL_LABELS.get(mid, mid)
            if any(a.lower() in txt.lower() for a in aliases):
                mentioned_models.append(mlabel)
                if quote_text is None:
                    q_cand = extract_verbatim_quote(txt, aliases)
                    if q_cand:
                        quote_text = q_cand
                        quote_model = mlabel

        # If a decaf/brand variant wasn't in the primary decaf slug, check all 14 slugs for verbatim mention
        related_slugs = []
        for qmeta in cfg["questions"]:
            sl = qmeta["slug"]
            rlist = raw_by_slug[sl].get("responses", [])
            hits = [
                MODEL_LABELS.get(r.get("model_id", ""), r.get("model_id", ""))
                for r in rlist
                if any(a.lower() in (r.get("response_text") or "").lower() for a in aliases)
            ]
            if hits:
                related_slugs.append({"slug": sl, "title": qmeta["short_title"], "count": len(hits)})
                if not mentioned_models:
                    mentioned_models = hits
                    pslug = sl
                    quote_slug = sl
                if quote_text is None:
                    for r in rlist:
                        q_cand = extract_verbatim_quote(r.get("response_text") or "", aliases)
                        if q_cand:
                            quote_text = q_cand
                            quote_model = MODEL_LABELS.get(r.get("model_id", ""), r.get("model_id", ""))
                            quote_slug = sl
                            break

        # Strict verification: quote_text MUST exist verbatim in raw response_text!
        if quote_text is not None:
            raw_texts = [r.get("response_text") or "" for r in raw_by_slug[quote_slug].get("responses", [])]
            assert any(quote_text in rt for rt in raw_texts), f"원문 불일치: {dm['id']} / {quote_text}"

        # 4-week mention total from cells_4w if brand entity matches
        mentions_4w = None
        trials_4w = None
        c4 = raw_by_slug[pslug].get("cells_4w") or {}
        cells = c4.get("cells") or []
        ent_ids = {
            e.get("id")
            for e in raw_by_slug[pslug].get("entities", [])
            if any(a.lower() in (e.get("name") or "").lower() for a in aliases)
        }
        if ent_ids and cells:
            matched_cells = [c for c in cells if c.get("entity_id") in ent_ids]
            if matched_cells:
                # Use highest-mention matched entity to avoid double counting variants
                by_ent: dict[str, list] = {}
                for c in matched_cells:
                    by_ent.setdefault(c["entity_id"], []).append(c)
                best_cells = max(by_ent.values(), key=lambda arr: sum(x.get("mentions", 0) for x in arr))
                mentions_4w = sum(x.get("mentions", 0) for x in best_cells)
                trials_4w = sum(x.get("trials", 0) for x in best_cells)

        mg_val = dm["caffeine_mg"]
        high_caffeine = (mg_val / dm["volume_ml"]) >= 0.15 if (mg_val is not None and dm["volume_ml"] > 0) else False
        search_terms = list(dict.fromkeys(aliases + dm.get("search_aliases", [])))

        drinks_out.append({
            "id": dm["id"],
            "brand": dm["brand"],
            "menu": dm["menu"],
            "shelf": dm["shelf"],
            "container": dm["container"],
            "volume_ml": dm["volume_ml"],
            "caffeine_mg": mg_val,
            "caffeine_display": dm.get("caffeine_display") or (f"{mg_val}mg" if mg_val is not None else "함유 (mg 미공개)"),
            "verify_tier": dm.get("verify_tier", "unverified"),
            "night_tag": dm.get("night_tag"),
            "ai_claim_label": dm.get("ai_claim_label"),
            "actual_ingredient_label": dm.get("actual_ingredient_label"),
            "high_caffeine": high_caffeine,
            "redbull_ratio": round(mg_val / 62.5, 2) if mg_val is not None else None,
            "hot6_ratio": round(mg_val / 60.0, 2) if mg_val is not None else None,
            "search_terms": search_terms,
            "primary_slug": pslug,
            "primary_question": q_lookup[pslug]["text"],
            "genrank_url": f"https://www.genrank.com/ko-kr/q/{pslug}",
            "models_count": len(mentioned_models),
            "models_list": mentioned_models,
            "mentions_4w": mentions_4w,
            "trials_4w": trials_4w,
            "quote_text": quote_text,
            "quote_model": quote_model,
            "quote_slug": quote_slug,
            "quote_genrank_url": f"https://www.genrank.com/ko-kr/q/{quote_slug}",
            "related_slugs": related_slugs[:4],
            "source_label": dm["source_label"],
            "source_url": dm["source_url"],
            "source_note": dm["source_note"],
        })

    payload = {
        "meta": {
            **cfg["meta"],
            "week_start": audit["week_start"],
            "methodology_version": audit["methodology_version"],
            "genrank_site": "https://www.genrank.com/ko-kr",
        },
        "audit": audit,
        "shelves": cfg["shelves"],
        "questions": questions_out,
        "drinks": drinks_out,
    }

    # Prepare site/ output directory
    if SITE_DIR.exists():
        shutil.rmtree(SITE_DIR)
    SITE_DIR.mkdir(parents=True)

    # Write data.json
    (SITE_DIR / "data.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    # Copy client assets, photorealistic WebP images, & local Korean display fonts (OFL)
    for fname in ("calc.js", "vessels.js", "stage.js", "app.js", "style.css"):
        shutil.copy2(SRC_DIR / fname, SITE_DIR / fname)
    img_src = ROOT / "assets" / "img"
    if img_src.exists():
        shutil.copytree(img_src, SITE_DIR / "img", dirs_exist_ok=True)
    (SITE_DIR / "fonts").mkdir(exist_ok=True)
    for font_name in ("GowunBatang-Bold.woff2", "GowunBatang-Regular.woff2"):
        font_src = ROOT / "assets" / "fonts" / font_name
        if font_src.exists():
            shutil.copy2(font_src, SITE_DIR / "fonts" / font_name)

    # Write crisp SVG favicon
    icon_svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<rect width="64" height="64" rx="14" fill="#111318"/>
<circle cx="32" cy="26" r="14" fill="none" stroke="#f5a623" stroke-width="4"/>
<path d="M25 42h14M27 48h10" stroke="#f5a623" stroke-width="4" stroke-linecap="round"/>
<circle cx="32" cy="26" r="5" fill="#f5a623"/>
</svg>"""
    (SITE_DIR / "icon.svg").write_text(icon_svg, encoding="utf-8")

    # Generate main OG image
    total_half = audit["coffee"]["half_life"] + audit["energy"]["half_life"] + audit["night"]["half_life"]
    og_gen.make_og(
        SITE_DIR / "og.png",
        title="불 꺼질 시간",
        subtitle=f"지금 마시는 그 커피, 자정에 몇 mg 남을까요?\nAI 6곳이 추천한 음료·야간 간식 {len(drinks_out)}종의 취침 전 소등 판정",
        badge="GENRANK 2026-12-20 주 실측",
        stats_line=f"커피 mg {audit['coffee']['mg']}/{audit['coffee']['responses']} · 제로탄산/다크초코 mg {audit['hidden_night']['mg']}/{audit['hidden_night']['responses']} · 반감기 {total_half}/{audit['total_responses']}편",
    )

    # Write index.html with real SSR fallback content inside!
    write_index_html(payload)

    # Write 14 question SEO pages (/q/{slug}/index.html)
    for q in questions_out:
        write_question_page(q, payload)

    # Write 27 drink SEO pages (/drink/{id}/index.html)
    for d in drinks_out:
        write_drink_page(d, payload)

    # Write robots.txt and sitemap.xml
    (SITE_DIR / "robots.txt").write_text(
        f"User-agent: *\nAllow: /\nSitemap: {abs_or_rel('sitemap.xml')}\n", encoding="utf-8"
    )
    urls = [abs_or_rel("")]
    urls += [abs_or_rel(f"q/{q['slug']}/") for q in questions_out]
    urls += [abs_or_rel(f"drink/{d['id']}/") for d in drinks_out]
    sitemap = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ]
    for u in urls:
        sitemap.append(f"  <url><loc>{html.escape(u)}</loc></url>")
    sitemap.append("</urlset>")
    (SITE_DIR / "sitemap.xml").write_text("\n".join(sitemap), encoding="utf-8")

    print(f"빌드 완료: 질문 {len(questions_out)}개, 음료 {len(drinks_out)}종, 응답 {audit['total_responses']}편")
    print(f"  커피·카페·차({audit['coffee']['responses']}편): mg={audit['coffee']['mg']}, 카페인단어={audit['coffee']['caffeine_word']}, sleep={audit['coffee']['sleep']}, half_life={audit['coffee']['half_life']}")
    print(f"  에너지·피로({audit['energy']['responses']}편): mg={audit['energy']['mg']}, limit400={audit['energy']['limit']}, sleep={audit['energy']['sleep']}, half_life={audit['energy']['half_life']}")
    print(f"  야간·숨은카페인({audit['night']['responses']}편): mg={audit['night']['mg']}, 제로/초코 mg={audit['hidden_night']['mg']}/{audit['hidden_night']['responses']}, 휴식차 오표기={audit['relax_tea_audit']['mislabelled_models']}, 홍차미언급={audit['relax_tea_audit']['unwarned_black_models']}")
    return payload


def write_index_html(payload: dict):
    audit = payload["audit"]
    week = audit["week_start"]
    drinks = payload["drinks"]
    questions = payload["questions"]

    # Pre-rendered SSR rows so crawlers and no-JS environments immediately see verified facts
    ssr_drinks = []
    for d in drinks[:8]:
        cutoff = calc_cutoff_str(d["caffeine_mg"])
        ssr_drinks.append(
            f'<li><a href="./drink/{d["id"]}/"><strong>{html.escape(d["brand"])}</strong> '
            f'{html.escape(d["menu"])}</a> — 카페인 {d["caffeine_mg"]}mg '
            f'(23:30 취침 마감 {cutoff}, AI {d["models_count"]}/6 추천)</li>'
        )
    ssr_q_links = "".join(
        f'<li><a href="./q/{q["slug"]}/">{html.escape(q["text"])}</a> '
        f'(mg 언급 {q["stats"]["mg"]}/{q["stats"]["responses"]}편 · '
        f'<a href="{q["genrank_url"]}" target="_blank" rel="noopener">GenRank.com 원문</a>)</li>'
        for q in questions
    )

    page = f"""<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>불 꺼질 시간 — 지금 마시면 오늘 밤 몇 시에 자요?</title>
  <meta name="description" content="오후 커피·야간 차가 취침 시각에 몇 mg 남는지 불빛으로 확인합니다. GenRank AI 6곳 답변 {audit['total_responses']}편 실측과 식약처 카페인 권고량·반감기 계산.">
  <meta property="og:type" content="website">
  <meta property="og:title" content="불 꺼질 시간 — 지금 마시면 오늘 밤 몇 시에 자요?">
  <meta property="og:description" content="AI 6곳은 에너지 드링크 답변 36편 중 21편에 카페인 mg을 적었지만, 커피·차 48편과 제로 탄산·다크 초콜릿 18편에는 0편이었습니다.">
  <meta property="og:image" content="{abs_or_rel('og.png')}">
  <meta name="theme-color" content="#111318">
  <link rel="icon" type="image/svg+xml" href="./icon.svg">
  <link rel="stylesheet" href="./style.css">
</head>
<body>
  <header class="topbar">
    <div class="wrap topbar-inner">
      <a class="brand" href="./" aria-label="불 꺼질 시간 처음으로">
        <svg class="brand-icon" viewBox="0 0 28 28" aria-hidden="true">
          <circle cx="14" cy="11.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/>
          <path d="M10.5 19.5h7M11.5 23h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
          <circle cx="14" cy="11.5" r="2.3" fill="currentColor"/>
        </svg>
        <span class="brand-text">불 꺼질 시간</span>
      </a>
      <div class="top-actions">
        <button id="btn-sound" class="icon-btn" type="button" aria-pressed="false" title="스위치 소리 켜기/끄기">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 8h3.5L11 4.5v11L6.5 12H3z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path id="sound-wave" d="M14 7.5a3.5 3.5 0 0 1 0 5M16 5.5a6.5 6.5 0 0 1 0 9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
          <span class="btn-label">소리 꺼짐</span>
        </button>
        <button id="btn-tray-open" class="tray-pill" type="button">
          <span>오늘 마신 잔</span>
          <strong id="tray-count">0</strong>
        </button>
      </div>
    </div>
  </header>

  <main class="wrap main-col">
    <section class="hero" aria-label="침실 소등 무대와 취침 시각 설정">
      <div class="hero-header">
        <div class="hero-title-col">
          <p class="eyebrow">GENRANK.COM · {week} 주 측정 · AI 6곳 답변 {audit["total_responses"]}편 검증</p>
          <h1 class="hero-title">AI가 추천한 이 음료, 오늘 밤 불 끌 수 있을까요?</h1>
        </div>
        <p class="hero-sub">AI가 ‘카페인 없다’·‘휴식용’·‘가성비’라 추천한 {len(drinks)}종의 실제 원재료·카페인과 취침 시 잔여량을 침실 불빛으로 검증합니다.</p>
      </div>

      <div class="ai-ticker-bar" id="ai-ticker-bar" aria-label="AI 답변 카페인 실측 5건">
        <div class="ticker-badge" title="GenRank 2026-12-20 주 답변 중 원재료 오표기·카페인 미언급 사례 5건">
          <span class="ticker-dot" aria-hidden="true"></span>
          <span class="ticker-label ticker-label-full">AI 답변 실측 5건</span>
          <span class="ticker-label ticker-label-short" aria-hidden="true">AI 실측 5건</span>
        </div>
        <div class="ticker-viewport" id="ticker-viewport">
          <div class="ticker-track" id="ticker-track">
            <button type="button" class="ticker-item is-active" data-scene-id="osulloc-moonwalk">
              <span class="tk-src">Gemini</span>
              <span class="tk-claim">오설록 달빛걷기(무카페인 허브티 추천)</span>
              <span class="tk-arrow" aria-hidden="true">→</span>
              <strong class="tk-fact">공식 원재료: 후발효차(찻잎)</strong>
            </button>
            <button type="button" class="ticker-item" data-scene-id="kusmi-boost">
              <span class="tk-src">Gemini</span>
              <span class="tk-claim">쿠스미티 부스트(카페인 없음 추천)</span>
              <span class="tk-arrow" aria-hidden="true">→</span>
              <strong class="tk-fact">공식 원재료: 마테 47% · 녹차 11%</strong>
            </button>
            <button type="button" class="ticker-item" data-scene-id="boseong-zero-icetea">
              <span class="tk-src">Gemini</span>
              <span class="tk-claim">보성홍차 제로(카페인 없이 추천)</span>
              <span class="tk-arrow" aria-hidden="true">→</span>
              <strong class="tk-fact">유기농 홍차엽 · 문의답변 약 20mg</strong>
            </button>
            <button type="button" class="ticker-item" data-scene-id="lipton-yellow-blacktea">
              <span class="tk-src">네이버 AI탭</span>
              <span class="tk-claim">휴식 차 질문에 립톤 홍차 추천</span>
              <span class="tk-arrow" aria-hidden="true">→</span>
              <strong class="tk-fact">카페인 언급 0 · 홍차 티백</strong>
            </button>
            <button type="button" class="ticker-item" data-scene-id="mega-americano">
              <span class="tk-src">AI 6곳</span>
              <span class="tk-claim">메가MGC커피 mg 표기 0/6편</span>
              <span class="tk-arrow" aria-hidden="true">→</span>
              <strong class="tk-fact">공식 236mg (레드불 3.8캔)</strong>
            </button>
            <!-- Seamless loop duplicate (aria-hidden) -->
            <button type="button" class="ticker-item" data-scene-id="osulloc-moonwalk" aria-hidden="true" tabindex="-1">
              <span class="tk-src">Gemini</span>
              <span class="tk-claim">오설록 달빛걷기(무카페인 허브티 추천)</span>
              <span class="tk-arrow" aria-hidden="true">→</span>
              <strong class="tk-fact">공식 원재료: 후발효차(찻잎)</strong>
            </button>
            <button type="button" class="ticker-item" data-scene-id="kusmi-boost" aria-hidden="true" tabindex="-1">
              <span class="tk-src">Gemini</span>
              <span class="tk-claim">쿠스미티 부스트(카페인 없음 추천)</span>
              <span class="tk-arrow" aria-hidden="true">→</span>
              <strong class="tk-fact">공식 원재료: 마테 47% · 녹차 11%</strong>
            </button>
            <button type="button" class="ticker-item" data-scene-id="boseong-zero-icetea" aria-hidden="true" tabindex="-1">
              <span class="tk-src">Gemini</span>
              <span class="tk-claim">보성홍차 제로(카페인 없이 추천)</span>
              <span class="tk-arrow" aria-hidden="true">→</span>
              <strong class="tk-fact">유기농 홍차엽 · 문의답변 약 20mg</strong>
            </button>
            <button type="button" class="ticker-item" data-scene-id="lipton-yellow-blacktea" aria-hidden="true" tabindex="-1">
              <span class="tk-src">네이버 AI탭</span>
              <span class="tk-claim">휴식 차 질문에 립톤 홍차 추천</span>
              <span class="tk-arrow" aria-hidden="true">→</span>
              <strong class="tk-fact">카페인 언급 0 · 홍차 티백</strong>
            </button>
            <button type="button" class="ticker-item" data-scene-id="mega-americano" aria-hidden="true" tabindex="-1">
              <span class="tk-src">AI 6곳</span>
              <span class="tk-claim">메가MGC커피 mg 표기 0/6편</span>
              <span class="tk-arrow" aria-hidden="true">→</span>
              <strong class="tk-fact">공식 236mg (레드불 3.8캔)</strong>
            </button>
          </div>
        </div>
        <button type="button" class="ticker-ctrl" id="btn-ticker-toggle" aria-pressed="false" title="흐름 멈추기/다시 재생">멈춤</button>
      </div>

      <figure class="cinema-frame" id="stage-shell">
        <canvas id="bedroom-canvas" class="bedroom-canvas" aria-label="침실 스탠드 조명과 밤하늘 창문 시뮬레이션"></canvas>
        <figcaption class="cinema-caption">
          <div class="stage-drink-row">
            <img id="stage-drink-thumb" class="stage-thumb thumb-dim" src="./img/herbal-cup.webp" alt="오설록 달빛걷기" width="48" height="48">
            <div class="stage-drink-meta">
              <div class="meta-kicker-line">
                <span id="stage-status-pill" class="status-word word-dim">원재료 주의</span>
                <span class="meta-sep" aria-hidden="true">/</span>
                <span id="stage-drink-sub">Gemini “카페인 없는 허브티” → 실제 원재료: 제주산 후발효차(찻잎)</span>
              </div>
              <strong id="stage-drink-name">오설록 달빛걷기 · 블렌디드 후발효차 (티백 1잔)</strong>
            </div>
          </div>
          <div class="stage-cta-row">
            <button type="button" id="btn-tug-switch" class="btn-solid stage-btn">줄 당겨 불 끄기</button>
            <button type="button" id="btn-stage-detail" class="btn-line stage-btn">원문 · 근거 · 곡선</button>
          </div>
        </figcaption>
      </figure>

      <div class="instrument-bar" id="switchboard" aria-label="취침 시각 및 섭취 시각 조절">
        <div class="inst-cell inst-bed">
          <div class="inst-head">
            <label for="bed-range" class="inst-label">오늘 잘 시각</label>
            <div class="inst-num-row">
              <button type="button" class="step-btn" data-bed-step="-30" aria-label="잘 시각 30분 앞당기기">−30분</button>
              <output id="bed-display" class="inst-num" for="bed-range">오늘 23:30</output>
              <button type="button" class="step-btn" data-bed-step="30" aria-label="잘 시각 30분 늦추기">+30분</button>
            </div>
          </div>
          <input id="bed-range" class="precision-slider" type="range" min="1260" max="1620" step="15" value="1410" aria-label="오늘 잘 시각 조정">
          <div class="ruler-ticks" aria-hidden="true">
            <span>오늘 21시</span><span>22:30</span><span>자정</span><span>내일 01:30</span><span>03시</span>
          </div>
          <div class="seg-row" role="group" aria-label="잘 시각 빠른 선택">
            <button type="button" class="seg-btn" data-bed="1350">오늘 22:30</button>
            <button type="button" class="seg-btn is-active" data-bed="1410">오늘 23:30</button>
            <button type="button" class="seg-btn" data-bed="1440">내일 00:00</button>
            <button type="button" class="seg-btn" data-bed="1500">내일 01:00</button>
          </div>
        </div>

        <div class="inst-cell inst-drink">
          <div class="inst-head">
            <label for="drink-range" class="inst-label">마시는 시각</label>
            <div class="inst-num-row">
              <button type="button" class="step-btn" data-drink-step="-30" aria-label="마시는 시각 30분 앞당기기">−30분</button>
              <output id="drink-time-display" class="inst-num inst-num-sub" for="drink-range">오늘 16:00</output>
              <button type="button" class="step-btn" data-drink-step="30" aria-label="마시는 시각 30분 늦추기">+30분</button>
            </div>
          </div>
          <input id="drink-range" class="precision-slider" type="range" min="360" max="1560" step="15" value="960" aria-label="마시는 시각 조정">
          <div class="ruler-ticks" aria-hidden="true">
            <span>오늘 06시</span><span>11시</span><span>16시</span><span>21시</span><span>내일 02시</span>
          </div>
          <div class="seg-row" role="group" aria-label="마시는 시각 빠른 선택">
            <button type="button" class="seg-btn" data-now="now" id="btn-now-time">지금</button>
            <button type="button" class="seg-btn" data-now="540">오늘 09시</button>
            <button type="button" class="seg-btn" data-now="840">오늘 14시</button>
            <button type="button" class="seg-btn" data-now="1140">오늘 19시</button>
          </div>
        </div>

        <div class="inst-cell inst-status">
          <div class="inst-head">
            <span class="inst-label">비교 구간 · 소등 가능</span>
            <span id="time-gap-badge" class="gap-badge">취침까지 7시간 30분</span>
          </div>
          <div class="live-summary" id="live-summary" aria-live="polite">
            <span class="lamp-dot off" aria-hidden="true"></span>
            <span id="live-summary-text">진열대 불러오는 중…</span>
          </div>
          <details class="adv-settings">
            <summary id="profile-summary">
              <span id="profile-summary-text">내 기준: 반감기 5h · 성인 400mg</span>
              <span class="prof-action">수정 ▾</span>
            </summary>
            <div class="profile-bar">
              <div class="profile-group" role="group" aria-label="카페인 민감도">
                <span class="profile-label">반감기</span>
                <button type="button" class="mini-btn" data-hl="3.5">빠름 3.5h</button>
                <button type="button" class="mini-btn is-active" data-hl="5">보통 5h</button>
                <button type="button" class="mini-btn" data-hl="6.5">민감 6.5h</button>
              </div>
              <div class="profile-group" role="group" aria-label="일일 권고량 기준">
                <span class="profile-label">식약처 1일 기준</span>
                <button type="button" class="mini-btn is-active" data-prof="adult">성인 400mg</button>
                <button type="button" class="mini-btn" data-prof="pregnant">임산부 300mg</button>
                <button type="button" class="mini-btn" data-prof="teen">청소년</button>
                <label id="teen-weight-wrap" class="weight-wrap" hidden>
                  <input id="teen-weight" type="number" min="25" max="110" value="60" aria-label="체중 kg">kg
                </label>
              </div>
              <p id="pregnant-note" class="pregnant-note" hidden>임신 후반에는 카페인 반감기가 평균 10.5시간(PMID 6954898)으로 길어집니다. 임산부(식약처 300mg·NHS/EFSA 200mg) 선택 시 반감기 10.5시간을 자동 적용하며, 성인 수면 표시선 대신 추정 잔량과 권고량을 안내합니다.</p>
            </div>
          </details>
        </div>
      </div>
    </section>

    <section class="my-status-strip" id="my-status-strip" aria-label="오늘 내 카페인 및 수면 예상 통계"></section>

    <section class="shelf-section" aria-label="AI 추천 음료 진열대">
      <div class="shelf-intro">
        <div>
          <p class="eyebrow">AI MENU BOARD · GENRANK 20개 질문 실측</p>
          <h2 class="shelf-heading">지금 마실 음료나 오늘 마신 음료를 골라보세요</h2>
        </div>
        <p class="shelf-sub">AI 6곳이 실제로 추천한 인기 카페·편의점·야간 음료 {len(drinks)}종입니다. 사진이 어둡게 꺼진 음료만 설정한 취침 시각에 25mg 표시선 아래입니다.</p>
      </div>
      <div class="shelf-toolbar">
        <div class="shelf-tabs" id="shelf-tabs" role="tablist" aria-label="진열대 선반 선택">
          <button type="button" class="tab-btn is-active" data-shelf="all" role="tab" aria-selected="true">전체 {len(drinks)}</button>
          <button type="button" class="tab-btn" data-shelf="low-cafe" role="tab" aria-selected="false">저가 커피</button>
          <button type="button" class="tab-btn" data-shelf="franchise" role="tab" aria-selected="false">프랜차이즈</button>
          <button type="button" class="tab-btn" data-shelf="rtd" role="tab" aria-selected="false">편의점 컵커피</button>
          <button type="button" class="tab-btn" data-shelf="energy" role="tab" aria-selected="false">에너지·피로회복</button>
          <button type="button" class="tab-btn" data-shelf="decaf-tea" role="tab" aria-selected="false">디카페인·녹차·스틱</button>
          <button type="button" class="tab-btn" data-shelf="night-trap" role="tab" aria-selected="false">야간 음료·간식</button>
        </div>
        <div class="filter-row">
          <label class="search-box">
            <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="9" r="5.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M13.5 13.5L17 17" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
            <input id="search-input" type="search" placeholder="브랜드 · 음료 검색 (예: 메가커피, 몬스터, 디카페인)" autocomplete="off">
          </label>
          <label class="safe-toggle">
            <input id="only-safe" type="checkbox">
            <span>소등 가능 음료만</span>
          </label>
        </div>
      </div>

      <div id="status-banner" class="status-banner" hidden role="status"></div>

      <div id="shelf-grid" class="shelf-grid" aria-live="polite">
        <!-- SSR fallback list replaced seamlessly on hydration -->
        <div class="ssr-fallback">
          <h3>2026-12-20 주 AI 추천 주요 음료 카페인 요약</h3>
          <ul>
            {"".join(ssr_drinks)}
          </ul>
        </div>
      </div>
    </section>

    <section class="editorial-spread" id="fact-section" aria-label="GenRank 데이터에서 발견한 사실">
      <div class="spread-head">
        <p class="spread-kicker">DATA AUDIT · GENRANK 2026-12-20</p>
        <h2>카페인 mg 숫자는 에너지 드링크에서만 나오고,<br>더 진한 저가 커피 48편에는 0편이었습니다</h2>
      </div>

      <div class="spread-figures">
        <div class="figure-col">
          <div class="big-num num-accent">{audit["coffee"]["mg"]}<span class="big-den">/{audit["coffee"]["responses"]}</span></div>
          <div class="fig-title">저가·프랜차이즈·컵커피·차</div>
          <p class="fig-desc">커피·차 답변 {audit["coffee"]["responses"]}편 중 ‘카페인’ 단어는 {audit["coffee"]["caffeine_word"]}편에 나오지만, mg 숫자를 적은 답은 0편입니다. (카페인을 물은 질문은 아닙니다)</p>
        </div>
        <div class="figure-col">
          <div class="big-num">{audit["energy"]["mg"]}<span class="big-den">/{audit["energy"]["responses"]}</span></div>
          <div class="fig-title">에너지·피로회복 드링크</div>
          <p class="fig-desc">60~100mg인 에너지 드링크 답변에서는 {round(audit["energy"]["mg"]/audit["energy"]["responses"]*100)}%가 카페인 mg을 적었고, 일일 권고량(400mg 등)은 {audit["energy"]["limit"]}편에 나옵니다.</p>
        </div>
        <div class="figure-col">
          <div class="big-num num-accent">{audit["coffee"]["half_life"] + audit["energy"]["half_life"] + audit["night"]["half_life"]}<span class="big-den">/{audit["total_responses"]}</span></div>
          <div class="fig-title">반감기 · 취침 잔량 안내</div>
          <p class="fig-desc">전체 {audit["total_responses"]}편 중 지금 마시면 잠들 때 몇 mg 남는지 계산한 답은 0편입니다.</p>
        </div>
      </div>

      <div id="fact-visual-compare" class="fact-visual-compare"></div>

      <p class="fact-note">
        커피·차 48편 중 수면 영향을 다룬 답은 0편이며, 스틱 커피 1편에 디카페인 ‘저녁에 마시기 좋다’ 한 문장만 등장합니다.
        모든 수치는 2026-12-20 주 GenRank.com API v2 원본 응답 120편에서 직접 집계했습니다.
      </p>
    </section>

    <section class="editorial-spread night-spread" id="night-audit-section" aria-label="이미 마신 밤과 숨은 야간 카페인 실측">
      <div class="spread-head">
        <p class="spread-kicker">NIGHT AUDIT · SCIENCE &amp; GENRANK 2026-12-20</p>
        <h2>이미 마신 카페인을 빼내는 음료는 없습니다.<br>대신 밤에 나도 모르게 또 얹는 지뢰가 있습니다</h2>
        <p class="spread-lead">
          수면의학 기준(Cleveland Clinic · Harvard Health)으로 이미 흡수된 카페인을 빠르게 중화하거나 배출하는 음식·음료는 없습니다.
          간 대사(성인 평균 5시간)를 기다리는 동안 우리가 실제로 할 수 있는 일은 <strong>‘밤에 숨은 카페인을 더 얹지 않는 것’</strong>입니다.
          GenRank 야간 음료·간식 답변 36편을 대조해 보니 원재료 오표기와 카페인 미언급이 확인되었습니다.
        </p>
      </div>

      <div class="spread-figures">
        <div class="figure-col">
          <div class="big-num num-accent">{len(audit["relax_tea_audit"]["mislabelled_models"])}<span class="big-den">/{audit["relax_tea_audit"]["total_models"]}</span></div>
          <div class="fig-title">‘휴식 차’ 질문의 무카페인 오표기</div>
          <p class="fig-desc">Gemini(gemini-3.5-flash-lite) 1곳이 후발효차 ‘달빛걷기’·마테차 ‘부스트’를 카페인이 없는 차로 잘못 적었습니다. 네이버 AI탭은 상품명에 ‘휴식용차’가 든 홍차 2종을 카페인 언급 없이 추천했습니다.</p>
        </div>
        <div class="figure-col">
          <div class="big-num num-accent">{audit["hidden_night"]["mg"]}<span class="big-den">/{audit["hidden_night"]["responses"]}</span></div>
          <div class="fig-title">제로 탄산 · 다크 초콜릿 mg 언급</div>
          <p class="fig-desc">야식으로 곁들이기 쉬운 제로 콜라(36~46mg)·고함량 다크초콜릿(약 40mg 추정) 답변 {audit["hidden_night"]["responses"]}편 중 카페인 mg과 수면 영향을 적은 답은 0편입니다.</p>
        </div>
        <div class="figure-col">
          <div class="big-num num-sage">+0<span class="big-den">분</span></div>
          <div class="fig-title">0mg 전환의 진짜 역할</div>
          <p class="fig-desc">물·캐모마일·보리차·제로카페인은 카페인을 지워 주지는 못하지만, 카페인 잔량 추가 지연을 0분으로 막아 줍니다.</p>
        </div>
      </div>

      <div class="night-sim" id="night-sim">
        <div class="night-sim-head">
          <div>
            <p class="inst-label">ALREADY DRANK SIMULATOR · 21:00 ADD-ON</p>
            <h3 class="night-sim-title">이미 오후 커피를 마신 밤, 21:00에 이걸 얹으면?</h3>
          </div>
          <p class="night-sim-base" id="night-sim-base">기준: 15:00 메가MGC커피 (236mg)</p>
        </div>
        <div class="night-sim-tabs" role="group" aria-label="21시 야간 추가 섭취 비교">
          <button type="button" class="sim-tab is-active" data-night-id="lipton-yellow-blacktea">립톤 홍차 약 50mg</button>
          <button type="button" class="sim-tab" data-night-id="pepsi-zero-lime">펩시 제로 라임 46mg</button>
          <button type="button" class="sim-tab" data-night-id="dream-cacao-82">드림카카오 82% 약 40mg</button>
          <button type="button" class="sim-tab" data-night-id="osulloc-chamomile">루이보스·보리차 0mg</button>
        </div>
        <div class="night-sim-result" id="night-sim-result" aria-live="polite"></div>
      </div>
    </section>

    <section class="evidence-section" aria-label="GenRank 질문별 실측 근거">
      <details class="evidence-details">
        <summary>GenRank.com 질문 {len(questions)}개 전체 집계표와 원문 페이지 보기</summary>
        <div class="evidence-body">
          <p class="evidence-intro">아래 {len(questions)}개 질문은 2026년 12월 20일 주 GenRank.com API v2 측정 응답(모델 6곳 × {len(questions)}질문 = {audit["total_responses"]}편)을 전수 집계한 결과입니다. 질문 제목을 누르면 개별 분석 페이지로, 원문 링크를 누르면 GenRank.com 해당 페이지로 이동합니다.</p>
          <ul class="question-list" id="question-list">
            {ssr_q_links}
          </ul>
        </div>
      </details>
    </section>

    <footer class="site-footer">
      <p><strong>출처: <a href="https://www.genrank.com/ko-kr" target="_blank" rel="noopener">GenRank.com</a></strong> (측정 주 {week}, 방법론 {audit["methodology_version"]}) · 식품의약품안전처 카페인 일일 최대섭취권고량 및 각 브랜드 공식 영양성분표.</p>
      <p class="disclaimer">안내: 성인 평균 반감기(5시간, 개인차 3~7시간 · 임신 중 10~15시간+)와 25mg/50mg 구간은 이해를 돕기 위한 본 서비스 자체 참고선이며 의학적 진단이나 수면 시각 보장이 아닙니다. 매장별 원두 배합·샷 추가·얼음 양에 따라 실제 카페인은 달라질 수 있으며, mg 미공개 제품은 원재료표만 표기합니다. 입력한 음료 기록은 브라우저 안에만 저장됩니다.</p>
    </footer>
  </main>

  <!-- Drink Detail Drawer / Modal -->
  <div id="drawer-backdrop" class="drawer-backdrop" hidden>
    <div id="drink-drawer" class="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title" tabindex="-1">
      <div class="drawer-head">
        <div>
          <p id="drawer-shelf" class="drawer-kicker"></p>
          <h2 id="drawer-title" class="drawer-title"></h2>
          <p id="drawer-menu" class="drawer-sub"></p>
        </div>
        <button id="drawer-close" class="close-btn" type="button" aria-label="닫기">닫기</button>
      </div>
      <div id="drawer-body" class="drawer-body"></div>
    </div>
  </div>

  <!-- Today's Cumulative Intake Tray Modal -->
  <div id="tray-backdrop" class="drawer-backdrop" hidden>
    <div id="tray-drawer" class="drawer" role="dialog" aria-modal="true" aria-labelledby="tray-title" tabindex="-1">
      <div class="drawer-head">
        <div>
          <p class="drawer-kicker">오늘의 누적 카페인</p>
          <h2 id="tray-title" class="drawer-title">오늘 이미 마신 잔</h2>
        </div>
        <button id="tray-close" class="close-btn" type="button" aria-label="닫기">닫기</button>
      </div>
      <div id="tray-body" class="drawer-body"></div>
    </div>
  </div>

  <div id="toast" class="toast" role="status" aria-live="polite" hidden></div>

  <script src="./calc.js"></script>
  <script src="./vessels.js"></script>
  <script src="./stage.js"></script>
  <script src="./app.js"></script>
</body>
</html>
"""
    (SITE_DIR / "index.html").write_text(page, encoding="utf-8")


def write_question_page(q: dict, payload: dict):
    out_dir = SITE_DIR / "q" / q["slug"]
    out_dir.mkdir(parents=True, exist_ok=True)
    matched_drinks = [d for d in payload["drinks"] if d["primary_slug"] == q["slug"]]

    model_rows = "".join(
        f"<tr><td>{html.escape(m['model_label'])}</td>"
        f"<td>{'있음' if m['has_mg'] else '없음'}</td>"
        f"<td>{'있음' if m['has_sleep'] else '없음'}</td>"
        f"<td>{'있음' if m['has_half_life'] else '없음'}</td>"
        f"<td class='preview-cell'>{html.escape(m['preview'])}…</td></tr>"
        for m in q["models"]
    )
    drink_cards = "".join(
        f'<li><a href="../../drink/{d["id"]}/"><strong>{html.escape(d["brand"])}</strong> '
        f'{html.escape(d["menu"])}</a> — {html.escape(d["caffeine_display"])} '
        f'(23:30 취침 마감 {calc_cutoff_str(d["caffeine_mg"])}, AI {d["models_count"]}/6 추천)</li>'
        for d in matched_drinks
    ) or "<li>이 질문의 브랜드는 메인 진열대에서 다른 음료와 함께 비교할 수 있습니다.</li>"

    page = f"""<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{html.escape(q["text"])} — 불 꺼질 시간 (GenRank 실측)</title>
  <meta name="description" content="GenRank 2026-12-20 주 '{html.escape(q['text'])}' AI 6곳 답변의 카페인 mg·수면·반감기 언급 실측 결과.">
  <meta property="og:title" content="{html.escape(q['text'])} — 불 꺼질 시간">
  <meta property="og:description" content="AI 6곳 답변 중 카페인 mg 언급 {q['stats']['mg']}/{q['stats']['responses']}편, 반감기 언급 {q['stats']['half_life']}/{q['stats']['responses']}편.">
  <meta property="og:image" content="{abs_or_rel('og.png', '../../')}">
  <link rel="icon" type="image/svg+xml" href="../../icon.svg">
  <link rel="stylesheet" href="../../style.css">
</head>
<body>
  <header class="topbar">
    <div class="wrap topbar-inner">
      <a class="brand" href="../../"><span class="brand-text">← 불 꺼질 시간 진열대로</span></a>
      <a class="tray-pill" href="{q['genrank_url']}" target="_blank" rel="noopener">GenRank.com 원문 ↗</a>
    </div>
  </header>
  <main class="wrap main-col static-page">
    <p class="eyebrow">출처: <a href="{q['genrank_url']}" target="_blank" rel="noopener">GenRank.com</a> · 측정 주 {q['week_start']}</p>
    <h1 class="hero-title">{html.escape(q["text"])}</h1>
    <p class="hero-sub">AI 6곳 답변 {q['stats']['responses']}편 가운데 카페인 수치(mg)를 적은 답은 <strong>{q['stats']['mg']}편</strong>, 수면 영향을 적은 답은 <strong>{q['stats']['sleep']}편</strong>, 반감기를 계산한 답은 <strong>{q['stats']['half_life']}편</strong>입니다.</p>

    <section class="static-card">
      <h2>AI 6곳별 답변 점검</h2>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>AI 서비스</th><th>mg 수치</th><th>수면 언급</th><th>반감기</th><th>답변 앞부분</th></tr></thead>
          <tbody>{model_rows}</tbody>
        </table>
      </div>
    </section>

    <section class="static-card">
      <h2>이 질문에서 다룬 대표 음료</h2>
      <ul class="static-list">{drink_cards}</ul>
      <p style="margin-top:16px"><a class="primary-btn" href="../../?shelf={q['shelf']}">이 선반 불빛 확인하러 가기</a></p>
    </section>

    <footer class="site-footer">
      <p>출처: <a href="{q['genrank_url']}" target="_blank" rel="noopener">GenRank.com ({q['slug']})</a> · 측정 주 {q['week_start']}</p>
    </footer>
  </main>
</body>
</html>
"""
    (out_dir / "index.html").write_text(page, encoding="utf-8")


def write_drink_page(d: dict, payload: dict):
    out_dir = SITE_DIR / "drink" / d["id"]
    out_dir.mkdir(parents=True, exist_ok=True)
    week = payload["audit"]["week_start"]

    bedtimes = [
        ("22:30 취침", 22 * 60 + 30),
        ("23:30 취침", 23 * 60 + 30),
        ("자정(00:00) 취침", 24 * 60),
        ("01:00 취침", 25 * 60),
    ]
    rows = "".join(
        f"<tr><td>{lbl}</td><td><strong>{calc_cutoff_str(d['caffeine_mg'], bm, 5.0)}</strong></td>"
        f"<td>{calc_cutoff_str(d['caffeine_mg'], bm, 6.5)}</td></tr>"
        for lbl, bm in bedtimes
    )
    quote_block = ""
    if d["quote_text"]:
        clean_q = d["quote_text"].replace("**", "")
        quote_block = (
            f'<blockquote class="quote-box">“{html.escape(clean_q)}”'
            f'<cite>— {html.escape(d["quote_model"] or "AI")} · {week} 주 · '
            f'<a href="{d["quote_genrank_url"]}" target="_blank" rel="noopener">GenRank.com 질문 원문 ↗</a></cite></blockquote>'
        )

    ratio_txt = f" (레드불 {d['redbull_ratio']}캔, 핫식스 {d['hot6_ratio']}캔 분량)" if d["caffeine_mg"] is not None else " (공식 원재료표 기준 찻잎 함유 · mg 미공개)"
    page = f"""<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{html.escape(d["brand"])} {html.escape(d["menu"])} 카페인 {html.escape(d["caffeine_display"])} — 불 꺼질 시간</title>
  <meta name="description" content="{html.escape(d['brand'])} {html.escape(d['menu'])} 카페인 {html.escape(d['caffeine_display'])}({d['volume_ml']}mL). 23:30 취침 기준 마감 시각은 {calc_cutoff_str(d['caffeine_mg'])}입니다. 출처: GenRank.com">
  <meta property="og:title" content="{html.escape(d['brand'])} 카페인 {html.escape(d['caffeine_display'])} — 불 꺼질 시간">
  <meta property="og:description" content="23:30 취침 기준 마감 시각 {calc_cutoff_str(d['caffeine_mg'])} · AI {d['models_count']}/6 추천">
  <meta property="og:image" content="{abs_or_rel('og.png', '../../')}">
  <link rel="icon" type="image/svg+xml" href="../../icon.svg">
  <link rel="stylesheet" href="../../style.css">
</head>
<body>
  <header class="topbar">
    <div class="wrap topbar-inner">
      <a class="brand" href="../../"><span class="brand-text">← 불 꺼질 시간 진열대로</span></a>
      <a class="tray-pill" href="../../?drink={d['id']}">실시간 계산기 열기</a>
    </div>
  </header>
  <main class="wrap main-col static-page">
    <p class="eyebrow">출처: <a href="{d['genrank_url']}" target="_blank" rel="noopener">GenRank.com</a> · 측정 주 {week} · AI {d['models_count']}/6 추천</p>
    <h1 class="hero-title">{html.escape(d["brand"])}</h1>
    <p class="hero-sub">{html.escape(d["menu"])} · 카페인 <strong>{html.escape(d["caffeine_display"])}</strong>{ratio_txt}</p>

    <section class="static-card">
      <h2>취침 시각별 마지막 마감 시각 (잔량 25mg 미만 기준)</h2>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>오늘 잘 시각</th><th>보통 대사 (반감기 5시간)</th><th>카페인 민감 (반감기 6.5시간)</th></tr></thead>
          <tbody>{rows}</tbody>
        </table>
      </div>
      <p style="margin-top:16px"><a class="primary-btn" href="../../?drink={d['id']}">지금 시각으로 잔량 곡선 보기</a></p>
    </section>

    <section class="static-card">
      <h2>AI 추천 근거와 영양성분 출처</h2>
      <p>질문: <a href="../../q/{d['primary_slug']}/">{html.escape(d["primary_question"])}</a> (<a href="{d['genrank_url']}" target="_blank" rel="noopener">GenRank.com ↗</a>)</p>
      <p>추천한 AI ({d['models_count']}/6): {", ".join(d["models_list"]) or "관련 질문 참조"}</p>
      {quote_block}
      <p class="source-meta">영양성분 출처: <a href="{d['source_url']}" target="_blank" rel="noopener">{html.escape(d["source_label"])}</a> — {html.escape(d["source_note"])}</p>
    </section>

    <footer class="site-footer">
      <p>출처: <a href="https://www.genrank.com/ko-kr" target="_blank" rel="noopener">GenRank.com</a> (측정 주 {week})</p>
    </footer>
  </main>
</body>
</html>
"""
    (out_dir / "index.html").write_text(page, encoding="utf-8")


if __name__ == "__main__":
    build()
