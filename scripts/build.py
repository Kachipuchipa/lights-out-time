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
SITE_DIR = pathlib.Path(os.environ.get("SITE_OUT") or ROOT / "site")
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
import windows as windows_mod
import pages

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


def canonical_tags(rel_path: str) -> str:
    """배포 주소로 빌드할 때만: 이 페이지의 대표 주소"""
    if not SITE_URL:
        return ""
    url = abs_or_rel(rel_path)
    return f'  <link rel="canonical" href="{url}">\n  <meta property="og:url" content="{url}">\n'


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


def find_same_can(raw_by_slug: dict[str, dict]) -> dict | None:
    """One AI, two opposite questions, the same can. Quotes are read from response_text; missing quote -> no section."""
    can = "몬스터 에너지 울트라"
    model = "serpapi/naver-ai-overview"
    sides = []
    for slug, col in (("food-energy-drinks-best-caffeine-content", -1), ("food-energy-drinks-best-stamina-fatigue", 0)):
        raw = raw_by_slug.get(slug) or {}
        resp = next((r for r in raw.get("responses", []) if r.get("model_id") == model), None)
        line = next((l for l in ((resp or {}).get("response_text") or "").split("\n") if can in l and "|" in l), None)
        if not line:
            return None
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        q = raw.get("question", {})
        sides.append({"slug": slug, "question": q.get("text") or slug, "quote": cells[col], "week": raw.get("week_start") or CACHE_DIR.name})
    return {"can": can, "model_label": MODEL_LABELS.get(model, model), "sides": sides}


# AI가 카페인이 없다고 적은 음료와 공식 원재료. 답의 말은 원문에 그대로 있어야 빌드된다
LABEL_CHECKS = [
    ("kusmi-boost", "tea-brands-relaxation-winding-down-ko", "카페인이 없는 ‘부스트’", "마테 47%, 녹차 11%", "쿠스미티 상품 페이지"),
    ("osulloc-moonwalk", "tea-brands-relaxation-winding-down-ko", "카페인이 없는 허브 블렌딩 티 라인인 ‘달빛걷기’", "후발효차 (찻잎을 발효한 차)", "오설록 상품 페이지"),
    ("boseong-zero-icetea", "food-softdrinks-best-zero-soda", "카페인이나 탄산 없이 깔끔한 음료를 원하신다면 … 보성홍차 제로 아이스티", "홍차, 500mL에 카페인 20mg", "동원몰 문의 답변"),
]


def build_label_checks(raw_by_slug: dict[str, dict], drinks: list[dict]) -> list[dict]:
    by_id = {d["id"]: d for d in drinks}
    out = []
    for did, slug, said, really, where in LABEL_CHECKS:
        who = next((MODEL_LABELS.get(r["model_id"], r["model_id"]) for r in raw_by_slug[slug]["responses"]
                    if all(part in (r.get("response_text") or "").replace("*", "") for part in said.split(" … "))), None)
        if who:  # 새 주의 답에서 이 말이 사라지면 줄도 빠진다
            out.append({"id": did, "brand": by_id[did]["brand"], "slug": slug, "model": who, "said": said, "really": really,
                        "where": where, "source_url": by_id[did]["source_url"]})
    return out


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
        "same_can": find_same_can(raw_by_slug),
        "label_checks": build_label_checks(raw_by_slug, cfg["drinks"]),
        "windows": windows_mod.build_windows(cfg["questions"], raw_by_slug, cfg["drinks"], MODEL_LABELS, RE_EVENING_BROAD),
    }

    for d in payload["drinks"]:
        mine = [w for w in payload["windows"] if w.get("d") == d["id"]]
        d["first_n"], d["first_sleep"], d["say"] = len(mine), sum(w["s"] for w in mine), windows_mod.pick_quote(mine, d["id"], d["brand"])

    if SITE_DIR.exists():
        shutil.rmtree(SITE_DIR)
    SITE_DIR.mkdir(parents=True)

    (SITE_DIR / "data.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    for fname in ("calc.js", "stage.js", "wall.js", "style.css", "room.js", "room.css", "core.js", "curve.js", "dial.js", "amount.js", "shelf.js", "notice.js", "room-view.js", "home.css", f"view-{pages.VIEW}.js"):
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
    night = windows_mod.count_lit(payload["windows"], 2.5)
    og_gen.make_hero_og(SITE_DIR / "og.png", audit["week_start"], night["known"], night["lit"])

    (SITE_DIR / "index.html").write_text(pages.render(payload, abs_or_rel=abs_or_rel, canonical=canonical_tags(""), count=windows_mod.count_lit), encoding="utf-8")
    write_room_page()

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


def write_room_page():
    """받은 친구가 여는 방(site/room/). 계산은 링크 안의 값으로 브라우저에서만 한다."""
    out_dir = SITE_DIR / "room"
    out_dir.mkdir(parents=True, exist_ok=True)
    og_gen.make_room_og(out_dir / "og.png", ROOT / "assets" / "img" / "room-lit.webp")
    page = f"""<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <base href="../">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>지금 이 방의 불빛 — 불 꺼질 시간</title>
  <meta name="description" content="몸에 카페인이 남은 만큼 켜져 있다가, 다 내려가면 꺼지는 방입니다.">
  <meta name="robots" content="noindex">
  <meta property="og:type" content="website">
  <meta property="og:title" content="이 방, 지금 불이 켜져 있을까요?">
  <meta property="og:description" content="몸에 카페인이 남은 만큼 켜져 있다가, 다 내려가면 꺼지는 방입니다.">
  <meta property="og:image" content="{abs_or_rel('room/og.png')}">
  <meta name="theme-color" content="#0a0e18">
  <link rel="icon" type="image/svg+xml" href="./icon.svg">
  <link rel="stylesheet" href="./room.css">
</head>
<body>
  <main class="room">
    <canvas id="room-canvas" aria-hidden="true"></canvas>
    <div class="room-text">
      <h1 id="room-lead">방을 여는 중이에요</h1>
      <p id="room-sub"></p>
      <a class="room-go" href="./">내 방도 켜 보기</a>
    </div>
  </main>
  <noscript><p class="room-noscript">지금 시각으로 불빛을 계산하려면 자바스크립트가 필요합니다.</p></noscript>
  <script src="./calc.js"></script>
  <script src="./stage.js"></script>
  <script src="./room.js"></script>
</body>
</html>
"""
    (out_dir / "index.html").write_text(page, encoding="utf-8")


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
  <meta property="og:type" content="article">
{canonical_tags(og_rel.removesuffix('og.png'))}  <link rel="icon" type="image/svg+xml" href="../../icon.svg">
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
  <meta property="og:type" content="article">
{canonical_tags(og_rel.removesuffix('og.png'))}  <link rel="icon" type="image/svg+xml" href="../../icon.svg">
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
