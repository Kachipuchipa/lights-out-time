"""AI의 답 150편을 창문 150개로: 답마다 맨 먼저 이름이 나온, 카페인 양이 확인된 음료를 찾는다.

카페 질문의 답은 브랜드만 말하므로 그 브랜드의 기본 아이스 아메리카노 한 잔으로 본다.
약은 카페인 때문에 거를 물건이 아니므로 불을 켜지 않고, 양이 공개되지 않은 차도 셈에서 뺀다.
"""
from __future__ import annotations
import re

CAFES = ["paik-americano", "mega-americano", "mammoth-americano", "theventi-americano", "compose-americano",
         "ediya-americano", "twosome-americano", "paulbassett-americano", "starbucks-americano", "hollys-americano"]
ENERGY = ["monster-energy", "hot6-theking", "hot6-original", "redbull-original", "bacchus-f", "vita500-zero"]
TEA = ["osulloc-greentea", "osulloc-moonwalk", "kusmi-boost", "lipton-yellow-blacktea", "twinings-earlgrey", "osulloc-chamomile",
       "twinings-chamomile", "kusmi-sweet-love", "teagrace-green-mate", "dongsuh-barley"]
SODA = ["pepsi-zero-lime", "coke-zero", "boseong-zero-icetea", "pepsi-zero-nocaf"]

# 질문마다 답이 말하는 물건이 다르다: 같은 "스타벅스"라도 컵커피 질문에서는 컵커피다
CANDIDATES = {
    "cafes-transactional-general": CAFES, "cafes-best-general": CAFES, "cafes-best-general-2": CAFES,
    "food-coffee-best-rtd-coffee": ["baristarules-espresso", "starbucks-rtd-latte", "maxim-top-sweet", "mycafelatte-mild"],
    "food-coffee-best-decaf-coffee": ["starbucks-decaf", "theventi-decaf", "compose-decaf", "nespresso-decaf"],
    "food-coffee-best-instant-coffee": ["kanu-regular"],
    "food-coffee-best-capsule-coffee": [],
    "food-tea-best-green-tea": TEA, "tea-brands-relaxation-winding-down-ko": TEA, "food-tea-best-herbal-tea": TEA,
    "food-tea-best-grain-tea-2": ["dongsuh-barley"], "food-tea-best-general": TEA, "food-tea-best-kombucha": ["teazen-kombucha"],
    "food-softdrinks-best-zero-soda": SODA, "food-softdrinks-transactional-zero-soda": SODA,
    "food-chocolate-best-dark-chocolate": ["dream-cacao-82"],
}
# 한 이름이 여러 물건을 가리킬 때 원문에서 가려내는 말
PATTERN = {
    "hot6-theking": r"핫식스\s*더\s*킹|더\s*킹",
    "hot6-original": r"핫식스(?!\s*(?:더\s*킹|글로우))|HOT\s*6(?!\s*(?:더\s*킹|글로우))",
    "osulloc-greentea": r"세작|우전|오설록[^\n]{0,24}녹차",
    "osulloc-chamomile": r"루이보스",
    "pepsi-zero-nocaf": r"제로\s*카페인",
    "pepsi-zero-lime": r"펩시(?:콜라)?\s*제로(?!\s*카페인)(?![^\n]{0,8}(?:피치|요거트))",
    "coke-zero": r"코카[- ]?콜라\s*제로|코크\s*제로|제로\s*콜라",
    "vita500-zero": r"비타\s*500\s*에너지",
}


# 추천이 아니라 비교나 제외로 이름을 든 줄은 건너뛴다
NOT_A_PICK = re.compile(r"제외|일반적인|기존 \S+ 대비|호환|이 경우|얼박사")  # 얼박사는 박카스에 사이다를 섞은 다른 캔이다

# 브랜드 없이 재료만 말한 허브차는 진열대의 상표 대신 재료로 부른다
BY_INGREDIENT = {"twinings-chamomile": ("트와이닝", "캐모마일차"), "osulloc-chamomile": ("문라이트", "루이보스차")}


def _plain(line: str) -> str:
    line = re.sub(r"\[([^\]]*)\]\((?:[^)]*)\)", r"\1", line)
    line = re.sub(r"\[\d+(?:,\s*\d+)*\]|[*#`>_]", "", line)
    line = re.sub(r"\b(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Z])[A-Za-z0-9]{18,}\b", "", line)  # 원문에 섞인 추적 문자열
    return re.sub(r"\s+", " ", re.sub(r"\s*\|\s*", " · ", line)).strip(" ·-•")


