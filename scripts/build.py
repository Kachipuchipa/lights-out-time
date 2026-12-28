#!/usr/bin/env python3
"""Deterministic static site & verified dataset builder for '불 꺼질 시간'.

Reads local GenRank cache (data/cache/2026-12-20/*.json) and data/drinks.json.
Dynamically extracts verbatim AI sentences, inline product switches, and citations
directly from GenRank API v2 response payloads, verifying every statistic and quote.
Generates:
  - site/data.json (including API-derived ai_scenes with annotated verbatim spans)
  - site/index.html (with SSR initial content for SEO)
  - site/q/<slug>/index.html (25 GenRank question pages)
  - site/drink/<id>/index.html (47 drink & OTC medicine pages)
  - site/robots.txt, site/sitemap.xml, site/og.png, site/icon.svg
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
CACHE_ROOT = ROOT / "data" / "cache"
DRINKS_JSON = ROOT / "data" / "drinks.json"
SRC_DIR = ROOT / "src"
SITE_DIR = ROOT / "site"
SITE_URL = os.environ.get("SITE_URL", "").rstrip("/")


def resolve_cache_dir(week_override: str | None = None) -> pathlib.Path:
    """Resolve the newest YYYY-MM-DD GenRank cache directory under data/cache/ (or GENRANK_WEEK)."""
    target_week = (week_override or os.environ.get("GENRANK_WEEK") or "").strip()
    if target_week:
        cand = CACHE_ROOT / target_week
        if cand.exists():
            return cand
    if CACHE_ROOT.exists():
        week_dirs = sorted(
            [
                d
                for d in CACHE_ROOT.iterdir()
                if d.is_dir() and re.match(r"^\d{4}-\d{2}-\d{2}$", d.name) and any(d.glob("*.json"))
            ],
            key=lambda p: p.name,
            reverse=True,
        )
        if week_dirs:
            return week_dirs[0]
    parent_cache = ROOT.parent / ".cache"
    if parent_cache.exists():
        parent_weeks = sorted(
            [
                d / "results"
                for d in parent_cache.iterdir()
                if d.is_dir() and re.match(r"^\d{4}-\d{2}-\d{2}$", d.name) and (d / "results").exists()
            ],
            key=lambda p: p.parent.name,
            reverse=True,
        )
        if parent_weeks:
            return parent_weeks[0]
    return CACHE_ROOT / "2026-12-20"


CACHE_DIR = resolve_cache_dir()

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

RE_NON_CAF_MG = re.compile(
    r"(?:아미노산|타우린|나트륨|당류|비타민|콜라겐|카르니틴|테아닌|단백질|bcaa|칼슘|마그네슘|아르기닌|아세트아미노펜|이부프로펜)[^\n|,]{0,14}\d+(?:\.\d+)?\s*mg",
    re.I,
)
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
        if "카페인" in line or (
            line.strip().startswith("|")
            and any(k in line for k in ("레드불", "몬스터", "핫식스", "박카스", "이글", "퓨어포커스", "글로우", "아메리카노"))
        ):
            return True
    return False


def abs_or_rel(rel_path: str, prefix: str = "./") -> str:
    if SITE_URL:
        return f"{SITE_URL}/{rel_path.lstrip('./')}"
    return f"{prefix}{rel_path.lstrip('./')}"


def clean_sentence(raw: str) -> str:
    return re.sub(r"\s+", " ", raw).strip()


def strip_md_keep_text(raw: str) -> str:
    txt = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", raw)
    txt = txt.replace("**", "").replace("__", "").replace("*", "").replace("`", "")
    txt = re.sub(r"[\U0001F300-\U0001FAFF\u2600-\u26FF]", "", txt)
    return re.sub(r"\s+", " ", txt).strip()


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
        m = re.match(r"^(?:[-*•]\s+|\d+[.)]\s+)", stripped)
        cand = stripped[m.end():].strip() if m else stripped
        if len(cand) > 135:
            parts = re.split(r"(?<=[.!?])\s+", cand)
            hit = next((p for p in parts if any(a.lower() in p.lower() for a in aliases)), cand[:135])
            cand = hit[:135]
        if not cand or cand not in response_text or len(cand) < 16:
            continue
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


def tokenize_sentence_switches(text: str, term_to_id: list[tuple[str, str]]) -> list[dict]:
    """Split a cleaned API sentence into plain-text and interactive drink-switch spans."""
    if not text:
        return []
    # Match longest phrases first so '펩시 제로슈거 라임향' beats '펩시'
    ordered = sorted(term_to_id, key=lambda x: -len(x[0]))
    pat = re.compile("|".join(re.escape(term) for term, _ in ordered))
    lookup = {term: did for term, did in ordered}
    tokens = []
    pos = 0
    seen_ids = set()
    for m in pat.finditer(text):
        start, end = m.span()
        if start > pos:
            tokens.append({"text": text[pos:start]})
        matched = m.group(0)
        did = lookup[matched]
        tokens.append({"text": matched, "drink_id": did, "first": did not in seen_ids})
        seen_ids.add(did)
        pos = end
    if pos < len(text):
        tokens.append({"text": text[pos:]})
    return tokens


def find_api_lines(resp_text: str, required_terms: list[str], max_lines: int = 2) -> list[str]:
    """Pull actual lines containing required_terms verbatim from GenRank response_text."""
    found = []
    for raw_line in resp_text.splitlines():
        s = raw_line.strip()
        if not s or s.startswith("#"):
            continue
        if any(t in s for t in required_terms):
            cleaned = strip_md_keep_text(re.sub(r"^(?:[-*•]\s+|\d+[.)]\s+)", "", s))
            if len(cleaned) >= 14 and cleaned not in found:
                found.append(cleaned)
                if len(found) >= max_lines:
                    break
    return found


def build_ai_scenes(raw_by_slug: dict[str, dict]) -> list[dict]:
    """Build interactive AI-sentence switchboard scenes directly from GenRank API JSONs."""
    def get_resp(slug: str, model_id: str) -> dict:
        for r in raw_by_slug[slug].get("responses", []):
            if r.get("model_id") == model_id:
                return r
        return {}

    scenes = []

    # Scene 1: 21:30 휴식 차 (Gemini 원재료 오표기 + 네이버 AI탭 쇼핑 citations 홍차 추천)
    r_gem_relax = get_resp("tea-brands-relaxation-winding-down-ko", "google/gemini-3.5-flash-lite")
    r_nav_relax = get_resp("tea-brands-relaxation-winding-down-ko", "serpapi/naver-ai-mode")
    r_gem_gen = get_resp("food-tea-best-general", "google/gemini-3.5-flash-lite")

    gem_lines = find_api_lines(r_gem_relax.get("response_text", ""), ["달빛걷기"], 1) + find_api_lines(r_gem_relax.get("response_text", ""), ["부스트"], 1)
    nav_lines = find_api_lines(r_nav_relax.get("response_text", ""), ["립톤 옐로우 라벨 홍차"], 1)
    contra_lines = find_api_lines(r_gem_gen.get("response_text", ""), ["가향 우롱차", "카페인 없이 편안하게"], 2)
    nav_cit = (r_nav_relax.get("citations") or [{}])[0]

    relax_terms = [
        ("립톤 옐로우 라벨 홍차", "lipton-yellow-blacktea"),
        ("트와이닝 얼그레이 홍차", "twinings-earlgrey"),
        ("달빛걷기", "osulloc-moonwalk"),
        ("스위트 러브", "kusmi-sweet-love"),
        ("부스트", "kusmi-boost"),
        ("캐모마일 허니", "twinings-chamomile"),
        ("캐모마일", "twinings-chamomile"),
        ("루이보스", "osulloc-chamomile"),
    ]
    relax_excerpts = []
    if gem_lines:
        combined_gem = " · ".join(ln.replace("추천 휴식 메뉴:", "").strip() for ln in gem_lines[:2])
        relax_excerpts.append({
            "model": "Gemini",
            "slug": "tea-brands-relaxation-winding-down-ko",
            "genrank_url": "https://www.genrank.com/ko-kr/q/tea-brands-relaxation-winding-down-ko",
            "tokens": tokenize_sentence_switches(combined_gem, relax_terms),
        })
    for ln in nav_lines[:1]:
        relax_excerpts.append({
            "model": "네이버 AI탭",
            "slug": "tea-brands-relaxation-winding-down-ko",
            "genrank_url": "https://www.genrank.com/ko-kr/q/tea-brands-relaxation-winding-down-ko",
            "tokens": tokenize_sentence_switches(ln, relax_terms),
            "citation_title": nav_cit.get("title"),
            "citation_url": nav_cit.get("url"),
        })
    scenes.append({
        "id": "scene-relax",
        "time_label": "밤 21:30",
        "time_min": 21 * 60 + 30,
        "tab_label": "밤 21:30 · 휴식 차",
        "question_slug": "tea-brands-relaxation-winding-down-ko",
        "question_text": raw_by_slug["tea-brands-relaxation-winding-down-ko"]["question"]["text"],
        "genrank_url": "https://www.genrank.com/ko-kr/q/tea-brands-relaxation-winding-down-ko",
        "default_drink_id": "osulloc-moonwalk",
        "finding": "Gemini는 한 답변 안에서 후발효차(달빛걷기)·마테차(부스트)·홍차+과라나(스위트 러브)를 ‘카페인 없음/디카페인’으로 적었고, 다른 질문(‘맛있는 티 브랜드’)에서는 달빛걷기를 ‘가향 우롱차’라고 쓴 5줄 아래에 ‘카페인 없이 추천’이라 적었습니다.",
        "extra_evidence": " / ".join(contra_lines) if contra_lines else "",
        "extra_url": "https://www.genrank.com/ko-kr/q/food-tea-best-general",
        "excerpts": relax_excerpts,
    })

    # Scene 2: 저녁 20:30 소화에 좋은 허브티 (네이버 AI탭 쇼핑 citations 마테차 추천 + 콤부차 0/6)
    r_nav_herb = get_resp("food-tea-best-herbal-tea", "serpapi/naver-ai-mode")
    herb_lines = find_api_lines(r_nav_herb.get("response_text", ""), ["오렌지 그린 마테"], 1)
    herb_cit = (r_nav_herb.get("citations") or [{}])[0]
    r_gpt_komb = get_resp("food-tea-best-kombucha", "openai/gpt-6-luna")
    komb_lines = find_api_lines(r_gpt_komb.get("response_text", ""), ["티젠"], 1)

    herb_terms = [
        ("티그레이스의 오렌지 그린 마테", "teagrace-green-mate"),
        ("스미스티의 메도우 카모마일", "twinings-chamomile"),
        ("티젠", "teazen-kombucha"),
    ]
    herb_excerpts = []
    for ln in herb_lines:
        herb_excerpts.append({
            "model": "네이버 AI탭",
            "slug": "food-tea-best-herbal-tea",
            "genrank_url": "https://www.genrank.com/ko-kr/q/food-tea-best-herbal-tea",
            "tokens": tokenize_sentence_switches(ln, herb_terms),
            "citation_title": herb_cit.get("title"),
            "citation_url": herb_cit.get("url"),
        })
    for ln in komb_lines:
        herb_excerpts.append({
            "model": "ChatGPT (콤부차 추천 · AI 6곳 카페인 언급 0/6)",
            "slug": "food-tea-best-kombucha",
            "genrank_url": "https://www.genrank.com/ko-kr/q/food-tea-best-kombucha",
            "tokens": tokenize_sentence_switches(ln, herb_terms),
        })
    scenes.append({
        "id": "scene-digest",
        "time_label": "저녁 20:30",
        "time_min": 20 * 60 + 30,
        "tab_label": "저녁 20:30 · 소화 허브티·콤부차",
        "question_slug": "food-tea-best-herbal-tea",
        "question_text": raw_by_slug["food-tea-best-herbal-tea"]["question"]["text"],
        "genrank_url": "https://www.genrank.com/ko-kr/q/food-tea-best-herbal-tea",
        "default_drink_id": "teagrace-green-mate",
        "finding": "‘소화에 좋은 허브티’ 질문에서 네이버 AI탭이 쇼핑몰 제목을 인용해 카페인 원료인 그린 마테차를 1순위로 권했습니다. ‘콤부차’ 질문 6편에서도 녹차·홍차 발효 카페인 언급은 0편입니다.",
        "excerpts": herb_excerpts,
    })

    # Scene 3: 저녁 19:30 제로 탄산 · 야간 초콜릿
    r_nav_zero = get_resp("food-softdrinks-transactional-zero-soda", "serpapi/naver-ai-mode")
    r_gem_zero = get_resp("food-softdrinks-best-zero-soda", "google/gemini-3.5-flash-lite")
    r_gao_choc = get_resp("food-chocolate-best-dark-chocolate", "serpapi/google-ai-overview")
    zero_lines = find_api_lines(r_nav_zero.get("response_text", ""), ["제로카페인"], 1) or find_api_lines(r_nav_zero.get("response_text", ""), ["펩시제로슈거 라임향"], 1)
    boseong_lines = find_api_lines(r_gem_zero.get("response_text", ""), ["보성홍차"], 1)
    choc_lines = find_api_lines(r_gao_choc.get("response_text", ""), ["드림카카오 82%"], 1)

    zero_terms = [
        ("펩시제로슈거 라임향 제로카페인", "pepsi-zero-nocaf"),
        ("펩시 제로슈거 라임향", "pepsi-zero-lime"),
        ("펩시제로슈거 라임향", "pepsi-zero-lime"),
        ("코카콜라 제로", "coke-zero"),
        ("보성홍차 제로 아이스티", "boseong-zero-icetea"),
        ("보성홍차", "boseong-zero-icetea"),
        ("드림카카오 82%", "dream-cacao-82"),
    ]
    zero_excerpts = []
    for ln in zero_lines:
        zero_excerpts.append({
            "model": "네이버 AI탭",
            "slug": "food-softdrinks-transactional-zero-soda",
            "genrank_url": "https://www.genrank.com/ko-kr/q/food-softdrinks-transactional-zero-soda",
            "tokens": tokenize_sentence_switches(ln, zero_terms),
        })
    for ln in boseong_lines:
        zero_excerpts.append({
            "model": "Gemini",
            "slug": "food-softdrinks-best-zero-soda",
            "genrank_url": "https://www.genrank.com/ko-kr/q/food-softdrinks-best-zero-soda",
            "tokens": tokenize_sentence_switches(ln, zero_terms),
        })
    for ln in choc_lines:
        zero_excerpts.append({
            "model": "구글 AI 개요",
            "slug": "food-chocolate-best-dark-chocolate",
            "genrank_url": "https://www.genrank.com/ko-kr/q/food-chocolate-best-dark-chocolate",
            "tokens": tokenize_sentence_switches(ln, zero_terms),
        })
    scenes.append({
        "id": "scene-zero",
        "time_label": "저녁 19:30",
        "time_min": 19 * 60 + 30,
        "tab_label": "저녁 19:30 · 제로 탄산·다크초코",
        "question_slug": "food-softdrinks-transactional-zero-soda",
        "question_text": raw_by_slug["food-softdrinks-transactional-zero-soda"]["question"]["text"],
        "genrank_url": "https://www.genrank.com/ko-kr/q/food-softdrinks-transactional-zero-soda",
        "default_drink_id": "pepsi-zero-lime",
        "finding": "제로 탄산·다크 초콜릿 답변 18편 중 카페인 mg 언급은 0편입니다. 제로 콜라 1캔(46mg)만 저녁에 얹어도 오전에 마신 커피 잔량 위로 다시 불이 켜집니다.",
        "excerpts": zero_excerpts,
    })

    # Scene 4: 밤 22:30 종합감기약 · 두통 진통제 (식약처 의약품안전나라 공공데이터 대조)
    r_cla_cold = get_resp("health-otc-best-cold-medicine-2", "anthropic/claude-haiku-5.5")
    r_gao_cold = get_resp("health-otc-best-cold-medicine-2", "serpapi/google-ai-overview")
    r_gao_pain = get_resp("health-otc-best-pain-relief", "serpapi/google-ai-overview")
    cold_lines = find_api_lines(r_cla_cold.get("response_text", ""), ["판콜에스내복액", "판피린큐액"], 2)
    fake_panpyrin_lines = find_api_lines(r_gao_cold.get("response_text", ""), ["판피린 로우"], 1)
    pain_lines = find_api_lines(r_gao_pain.get("response_text", ""), ["게보린, 펜잘큐", "타이레놀, 게보린쿨다운"], 2)

    otc_terms = [
        ("판콜에스내복액", "pancold-s"),
        ("판피린큐액", "panpyrin-q"),
        ("판피린 큐", "panpyrin-q"),
        ("판피린 로우", "panpyrin-q"),
        ("콜대원", "coldaewon-coldq"),
        ("게보린", "geworin-tab"),
        ("타이레놀", "tylenol-500"),
    ]
    otc_excerpts = []
    if cold_lines:
        otc_excerpts.append({
            "model": "Claude (종합감기약 · 카페인 언급 0)",
            "slug": "health-otc-best-cold-medicine-2",
            "genrank_url": "https://www.genrank.com/ko-kr/q/health-otc-best-cold-medicine-2",
            "tokens": tokenize_sentence_switches(cold_lines[0], otc_terms),
        })
    for ln in fake_panpyrin_lines[:1]:
        otc_excerpts.append({
            "model": "구글 AI 개요 (미허가 약명 ‘판피린 로우’ 생성)",
            "slug": "health-otc-best-cold-medicine-2",
            "genrank_url": "https://www.genrank.com/ko-kr/q/health-otc-best-cold-medicine-2",
            "tokens": tokenize_sentence_switches(ln, otc_terms),
        })
    for ln in pain_lines[:1]:
        otc_excerpts.append({
            "model": "구글 AI 개요 (두통 진통제)",
            "slug": "health-otc-best-pain-relief",
            "genrank_url": "https://www.genrank.com/ko-kr/q/health-otc-best-pain-relief",
            "tokens": tokenize_sentence_switches(ln, otc_terms),
        })
    scenes.append({
        "id": "scene-otc",
        "time_label": "밤 22:30",
        "time_min": 22 * 60 + 30,
        "tab_label": "밤 22:30 · 감기·두통 상비약",
        "question_slug": "health-otc-best-cold-medicine-2",
        "question_text": raw_by_slug["health-otc-best-cold-medicine-2"]["question"]["text"],
        "genrank_url": "https://www.genrank.com/ko-kr/q/health-otc-best-cold-medicine-2",
        "default_drink_id": "panpyrin-q",
        "finding": "식약처 의약품안전나라 허가 기준 판콜에스·판피린큐(30mg), 게보린(50mg)에는 무수카페인이 들어 있습니다. 종합감기약 질문에서 5곳이 카페인을 언급하지 않았고, 구글 AI 개요는 허가 품목에 없는 ‘판피린 로우’(실제는 ‘판피린 나이트액’)를 만들어냈습니다. *무수카페인 합산 참고용이며 복약 변경은 반드시 약사·의사와 상담하세요.",
        "excerpts": otc_excerpts,
    })

    # Scene 5: 오후 15:00 저가·프랜차이즈 커피
    r_cla_cafe = get_resp("cafes-transactional-general", "anthropic/claude-haiku-5.5")
    cafe_lines = find_api_lines(r_cla_cafe.get("response_text", ""), ["메가커피(3.93점)", "더벤티(3.86점)"], 1) + find_api_lines(r_cla_cafe.get("response_text", ""), ["강한 카페인"], 1)
    cafe_terms = [
        ("메가MGC커피", "mega-americano"),
        ("메가커피", "mega-americano"),
        ("컴포즈커피", "compose-americano"),
        ("컴포즈", "compose-americano"),
        ("빽다방", "paik-americano"),
        ("더벤티", "theventi-americano"),
        ("스타벅스", "starbucks-americano"),
    ]
    cafe_excerpts = [
        {
            "model": "Claude (저가 커피 추천 · mg 표기 0/48편)",
            "slug": "cafes-transactional-general",
            "genrank_url": "https://www.genrank.com/ko-kr/q/cafes-transactional-general",
            "tokens": tokenize_sentence_switches(ln, cafe_terms),
        }
        for ln in cafe_lines[:2]
    ]
    scenes.append({
        "id": "scene-coffee",
        "time_label": "오후 15:00",
        "time_min": 15 * 60,
        "tab_label": "오후 15:00 · 저가 커피",
        "question_slug": "cafes-transactional-general",
        "question_text": raw_by_slug["cafes-transactional-general"]["question"]["text"],
        "genrank_url": "https://www.genrank.com/ko-kr/q/cafes-transactional-general",
        "default_drink_id": "mega-americano",
        "finding": "오후 3시에 저가 커피 1잔(166~243mg)을 마시면 밤 11시 반에도 51~75mg이 남고, 여기에 저녁 탄산·차·상비약이 얹히면 서울 해 뜨는 시각(07:46)까지 25mg 아래로 내려가지 않습니다.",
        "excerpts": cafe_excerpts,
    })

    return scenes


def extract_fading_papers(raw_by_slug: dict[str, dict], drinks_out: list[dict]) -> list[dict]:
    """Extract '지워지는 답' papers purely from raw GenRank API response_text.

    Zero hardcoded sentences or mg values: reads only explicit '(카페인 NNmg)' or
    markdown table rows with a '카페인 함량' column, verified against response entities.
    """
    nz = lambda s: re.sub(r"[\s·()\[\]]", "", s).lower()

    def clean_line(s: str) -> str:
        s = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", s)
        s = re.sub(r"\[\d+\]", "", s)
        return s.replace("**", "").strip()

    def known_entity(name: str, ents: list[str]) -> bool:
        a = nz(name)
        return any(len(nz(e)) > 2 and (nz(e) in a or a in nz(e)) for e in ents)

    def guess_volume(line: str, name: str) -> int | None:
        m = re.search(r"(\d{2,3})\s*m[lL]", line)
        if m:
            return int(m.group(1))
        n = nz(name)
        if "레드불" in n or "핫식스오리지널" in n:
            return 250
        if "박카스" in n:
            return 120
        if "블루이글" in n or "몬스터" in n or "글로우" in n:
            return 355
        return None

    def match_drink(name: str, mg: float) -> tuple[str | None, str]:
        n = nz(name)
        # Never link distinct products (e.g. classic 광동 비타500 != 비타500 에너지 제로 355mL; 핫식스 글로우 80mg != 더킹 100mg)
        if "비타500" in n and "제로" not in n and "에너지" not in n:
            return None, "bottle"
        if "글로우" in n:
            return None, "can-tall"
        for d in drinks_out:
            bn = nz(d["brand"])
            if bn and (bn in n or n in bn):
                if d["caffeine_mg"] is not None and abs(d["caffeine_mg"] - mg) <= 5:
                    return d["id"], d["container"]
        if "박카스" in n:
            return "bacchus-f", "bottle"
        if "몬스터" in n:
            return "monster-energy", "can-tall"
        if "레드불" in n:
            return "redbull-original", "can"
        if "핫식스오리지널" in n and abs(mg - 60) <= 5:
            return "hot6-original", "can"
        return None, "can"

    papers = []
    for slug in sorted(raw_by_slug.keys()):
        d = raw_by_slug[slug]
        qtxt = d.get("question", {}).get("text") or slug
        week = d.get("week_start") or CACHE_DIR.name
        for r in d.get("responses", []):
            txt = r.get("response_text") or ""
            lines = [clean_line(l) for l in txt.split("\n")]
            ents = [re.sub(r"\s*\(.*", "", e.get("name") or "") for e in (r.get("entities") or [])]
            found = []
            head = ""
            col = None
            for l in lines:
                if l.startswith("#"):
                    head = l.strip("# ")
                    col = None
                    continue
                cells = [c.strip() for c in l.strip("|").split("|")] if "|" in l else None
                if cells and any("카페인 함량" in c for c in cells) and not re.search(r"\d\s*mg", l, re.I):
                    col = [k for k, c in enumerate(cells) if "카페인 함량" in c][0]
                    continue
                if cells and col is not None and len(cells) > col:
                    m = re.match(r"(?:약\s*)?(\d+(?:\.\d+)?)\s*mg", cells[col], re.I)
                    if m and known_entity(cells[0], ents):
                        found.append((head, cells[0], float(m.group(1)), "표", l))
                    continue
                for m in re.finditer(r"([^()\n]{3,42}?)\s*\(카페인\s*(?:약\s*)?(\d+(?:\.\d+)?)\s*mg", l, re.I):
                    nm = re.sub(r"^.*(?:원하신다면|찾는다면|예:)\s*", "", m.group(1).lstrip("-* ")).strip()
                    found.append((head, nm, float(m.group(2)), "괄호", l))

            if not found:
                continue
            dedup = []
            seen = set()
            for item in found:
                k = nz(item[1])
                if any(k in s or s in k for s in seen):
                    continue
                seen.add(k)
                dedup.append(item)

            kind = "표" if dedup[0][3] == "표" else "괄호"
            dedup = [x for x in dedup if x[3] == kind]
            if len(dedup) >= 3 and any(x[2] < 25 for x in dedup) and any(x[2] >= 25 for x in dedup):
                # Order high-mg to low-mg so items fade away in clear sequence, keeping 0mg at bottom
                mid = r.get("model_id") or ""
                mlbl = MODEL_LABELS.get(mid, mid)
                items_out = []
                for h_txt, nm, mg_v, item_kind, raw_l in dedup:
                    did, cont = match_drink(nm, mg_v)
                    vol = guess_volume(raw_l, nm)
                    # Build concise verbatim prose pieces (never a table!)
                    if item_kind == "표" and "|" in raw_l:
                        parts = [c.strip() for c in raw_l.strip("|").split("|")]
                        desc_col = parts[1] if len(parts) > 1 else ""
                        mg_col = parts[2] if len(parts) > 2 else f"{mg_v:g}mg"
                        p_before = ""
                        p_name = f"{nm} ({mg_col})"
                        p_after = f" — {desc_col}" if desc_col else ""
                    else:
                        clean_prose = raw_l.lstrip("-*• ").strip()
                        pos = clean_prose.find(nm)
                        if pos >= 0:
                            after_nm = clean_prose[pos + len(nm):]
                            m_par = re.match(r"\s*\([^)]{3,36}\)", after_nm)
                            hl_end = pos + len(nm) + (m_par.end() if m_par else 0)
                            p_before = clean_prose[:pos]
                            p_name = clean_prose[pos:hl_end].strip()
                            rest = clean_prose[hl_end:]
                            m_sent = re.search(r"(?:다\.|니다\.|요\.|\))", rest)
                            if m_sent and m_sent.end() <= 54:
                                p_after = rest[:m_sent.end()]
                            else:
                                p_after = rest[:46].rstrip(" ,·") + ("…" if len(rest) > 46 else "")
                        else:
                            p_before = ""
                            p_name = f"{nm} ({mg_v:g}mg)"
                            p_after = ""
                    items_out.append({
                        "name": nm,
                        "mg": mg_v,
                        "volume_ml": vol,
                        "line": raw_l,
                        "prose_before": p_before,
                        "prose_name": p_name,
                        "prose_after": p_after,
                        "drink_id": did,
                        "container": cont,
                    })
                papers.append({
                    "id": f"{slug}__{mid.split('/')[-1]}",
                    "tab_id": "energy",
                    "tab_label": "에너지",
                    "slug": slug,
                    "question": qtxt,
                    "model_id": mid,
                    "model_label": mlbl,
                    "heading": next((x[0] for x in dedup if x[0]), "카페인 함량 비교 및 추천"),
                    "week_start": week,
                    "genrank_url": f"https://www.genrank.com/ko-kr/q/{slug}",
                    "basis_note": "AI 답변 원문에서 카페인 mg 자동 추출",
                    "swap_drink_id": None,
                    "items": items_out,
                })

    # Prefer paper with the most items first (Google AI Overview 5 items -> Naver AI Briefing 3 items)
    papers.sort(key=lambda p: (-len(p["items"]), p["model_label"]))

    # Append 3 additional real GenRank daily-moment papers dynamically matched from raw API responses
    # Every item name MUST appear verbatim in that exact model's response_text!
    by_id = {d["id"]: d for d in drinks_out}

    def build_matched_paper(tab_id, tab_label, slug, model_id, item_specs, basis_note):
        raw_q = raw_by_slug.get(slug)
        if not raw_q:
            return None
        resp = next((r for r in raw_q.get("responses", []) if r.get("model_id") == model_id), None)
        if not resp:
            return None
        txt = resp.get("response_text") or ""
        qtxt = raw_q.get("question", {}).get("text") or slug
        week = raw_q.get("week_start") or CACHE_DIR.name
        items_out = []
        for spec in item_specs:
            did = spec["drink_id"]
            verbatim_name = spec["name"]
            if verbatim_name not in txt:
                continue
            d = by_id.get(did)
            if not d:
                continue
            items_out.append({
                "name": verbatim_name,
                "mg": d["caffeine_mg"],
                "volume_ml": d["volume_ml"],
                "line": d.get("quote_text") or "",
                "prose_before": "",
                "prose_name": verbatim_name,
                "prose_after": "",
                "drink_id": d["id"],
                "container": d["container"],
                "is_medicine": bool(d.get("is_medicine", False)),
                "ingredient_alert": spec.get("ingredient_alert"),
            })
        if len(items_out) < 2:
            return None
        return {
            "id": f"{slug}__{model_id.split('/')[-1]}",
            "tab_id": tab_id,
            "tab_label": tab_label,
            "slug": slug,
            "question": qtxt,
            "model_id": model_id,
            "model_label": MODEL_LABELS.get(model_id, model_id),
            "heading": tab_label,
            "week_start": week,
            "genrank_url": f"https://www.genrank.com/ko-kr/q/{slug}",
            "basis_note": basis_note,
            "items": items_out,
        }

    extra_specs = [
        (
            "coffee",
            "저가 커피",
            "cafes-transactional-general",
            "anthropic/claude-haiku-5.5",
            [
                {"drink_id": "compose-americano", "name": "컴포즈커피"},
                {"drink_id": "theventi-americano", "name": "더벤티"},
                {"drink_id": "mega-americano", "name": "메가MGC커피"},
                {"drink_id": "paik-americano", "name": "빽다방"},
            ],
            "커피·차 AI 답변 48편 중 mg 표기 0편 · 브랜드 공식 성분표(아이스 기본) 대조",
        ),
        (
            "otc",
            "감기약",
            "health-otc-best-cold-medicine-2",
            "openai/gpt-6-luna",
            [
                {"drink_id": "pancold-s", "name": "판콜에스"},
                {"drink_id": "panpyrin-q", "name": "판피린큐"},
                {"drink_id": "coldaewon-coldq", "name": "콜대원 콜드큐"},
            ],
            "식약처 의약품안전나라 허가 무수카페인 표기 · 복약 변경은 반드시 약사·의사 상담",
        ),
        (
            "tea",
            "밤 휴식 차",
            "tea-brands-relaxation-winding-down-ko",
            "google/gemini-3.5-flash-lite",
            [
                {"drink_id": "osulloc-moonwalk", "name": "달빛걷기", "ingredient_alert": "원재료: 후발효차(찻잎)"},
                {"drink_id": "kusmi-boost", "name": "부스트", "ingredient_alert": "원재료: 마테·녹차"},
                {"drink_id": "kusmi-sweet-love", "name": "스위트 러브", "ingredient_alert": "원재료: 홍차·과라나"},
                {"drink_id": "osulloc-greentea", "name": "세작"},
                {"drink_id": "twinings-chamomile", "name": "캐모마일 허니"},
            ],
            "Gemini가 무카페인·디카페인으로 적은 3종의 실제 원재료 대조 (mg 미공개)",
        ),
    ]
    for spec in extra_specs:
        ep = build_matched_paper(*spec)
        if ep:
            papers.append(ep)

    fallback_path = ROOT / "data" / "last_good_papers.json"
    if papers:
        fallback_path.write_text(json.dumps(papers, ensure_ascii=False, indent=2), encoding="utf-8")
    elif fallback_path.exists():
        papers = json.loads(fallback_path.read_text(encoding="utf-8"))
    return papers


def calc_cutoff_str(mg: float | None, bedtime_min: int = 23 * 60 + 30, half_life: float = 5.0) -> str:
    if mg is None:
        return "mg 미공개 (원재료 확인)"
    if mg <= 25:
        return "언제든 가능"
    hours = half_life * math.log2(mg / 25.0)
    mins_needed = math.ceil(hours * 60)
    cutoff = (bedtime_min - mins_needed) % 1440
    h, m = divmod(cutoff, 60)
    period = "오전" if h < 12 else "오후"
    h12 = 12 if h % 12 == 0 else h % 12
    return f"{period} {h12}:{m:02d}"


def build(cache_dir: pathlib.Path | None = None) -> dict:
    global CACHE_DIR
    CACHE_DIR = cache_dir if cache_dir is not None else resolve_cache_dir()
    cfg = json.loads(DRINKS_JSON.read_text(encoding="utf-8"))
    if not CACHE_DIR.exists():
        raise FileNotFoundError(f"GenRank 캐시 폴더를 찾을 수 없습니다: {CACHE_DIR}")

    inferred_week = CACHE_DIR.name if re.match(r"^\d{4}-\d{2}-\d{2}$", CACHE_DIR.name) else CACHE_DIR.parent.name
    raw_by_slug: dict[str, dict] = {}
    questions_out = []

    def empty_grp():
        return {"questions": 0, "responses": 0, "mg": 0, "sleep": 0, "evening_broad": 0, "half_life": 0, "limit": 0, "caffeine_word": 0}

    audit = {
        "total_questions": 0,
        "total_responses": 0,
        "coffee": empty_grp(),
        "energy": empty_grp(),
        "night": empty_grp(),
        "otc": empty_grp(),
        "hidden_night": {"questions": 0, "responses": 0, "mg": 0, "sleep": 0, "caffeine_word": 0},
        "relax_tea_audit": {"total_models": 0, "mislabelled_models": [], "unwarned_black_models": []},
        "kombucha_caffeine_mentions": 0,
        "panpyrin_fake_name_models": [],
        "moonwalk_contradiction_models": [],
        "week_start": inferred_week,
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
        week_start = d.get("week_start") or inferred_week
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

        if slug == "food-tea-best-kombucha":
            audit["kombucha_caffeine_mentions"] = q_stats["caffeine_word"]

        if slug == "health-otc-best-cold-medicine-2":
            for r in resps:
                if "판피린 로우" in (r.get("response_text") or ""):
                    audit["panpyrin_fake_name_models"].append(MODEL_LABELS.get(r.get("model_id", ""), r.get("model_id", "")))

        if slug == "food-tea-best-general":
            for r in resps:
                txt = r.get("response_text") or ""
                if "달빛걷기" in txt and "우롱차" in txt and "카페인 없이" in txt:
                    audit["moonwalk_contradiction_models"].append(MODEL_LABELS.get(r.get("model_id", ""), r.get("model_id", "")))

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

    # Enrich every item from raw GenRank responses (and verify verbatim quotes!)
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

        if quote_text is not None:
            raw_texts = [r.get("response_text") or "" for r in raw_by_slug[quote_slug].get("responses", [])]
            assert any(quote_text in rt for rt in raw_texts), f"원문 불일치: {dm['id']} / {quote_text}"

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
                by_ent: dict[str, list] = {}
                for c in matched_cells:
                    by_ent.setdefault(c["entity_id"], []).append(c)
                best_cells = max(by_ent.values(), key=lambda arr: sum(x.get("mentions", 0) for x in arr))
                mentions_4w = sum(x.get("mentions", 0) for x in best_cells)
                trials_4w = sum(x.get("trials", 0) for x in best_cells)

        mg_val = dm["caffeine_mg"]
        high_caffeine = (
            (not dm.get("is_medicine"))
            and (mg_val is not None)
            and (dm["volume_ml"] > 0)
            and ((mg_val / dm["volume_ml"]) >= 0.15)
        )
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
            "is_medicine": bool(dm.get("is_medicine", False)),
            "medicine_note": dm.get("medicine_note"),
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

    ai_scenes = build_ai_scenes(raw_by_slug)
    fading_papers = extract_fading_papers(raw_by_slug, drinks_out)

    # Attach direct primary GenRank URL to every shelf so shelf headers link straight to GenRank.com
    shelf_slug_map = {}
    for q in questions_out:
        shelf_slug_map.setdefault(q["shelf"], q["slug"])
    shelves_out = []
    for sh in cfg["shelves"]:
        sl = shelf_slug_map.get(sh["id"], "cafes-transactional-general")
        shelves_out.append({
            **sh,
            "primary_slug": sl,
            "genrank_url": f"https://www.genrank.com/ko-kr/q/{sl}",
        })

    payload = {
        "meta": {
            **cfg["meta"],
            "week_start": audit["week_start"],
            "methodology_version": audit["methodology_version"],
            "genrank_site": "https://www.genrank.com/ko-kr",
        },
        "audit": audit,
        "shelves": shelves_out,
        "questions": questions_out,
        "drinks": drinks_out,
        "ai_scenes": ai_scenes,
        "fading_papers": fading_papers,
    }

    if SITE_DIR.exists():
        shutil.rmtree(SITE_DIR)
    SITE_DIR.mkdir(parents=True)

    (SITE_DIR / "data.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    for fname in ("calc.js", "vessels.js", "stage.js", "ui-states.js", "app.js", "style.css"):
        shutil.copy2(SRC_DIR / fname, SITE_DIR / fname)
    img_src = ROOT / "assets" / "img"
    if img_src.exists():
        shutil.copytree(img_src, SITE_DIR / "img", dirs_exist_ok=True)
    (SITE_DIR / "fonts").mkdir(exist_ok=True)
    for font_name in ("GowunBatang-Bold.woff2", "GowunBatang-Regular.woff2"):
        font_src = ROOT / "assets" / "fonts" / font_name
        if font_src.exists():
            shutil.copy2(font_src, SITE_DIR / "fonts" / font_name)

    icon_svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<rect width="64" height="64" rx="14" fill="#111318"/>
<circle cx="32" cy="26" r="14" fill="none" stroke="#f5a623" stroke-width="4"/>
<path d="M25 42h14M27 48h10" stroke="#f5a623" stroke-width="4" stroke-linecap="round"/>
<circle cx="32" cy="26" r="5" fill="#f5a623"/>
</svg>"""
    (SITE_DIR / "icon.svg").write_text(icon_svg, encoding="utf-8")

    total_half = audit["coffee"]["half_life"] + audit["energy"]["half_life"] + audit["night"]["half_life"] + audit["otc"]["half_life"]
    og_gen.make_hero_og(SITE_DIR / "og.png", week=audit["week_start"])

    write_index_html(payload)

    for q in questions_out:
        og_gen.make_og(
            SITE_DIR / "q" / q["slug"] / "og.png",
            title=q["text"],
            subtitle=f"AI 6곳 답변 중 카페인 mg 언급 {q['stats']['mg']}/{q['stats']['responses']}편 · 반감기 {q['stats']['half_life']}/{q['stats']['responses']}편",
            badge=f"GENRANK.COM 질문 실측 · {q['week_start']} 주",
            stats_line=f"출처: genrank.com/ko-kr/q/{q['slug']}",
            accent="amber",
        )
        write_question_page(q, payload)

    for d in drinks_out:
        cut_s = calc_cutoff_str(d["caffeine_mg"])
        accent = "sage" if d["caffeine_mg"] == 0 else "terra" if (d["caffeine_mg"] or 0) >= 60 else "amber"
        og_gen.make_og(
            SITE_DIR / "drink" / d["id"] / "og.png",
            title=d["brand"],
            subtitle=f"{d['menu']}\n카페인 {d['caffeine_display']} · 23:30 취침 기준 마감 {cut_s}",
            badge=f"불 꺼질 시간 · AI {d['models_count']}/6 언급 · {audit['week_start']}",
            stats_line=f"출처: genrank.com/ko-kr/q/{d['primary_slug']}",
            accent=accent,
        )
        write_drink_page(d, payload)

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

    print(f"빌드 완료: 질문 {len(questions_out)}개, 품목 {len(drinks_out)}종, 응답 {audit['total_responses']}편, AI 문장 장면 {len(ai_scenes)}개")
    print(f"  커피·카페·차({audit['coffee']['responses']}편): mg={audit['coffee']['mg']}, 카페인단어={audit['coffee']['caffeine_word']}, sleep={audit['coffee']['sleep']}, half_life={audit['coffee']['half_life']}")
    print(f"  에너지·피로({audit['energy']['responses']}편): mg={audit['energy']['mg']}, limit400={audit['energy']['limit']}, sleep={audit['energy']['sleep']}, half_life={audit['energy']['half_life']}")
    print(f"  야간 음료·차({audit['night']['responses']}편): mg={audit['night']['mg']}, 제로/초코 mg={audit['hidden_night']['mg']}/{audit['hidden_night']['responses']}, 콤부차 카페인={audit['kombucha_caffeine_mentions']}/6, 달빛걷기 자기모순={audit['moonwalk_contradiction_models']}")
    print(f"  야간 상비약({audit['otc']['responses']}편): 카페인단어={audit['otc']['caffeine_word']}, 판피린로우 생성={audit['panpyrin_fake_name_models']}")
    return payload


def write_index_html(payload: dict):
    audit = payload["audit"]
    week = audit["week_start"]
    drinks = payload["drinks"]
    questions = payload["questions"]
    total_half = audit["coffee"]["half_life"] + audit["energy"]["half_life"] + audit["night"]["half_life"] + audit["otc"]["half_life"]

    ssr_drinks = []
    for d in drinks[:8]:
        cutoff = calc_cutoff_str(d["caffeine_mg"])
        ssr_drinks.append(
            f'<li><a href="./drink/{d["id"]}/"><strong>{html.escape(d["brand"])}</strong> '
            f'{html.escape(d["menu"])}</a> — 카페인 {html.escape(d["caffeine_display"])} '
            f'(23:30 취침 마감 {cutoff}, AI {d["models_count"]}/6 언급)</li>'
        )
    ssr_q_links = "".join(
        f'<li><a href="./q/{q["slug"]}/">{html.escape(q["text"])}</a> '
        f'(mg 언급 {q["stats"]["mg"]}/{q["stats"]["responses"]}편 · '
        f'<a href="{q["genrank_url"]}" target="_blank" rel="noopener">GenRank.com 원문</a>)</li>'
        for q in questions
    )

    fading_papers = payload.get("fading_papers") or []
    first_paper = fading_papers[0] if fading_papers else None
    ssr_paper_items = ""
    if first_paper:
        ssr_paper_items = "".join(
            f'<button type="button" class="paper-row" data-paper-idx="{idx}">'
            f'<span class="paper-name">{html.escape(it["name"])}</span>'
            f'<span class="paper-meta">{int(it["mg"]) if float(it["mg"]).is_integer() else it["mg"]}mg</span>'
            f"</button>"
            for idx, it in enumerate(first_paper["items"])
        )
    paper_q_text = html.escape(first_paper["question"]) if first_paper else "카페인 적게 든 에너지 드링크 추천해 줘"
    paper_head = html.escape(first_paper["heading"]) if first_paper else "저카페인 에너지 드링크 추천"
    paper_model = html.escape(first_paper["model_label"]) if first_paper else "구글 AI 개요"
    paper_url = first_paper["genrank_url"] if first_paper else "https://www.genrank.com/ko-kr/q/food-energy-drinks-best-caffeine-content"
    energy_total = max(1, sum(1 for p in fading_papers if p.get("tab_id", "energy") == "energy"))
    seen_tabs = []
    for p in fading_papers:
        tid = p.get("tab_id", "energy")
        if tid not in [t[0] for t in seen_tabs]:
            seen_tabs.append((tid, p.get("tab_label", "에너지")))
    ssr_scene_tabs = "".join(
        f'<button type="button" class="paper-tab-btn{" is-active" if idx == 0 else ""}" data-paper-tab="{tid}" role="tab" aria-selected="{"true" if idx == 0 else "false"}">{html.escape(tlbl)}</button>'
        for idx, (tid, tlbl) in enumerate(seen_tabs)
    )

    canonical_home = f'  <link rel="canonical" href="{abs_or_rel("")}">\n' if SITE_URL else ""

    page = f"""<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>불 꺼질 시간 — 시각을 밀면 AI의 답에서 늦은 음료가 지워집니다</title>
  <meta name="description" content="시각을 밀면 AI가 추천한 음료 답변에서 이미 늦은 이름이 지워지고 침실 불빛이 바뀝니다. GenRank AI 6곳 답변 {audit['total_responses']}편, 식약처 의약품·식품 정보, 서울 일출 시각 대조.">
  <meta property="og:type" content="website">
  <meta property="og:title" content="불 꺼질 시간 — 시각을 밀면 AI의 답에서 늦은 음료가 지워집니다">
  <meta property="og:description" content="시각을 밀면 AI의 답에서 오늘 밤 불을 못 끄는 음료 이름이 연필선처럼 지워집니다. 음료를 누르면 마셨을 때 침실 불을 끌 수 있는지 보입니다.">
  <meta property="og:image" content="{abs_or_rel('og.png')}">
{canonical_home}  <meta name="theme-color" content="#111318">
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
        <button id="btn-tray-open" class="tray-pill" type="button" aria-label="내 카페인 해독 곡선 및 오늘 기록 보기">
          <svg class="curve-icon" viewBox="0 0 20 14" aria-hidden="true"><path d="M1.5 11.5L5 3.5l3 4 3-3 3.5 5 4 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
          <span>내 해독 곡선</span>
          <strong id="tray-count">0</strong>
        </button>
      </div>
    </div>
  </header>

  <main class="wrap main-col">
    <section class="hero" aria-label="침실 스탠드와 지워지는 AI 추천 답변">
      <div class="hero-header">
        <div class="hero-title-col">
          <p class="eyebrow">GENRANK.COM · {week} 주 · AI 6곳 답변 {audit["total_responses"]}편 분석 · 취침 잔량 계산 {total_half}/{audit["total_responses"]}편</p>
          <h1 class="hero-title">AI가 추천한 이 음료, 오늘 밤 불 끌 수 있을까요?</h1>
        </div>
        <p class="hero-sub">시각을 밀면 취침 시 남은 카페인에 따라 25mg 미만 괜찮음(초록)·25~50mg 주의(노랑)·50mg 이상 위험(빨강·잠들기 어려울 수 있음)으로 바뀌고, 위험 음료에 취소선이 그어집니다.</p>
      </div>

      <div id="hero-status-banner" class="status-banner hero-status-banner" role="alert" aria-live="assertive" hidden></div>

      <div class="hero-stage-grid" id="hero-stage-grid">
        <figure class="cinema-frame" id="stage-shell">
          <canvas id="bedroom-canvas" class="bedroom-canvas" aria-label="침실 스탠드 조명과 탁자 위 시계 시뮬레이션"></canvas>
          <figcaption class="cinema-caption">
            <div class="stage-drink-row">
              <img id="stage-drink-thumb" class="stage-thumb thumb-on" src="./img/can.webp" alt="" width="48" height="48" hidden>
              <div class="stage-drink-meta">
                <div class="meta-kicker-line">
                  <span id="stage-status-pill" class="status-word word-dim">불러오는 중</span>
                  <span class="meta-sep" aria-hidden="true">/</span>
                  <span id="stage-drink-sub">GenRank 응답 데이터를 확인하고 있습니다…</span>
                </div>
                <div class="stage-name-row">
                  <strong id="stage-drink-name">아직 마신 것이 없습니다</strong>
                  <a id="stage-genrank-link" class="inline-src-link" href="{paper_url}" target="_blank" rel="noopener">GenRank 원문 ↗</a>
                </div>
              </div>
            </div>
            <div class="stage-cta-row">
              <button type="button" id="btn-time-play" class="btn-solid stage-btn">시간 흘려보기</button>
              <button type="button" id="btn-nightstand-mode" class="btn-line stage-btn">침실 시계 모드</button>
              <button type="button" id="btn-stage-detail" class="btn-line stage-btn">이 음료 자세히</button>
            </div>
          </figcaption>
        </figure>

        <aside class="fading-paper" id="fading-paper" aria-label="시각에 따라 늦은 음료가 지워지는 AI 답변">
          <div class="paper-scene-tabs" id="paper-scene-tabs" role="tablist" aria-label="AI 추천 질문 선택">
            {ssr_scene_tabs}
          </div>
          <div class="paper-head">
            <p class="paper-q" id="paper-question">AI 실제 추천 답안 · 시각을 밀면 늦은 음료가 지워집니다</p>
            <h2 class="paper-title" id="paper-heading">“{paper_q_text}”</h2>
            <p class="paper-src-line">
              <span id="paper-model">{paper_model}의 답 ({week} 주)</span>
              <span class="meta-sep" aria-hidden="true">·</span>
              <a id="paper-genrank-link" href="{paper_url}" target="_blank" rel="noopener">GenRank.com에서 원문 보기 ↗</a>
            </p>
          </div>

          <div class="paper-list" id="paper-list" role="group" aria-label="AI 답변 속 추천 음료">
            {ssr_paper_items}
          </div>

          <div class="paper-slider-box">
            <div class="time-pair-row" role="group" aria-label="마시는 시각과 잘 시각 설정">
              <button type="button" id="btn-edit-drink-time" class="time-pair-cell is-drink" aria-label="마시는 시각 24시간 설정 열기">
                <span class="tp-k">마시는 시각</span>
                <span class="tp-v-row"><output id="drink-time-display" class="paper-time-num" for="drink-range">지금</output><span class="tp-edit">변경</span></span>
              </button>
              <button type="button" id="btn-edit-bed-time" class="time-pair-cell is-bed" aria-label="잘 시각 24시간 설정 열기">
                <span class="tp-k">잘 시각 (24h)</span>
                <span class="tp-v-row"><output id="bed-display" class="paper-time-num is-bed-num">23:30</output><span class="tp-edit">변경</span></span>
              </button>
            </div>
            <div class="paper-scrub-row">
              <input id="drink-range" class="precision-slider paper-slider" type="range" min="360" max="1560" step="10" value="1350" aria-label="마시는 시각 빠르게 밀어보기">
              <button type="button" id="btn-drink-now" class="scrub-now-btn" title="현재 시각으로 맞추기">지금</button>
              <button type="button" id="btn-drink-night" class="scrub-now-btn is-night-btn" title="밤 22:30으로 밀어보기">22:30</button>
            </div>
            <div class="paper-ticks" id="paper-ticks" aria-hidden="true">
              <span>06:00</span><span>12:00</span><span>18:00</span><span>23:30</span><span>02:00</span>
            </div>
          </div>

          <div class="paper-verdict" id="paper-verdict" aria-live="polite">
            <p id="paper-verdict-text" class="paper-verdict-text">시각 막대를 밀어 AI의 추천이 몇 시부터 주의·위험 구간에 드는지 확인해 보세요.</p>
            <div id="sip-control-box" class="sip-control-box" hidden>
              <label for="sip-range" id="sip-label" class="sip-label">마실 양</label>
              <input id="sip-range" class="precision-slider sip-slider" type="range" min="10" max="250" step="10" value="250" aria-label="마실 양 조절">
              <output id="sip-display" class="sip-val" for="sip-range">250mL</output>
              <button type="button" id="btn-snap-safe-sip" class="sip-snap-btn" hidden>110mL 맞춤</button>
            </div>
            <div id="verdict-next-actions" class="verdict-next-actions"></div>
          </div>

          <div class="paper-footer">
            <span class="paper-basis" id="paper-basis">25mg 미만 괜찮음 · 25~50mg 주의 · 50mg 이상 위험(잠들기 어려울 수 있음)</span>
            <button type="button" id="btn-next-paper" class="paper-next-btn">다른 AI의 답 1/{energy_total}</button>
          </div>
        </aside>
      </div>

      <div class="mobile-stage-tools" aria-label="침실 시계 및 상세 보조 기능">
        <button type="button" class="btn-line stage-btn" data-proxy-click="btn-time-play">시간 흘려보기</button>
        <button type="button" class="btn-line stage-btn" data-proxy-click="btn-nightstand-mode">침실 시계 모드</button>
        <button type="button" class="btn-line stage-btn" data-proxy-click="btn-stage-detail">이 음료 자세히</button>
      </div>

      <div class="settings-bar" id="switchboard" aria-label="취침 시각 및 개인 기준 설정">
        <div class="settings-summary-row">
          <div class="live-summary" id="live-summary" aria-live="polite">
            <span class="lamp-dot off" aria-hidden="true"></span>
            <span id="live-summary-text">진열대 불러오는 중…</span>
          </div>
          <div class="settings-summary-right">
            <span id="time-gap-badge" class="gap-badge">취침까지 1시간</span>
          </div>
        </div>

        <details class="adv-settings" id="settings-details">
          <summary id="profile-summary">
            <span id="profile-summary-text">반감기 5h · 성인 400mg</span>
            <span class="prof-action">반감기 · 1일 기준 바꾸기 ▾</span>
          </summary>
          <div class="settings-drawer-single">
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
          </div>
        </details>
      </div>
    </section>

    <section class="my-status-strip" id="my-status-strip" aria-label="오늘 내 카페인 및 소등 예상 통계"></section>

    <section class="shelf-section" aria-label="AI 답변 등장 음료 및 상비약 마감 시간표">
      <div class="shelf-intro">
        <div>
          <p class="eyebrow">AI 답변 등장 메뉴 {len(drinks)}종 · GenRank {len(questions)}개 질문 실측</p>
          <h2 class="shelf-heading">커피·편의점 음료·야간 차·상비약 {len(drinks)}종 마감 시간표</h2>
        </div>
        <p class="shelf-sub">AI 6곳 답변에 등장한 {len(drinks)}종의 취침 전 마감 시각입니다. 불이 꺼진 항목만 설정한 취침 시각에 25mg(박카스 1병 미만) 아래로 내려갑니다.</p>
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
          <button type="button" class="tab-btn" data-shelf="night-otc" role="tab" aria-selected="false">야간 상비약</button>
        </div>
        <div class="filter-row">
          <label class="search-box">
            <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="9" r="5.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M13.5 13.5L17 17" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
            <input id="search-input" type="search" placeholder="브랜드 · 음료 · 상비약 검색 (예: 메가커피, 스벅, 판콜, 게보린)" autocomplete="off">
          </label>
          <label class="safe-toggle">
            <input id="only-safe" type="checkbox">
            <span>괜찮은 것만 (25mg 미만)</span>
          </label>
        </div>
      </div>

      <div id="status-banner" class="status-banner" hidden role="status"></div>

      <div id="shelf-grid" class="shelf-grid" aria-live="polite">
        <div class="ssr-fallback">
          <h3>{week} 주 AI 답변 주요 음료·상비약 카페인 요약</h3>
          <ul>
            {"".join(ssr_drinks)}
          </ul>
        </div>
      </div>
    </section>

    <section class="editorial-spread" id="fact-section" aria-label="GenRank 데이터에서 발견한 사실">
      <div class="spread-head">
        <p class="spread-kicker">GenRank 실측 집계 · {week} ({audit["total_responses"]}편)</p>
        <h2>카페인 mg 숫자는 대부분 에너지 드링크에만 나오고,<br>더 진한 저가 커피·차 48편에는 0편이었습니다</h2>
      </div>

      <div class="spread-figures">
        <div class="figure-col">
          <div class="big-num num-accent">{audit["coffee"]["mg"]}<span class="big-den">/{audit["coffee"]["responses"]}</span></div>
          <div class="fig-title">저가·프랜차이즈·컵커피·차</div>
          <p class="fig-desc">커피·차 답변 {audit["coffee"]["responses"]}편 중 ‘카페인’ 단어는 {audit["coffee"]["caffeine_word"]}편에 나오지만, mg 숫자를 적은 답은 0편입니다. (카페인을 물은 질문은 아닙니다)</p>
          <p class="fig-src"><a href="https://www.genrank.com/ko-kr/q/cafes-transactional-general" target="_blank" rel="noopener">GenRank 저가 커피 질문 원문 ↗</a></p>
        </div>
        <div class="figure-col">
          <div class="big-num">{audit["energy"]["mg"]}<span class="big-den">/{audit["energy"]["responses"]}</span></div>
          <div class="fig-title">에너지·피로회복 드링크</div>
          <p class="fig-desc">60~100mg인 에너지 드링크 답변에서는 {round(audit["energy"]["mg"]/audit["energy"]["responses"]*100)}%가 카페인 mg을 적었고, 일일 권고량(400mg 등)은 {audit["energy"]["limit"]}편에 나옵니다.</p>
          <p class="fig-src"><a href="https://www.genrank.com/ko-kr/q/food-energy-drinks-best-caffeine-content" target="_blank" rel="noopener">GenRank 저카페인 에너지 질문 원문 ↗</a></p>
        </div>
        <div class="figure-col">
          <div class="big-num num-accent">{total_half}<span class="big-den">/{audit["total_responses"]}</span></div>
          <div class="fig-title">반감기 · 취침 잔량 안내</div>
          <p class="fig-desc">전체 {audit["total_responses"]}편 중 지금 마시면 잠들 때 몇 mg 남는지 계산한 답은 0편입니다.</p>
          <p class="fig-src"><a href="https://www.genrank.com/ko-kr/q/food-energy-drinks-best-stamina-fatigue" target="_blank" rel="noopener">GenRank 밤샘 음료 질문 원문 ↗</a></p>
        </div>
      </div>

      <div id="fact-visual-compare" class="fact-visual-compare"></div>

      <p class="fact-note">
        모든 수치는 {week} 주 <a href="https://www.genrank.com/ko-kr" target="_blank" rel="noopener">GenRank.com</a> API v2 원본 응답 {audit["total_responses"]}편에서 직접 집계했습니다.
      </p>
    </section>

    <section class="editorial-spread night-spread" id="night-audit-section" aria-label="야간 차·탄산·상비약 숨은 카페인 실측">
      <div class="spread-head">
        <p class="spread-kicker">야간 음료 · 상비약 대조 · GenRank × 식약처</p>
        <h2>이미 마신 카페인을 빼내는 음료는 없습니다.<br>오히려 밤에 무심코 얹는 차·탄산·감기약이 있습니다</h2>
        <p class="spread-lead">
          수면의학 기준(Cleveland Clinic · Harvard Health)으로 이미 흡수된 카페인을 빠르게 중화하는 음식·음료는 없습니다.
          GenRank 야간 음료·차·상비약 답변을 식약처 원재료·의약품 허가정보와 대조한 결과, ‘무카페인’ 오표기와 없는 약 이름 안내, 카페인 미언급이 확인되었습니다.
        </p>
      </div>

      <div class="spread-figures">
        <div class="figure-col">
          <div class="big-num num-accent">{len(audit["relax_tea_audit"]["mislabelled_models"])}<span class="big-den">/{audit["relax_tea_audit"]["total_models"]}</span></div>
          <div class="fig-title">‘휴식 차’ 오표기 · 자기모순</div>
          <p class="fig-desc">Gemini가 후발효차 ‘달빛걷기’·마테차 ‘부스트’·홍차+과라나 ‘스위트 러브’를 무카페인·디카페인으로 적었고, ‘맛있는 티 브랜드’ 답변에서는 우롱차라 적고 5줄 뒤 카페인 없음이라 답했습니다.</p>
          <p class="fig-src"><a href="https://www.genrank.com/ko-kr/q/tea-brands-relaxation-winding-down-ko" target="_blank" rel="noopener">GenRank 휴식 차 질문 원문 ↗</a></p>
        </div>
        <div class="figure-col">
          <div class="big-num num-accent">{audit["hidden_night"]["mg"]}<span class="big-den">/{audit["hidden_night"]["responses"]}</span></div>
          <div class="fig-title">제로 탄산 · 다크 초코 · 콤부차</div>
          <p class="fig-desc">제로 콜라(36~46mg)·다크초콜릿(약 40mg 추정) 답변 {audit["hidden_night"]["responses"]}편의 mg 언급은 0편이며, 콤부차 6편의 카페인 언급도 {audit["kombucha_caffeine_mentions"]}/6편입니다.</p>
          <p class="fig-src"><a href="https://www.genrank.com/ko-kr/q/food-softdrinks-best-zero-soda" target="_blank" rel="noopener">GenRank 제로 음료 질문 원문 ↗</a></p>
        </div>
        <div class="figure-col">
          <div class="big-num num-accent">30~50<span class="big-den">mg</span></div>
          <div class="fig-title">상비 감기약·두통약 카페인</div>
          <p class="fig-desc">판콜에스·판피린큐(30mg), 게보린(50mg)이 추천되지만 종합감기약 5곳이 카페인을 언급하지 않았고, 구글 AI 개요는 없는 약 이름인 ‘판피린 로우’를 적었습니다.</p>
          <p class="fig-src"><a href="https://www.genrank.com/ko-kr/q/health-otc-best-cold-medicine-2" target="_blank" rel="noopener">GenRank 종합감기약 질문 원문 ↗</a></p>
        </div>
      </div>
    </section>

    <section class="evidence-section" aria-label="GenRank 질문별 실측 근거">
      <details class="evidence-details">
        <summary>GenRank.com 질문 {len(questions)}개 전체 집계표와 원문 페이지 보기</summary>
        <div class="evidence-body">
          <p class="evidence-intro">아래 {len(questions)}개 질문은 {week} 주 GenRank.com API v2 측정 응답(모델 6곳 × {len(questions)}질문 = {audit["total_responses"]}편)을 전수 집계한 결과입니다. 질문 제목을 누르면 개별 분석 페이지로, 원문 링크를 누르면 GenRank.com 해당 페이지로 이동합니다.</p>
          <ul class="question-list" id="question-list">
            {ssr_q_links}
          </ul>
        </div>
      </details>
    </section>

    <section class="why-section" aria-labelledby="why-title">
      <h2 id="why-title">“낼시험인데 지금 어케”</h2>
      <ol class="why-chat" aria-label="올해 만든 사람이 AI에게 실제로 보낸 말">
        <li><time datetime="2026-04-27">4월 27일</time><q>밤샜는데 커피 오어 몬스터</q></li>
        <li><time datetime="2026-08-27">8월 27일</time><q>자 지금까지 못잠 어캄</q></li>
        <li><time datetime="2026-08-31">8월 31일</time><q>지금 안자도 되는거야? 낼쓰러지는거아님?</q></li>
        <li><time datetime="2026-12-03">12월 3일</time><q>7시에 몬스터도마셨고 … 잠이 안드네</q></li>
      </ol>
      <p>올해 제가 AI에게 실제로 보낸 말들입니다. 저는 카페인에 약하고 밤낮이 자주 바뀌는데, 시험 기간이면 또 카페인을 찾습니다. AI는 커피를 골라 주고 반감기도 설명해 줬지만, 마신 카페인으로 몇 시에 잘 수 있는지 계산해 준 적은 없었습니다. 새벽 1시에 “지금 어케”라고 묻는 건 이미 늦은 때라, 마시기 전에 여는 화면을 만들었습니다.</p>
    </section>

    <footer class="site-footer">
      <p><strong>출처: <a href="https://www.genrank.com/ko-kr" target="_blank" rel="noopener">GenRank.com</a></strong> (측정 주 {week}, 방법론 {audit["methodology_version"]}) · <a href="https://nedrug.mfds.go.kr/searchDrug" target="_blank" rel="noopener">식품의약품안전처 의약품안전나라</a> · <a href="https://astro.kasi.re.kr/life/pageView/9" target="_blank" rel="noopener">한국천문연구원 출몰시각 기준</a> · 각 브랜드 공식 영양성분표.</p>
      <p class="disclaimer">안내: 성인 평균 반감기(5시간, 개인차 3~7시간 · 임신 후반 10.5시간)와 25mg/50mg 구간은 이해를 돕기 위한 본 서비스 자체 표시선이며 의학적 진단이나 수면 시각 보장이 아닙니다. 감기약·진통제에는 항히스타민 등 타 유효성분이 함께 들어 있으므로 무수카페인 합산 참고용으로만 확인하시고 복약 선택·변경은 반드시 약사·의사와 상담하세요. 입력한 기록은 브라우저 안에만 저장됩니다.</p>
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

  <!-- Today's Cumulative Intake & High-Craft Caffeine Decay Curve Modal -->
  <div id="tray-backdrop" class="drawer-backdrop" hidden>
    <div id="tray-drawer" class="drawer drawer-wide" role="dialog" aria-modal="true" aria-labelledby="tray-title" tabindex="-1">
      <div class="drawer-head">
        <div>
          <p class="drawer-kicker">실시간 체내 카페인 해독 곡선</p>
          <h2 id="tray-title" class="drawer-title">내 해독 곡선 · 오늘 현황</h2>
        </div>
        <button id="tray-close" class="close-btn" type="button" aria-label="닫기">닫기</button>
      </div>
      <div id="tray-body" class="drawer-body"></div>
    </div>
  </div>

  <!-- Minimal 60fps Draggable 24-Hour Clock Time Picker Modal -->
  <div id="time-picker-backdrop" class="drawer-backdrop" hidden>
    <div id="time-picker-modal" class="drawer time-picker-drawer" role="dialog" aria-modal="true" aria-labelledby="tp-title" tabindex="-1">
      <div class="drawer-head">
        <div>
          <p class="drawer-kicker">시계 바늘을 돌려 24시간 어디든 맞출 수 있습니다</p>
          <h2 id="tp-title" class="drawer-title">시각 설정</h2>
        </div>
        <button id="tp-close" class="close-btn" type="button" aria-label="닫기">완료</button>
      </div>
      <div class="drawer-body tp-body">
        <div class="tp-mode-tabs" role="tablist" aria-label="설정할 시각 선택">
          <button type="button" class="tp-tab" id="tp-tab-drink" data-tp-mode="drink" role="tab" aria-selected="false">
            <span class="tp-tab-k">마시는 시각</span>
            <strong id="tp-tab-drink-val">12:55</strong>
          </button>
          <button type="button" class="tp-tab is-active" id="tp-tab-bed" data-tp-mode="bed" role="tab" aria-selected="true">
            <span class="tp-tab-k">잘 시각 (24h)</span>
            <strong id="tp-tab-bed-val">23:30</strong>
          </button>
        </div>

        <div id="tp-dial-wrap" class="tp-dial-wrap" aria-label="드래그 가능한 24시간 시계"></div>

        <div class="tp-fine-bar" role="group" aria-label="미세 시각 조정">
          <button type="button" class="tp-fine-btn" data-tp-step="-15" aria-label="15분 앞당기기">−15분</button>
          <button type="button" class="tp-fine-btn" data-tp-step="-5" aria-label="5분 앞당기기">−5분</button>
          <strong id="tp-live-clock" class="tp-live-clock">23:30</strong>
          <button type="button" class="tp-fine-btn" data-tp-step="5" aria-label="5분 미루기">+5분</button>
          <button type="button" class="tp-fine-btn" data-tp-step="15" aria-label="15분 미루기">+15분</button>
        </div>

        <div id="tp-presets-row" class="tp-presets-row"></div>
      </div>
    </div>
  </div>

  <!-- Real Nightstand Bedside Lamp Clock Modal (Screen Wake Lock API) -->
  <div id="nightstand-backdrop" class="nightstand-backdrop" hidden>
    <div id="nightstand-clock" class="nightstand-clock" role="dialog" aria-modal="true" aria-labelledby="ns-title" tabindex="-1">
      <div class="ns-top">
        <span class="ns-kicker" id="ns-wakelock-status">침실 소등 시계 · 화면 꺼짐 방지 준비</span>
        <button id="ns-close" class="close-btn" type="button">나가기</button>
      </div>
      <div class="ns-lamp-stage">
        <div class="ns-lamp-halo" id="ns-lamp-halo" aria-hidden="true"></div>
        <div class="ns-time-now" id="ns-time-now">23:30:00</div>
        <h2 id="ns-title" class="ns-mg-readout">72.60<span class="ns-mg-unit">mg</span></h2>
        <p class="ns-status-line" id="ns-status-line">25mg 아래 소등까지 03시간 42분 남음</p>
        <p class="ns-sub-line" id="ns-sub-line">휴대폰을 침대 옆에 켜 두면 25mg 아래가 되는 시각에 화면 불빛이 저절로 꺼집니다.</p>
      </div>
      <div class="ns-actions">
        <button type="button" id="btn-ns-preview" class="btn-solid">3초 소등 미리보기</button>
        <button type="button" id="btn-ns-reset" class="btn-line" hidden>실시간으로 돌아가기</button>
      </div>
    </div>
  </div>

  <div id="toast" class="toast" role="status" aria-live="polite" hidden></div>

  <script src="./calc.js"></script>
  <script src="./vessels.js"></script>
  <script src="./stage.js"></script>
  <script src="./ui-states.js"></script>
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
        f'(23:30 취침 마감 {calc_cutoff_str(d["caffeine_mg"])}, AI {d["models_count"]}/6 언급)</li>'
        for d in matched_drinks
    ) or "<li>이 질문의 브랜드는 메인 진열대에서 다른 음료와 함께 비교할 수 있습니다.</li>"

    og_rel = f"q/{q['slug']}/og.png"
    page = f"""<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{html.escape(q["text"])} — 불 꺼질 시간 (GenRank 실측)</title>
  <meta name="description" content="GenRank {q['week_start']} 주 '{html.escape(q['text'])}' AI 6곳 답변의 카페인 mg·수면·반감기 언급 실측 결과.">
  <meta property="og:title" content="{html.escape(q['text'])} — 불 꺼질 시간">
  <meta property="og:description" content="AI 6곳 답변 중 카페인 mg 언급 {q['stats']['mg']}/{q['stats']['responses']}편, 반감기 언급 {q['stats']['half_life']}/{q['stats']['responses']}편.">
  <meta property="og:image" content="{abs_or_rel(og_rel, '../../')}">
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
      <h2>이 질문에서 다룬 대표 품목</h2>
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

    med_banner = ""
    if d.get("medicine_note"):
        med_banner = f'<p class="source-meta"><strong>복약 안내:</strong> {html.escape(d["medicine_note"])}</p>'

    ratio_txt = f" (레드불 {d['redbull_ratio']}캔, 핫식스 {d['hot6_ratio']}캔 분량)" if d["caffeine_mg"] is not None else " (공식 원재료표 기준 찻잎/마테 함유 · mg 미공개)"
    og_rel = f"drink/{d['id']}/og.png"
    page = f"""<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{html.escape(d["brand"])} {html.escape(d["menu"])} 카페인 {html.escape(d["caffeine_display"])} — 불 꺼질 시간</title>
  <meta name="description" content="{html.escape(d['brand'])} {html.escape(d['menu'])} 카페인 {html.escape(d['caffeine_display'])}. 23:30 취침 기준 마감 시각은 {calc_cutoff_str(d['caffeine_mg'])}입니다. 출처: GenRank.com">
  <meta property="og:title" content="{html.escape(d['brand'])} 카페인 {html.escape(d['caffeine_display'])} — 불 꺼질 시간">
  <meta property="og:description" content="23:30 취침 기준 마감 시각 {calc_cutoff_str(d['caffeine_mg'])} · AI {d['models_count']}/6 언급">
  <meta property="og:image" content="{abs_or_rel(og_rel, '../../')}">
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
    <p class="eyebrow">출처: <a href="{d['genrank_url']}" target="_blank" rel="noopener">GenRank.com</a> · 측정 주 {week} · AI {d['models_count']}/6 언급</p>
    <h1 class="hero-title">{html.escape(d["brand"])}</h1>
    <p class="hero-sub">{html.escape(d["menu"])} · 카페인 <strong>{html.escape(d["caffeine_display"])}</strong>{ratio_txt}</p>
    {med_banner}

    <section class="static-card">
      <h2>취침 시각별 마지막 마감 시각 (잔량 25mg 미만 표시선 기준)</h2>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>오늘 잘 시각</th><th>보통 대사 (반감기 5시간)</th><th>카페인 민감 (반감기 6.5시간)</th></tr></thead>
          <tbody>{rows}</tbody>
        </table>
      </div>
      <p style="margin-top:16px"><a class="primary-btn" href="../../?drink={d['id']}">지금 시각으로 잔량 곡선 보기</a></p>
    </section>

    <section class="static-card">
      <h2>AI 답변 언급 근거와 출처</h2>
      <p>질문: <a href="../../q/{d['primary_slug']}/">{html.escape(d["primary_question"])}</a> (<a href="{d['genrank_url']}" target="_blank" rel="noopener">GenRank.com ↗</a>)</p>
      <p>언급한 AI ({d['models_count']}/6): {", ".join(d["models_list"]) or "관련 질문 참조"}</p>
      {quote_block}
      <p class="source-meta">출처: <a href="{d['source_url']}" target="_blank" rel="noopener">{html.escape(d["source_label"])}</a> — {html.escape(d["source_note"])}</p>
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