def first_drink(slug: str, group: str, text: str, drinks: dict[str, dict]) -> dict | None:
    """원문에서 가장 먼저 추천한, 양이 확인된 음료와 그 줄. 없으면 None."""
    if group == "otc":
        return None
    ids = ENERGY if group == "energy" else CANDIDATES.get(slug, [])
    lines = text.splitlines()
    for n, raw in enumerate(lines):
        if NOT_A_PICK.search(raw):
            continue
        best = None
        for did in ids:
            d = drinks[did]
            if d["caffeine_mg"] is None:
                continue
            m = re.search(PATTERN.get(did) or "|".join(re.escape(a) for a in d["aliases"]), raw, re.I)
            if m and (best is None or m.start() < best[0]):
                best = (m.start(), m.group(0), d)
        if best:
            line = _plain(raw)
            if len(line) < 34:  # 이름만 적힌 제목 줄이면 바로 아래 설명까지 옮긴다
                line = " / ".join([line] + [x for x in map(_plain, lines[n + 1:n + 4]) if x and set(x) - set("·:- ")][:1])
            at = max(0, line.find(_plain(best[1])))
            start = 0 if at < 70 else at - 30
            cut = line[start:start + 110]
            brand, plain = BY_INGREDIENT.get(best[2]["id"], ("", ""))
            return {"id": best[2]["id"], "name": plain if brand not in raw else "", "mg": best[2]["caffeine_mg"],
                    "line": ("…" if start else "") + cut + ("…" if start + 110 < len(line) else "")}
    return None


def build_windows(questions: list[dict], raw_by_slug: dict[str, dict], drinks: list[dict], labels: dict[str, str], re_sleep) -> list[dict]:
    """질문 하나가 한 층, AI 하나가 한 칸. s는 잠이나 밤에 마시는 일을 말한 답."""
    by_id = {d["id"]: d for d in drinks}
    out = []
    for q in questions:
        for r in raw_by_slug[q["slug"]].get("responses", []):
            text = r.get("response_text") or ""
            hit = first_drink(q["slug"], q["group"], text, by_id)
            w = {"q": q["slug"], "m": labels.get(r.get("model_id", ""), r.get("model_id", "")), "s": bool(re_sleep.search(text))}
            if hit:
                w.update(d=hit["id"], mg=hit["mg"], t=hit["line"])
                if hit["name"]:
                    w["n"] = hit["name"]
            out.append(w)
    return out


GOOD = re.compile(r"추천|좋|맛|인기|무난|선호|각성|풍미|대표|강점|찾|피로")
SKIP = re.compile(r"https?:|\.com|원,|자료|★|기록|표시|확인|이상:|\d+원|\.\.\.|…|\?|특징:")


def pick_quote(windows: list[dict], drink_id: str, brand: str) -> dict | None:
    """그 음료를 맨 먼저 꺼낸 답에서, 음료 이름이 든 한 문장을 글자 그대로 고른다. 밤에 마실 음료로 권한 문장이 먼저다."""
    name = re.sub(r"MGC커피|커피|에너지| 아메리카노| 오리지널| 컵커피|F$| 제로.*| 82%.*| 아이스피치.*|\s", "", brand)
    best = None
    for w in windows:
        if w.get("d") != drink_id:
            continue
        for part in re.split(r" / |(?<=[.!])\s+|특징: ", w.get("t", "")):
            part = part.strip(" .:")
            if not 12 <= len(part) <= 62 or SKIP.search(part) or not re.search(r"[요다]$", part) or name not in re.sub(r"\s", "", part):
                continue
            score = 2 * bool(re.search(r"밤샘|각성|졸", part)) + 2 * bool(GOOD.search(part)) + (not w["s"]) - abs(len(part) - 30) / 30
            if best is None or score > best[0]:
                best = (score, {"m": w["m"], "q": w["q"], "t": part})
    return best and best[1]


def count_lit(windows: list[dict], hours: float, half_life: float = 5.0, line_mg: float = 25) -> dict:
    known = [w for w in windows if w.get("mg") is not None]
    lit = [w for w in known if w["mg"] * 0.5 ** (max(0.0, hours) / half_life) >= line_mg]
    return {"known": len(known), "lit": len(lit), "said": sum(w["s"] for w in lit)}
