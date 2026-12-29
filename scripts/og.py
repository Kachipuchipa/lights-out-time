#!/usr/bin/env python3
"""Generate crisp 1200x630 Open Graph PNGs (main + per-drink + per-question) using repo-local font."""
import pathlib
import textwrap
from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
FONT_CANDIDATES = [
    ROOT / "assets" / "fonts" / "GowunBatang-OG.ttf",
    pathlib.Path("/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc"),
    pathlib.Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
]

_FONT_CACHE: dict[int, ImageFont.FreeTypeFont] = {}
_BASE_BG_CACHE: dict[str, Image.Image] = {}


def load_font(size: int):
    if size in _FONT_CACHE:
        return _FONT_CACHE[size]
    for fp in FONT_CANDIDATES:
        if fp.exists():
            try:
                f = ImageFont.truetype(str(fp), size=size)
                _FONT_CACHE[size] = f
                return f
            except Exception:
                continue
    return ImageFont.load_default()


def _base_bg(accent: str = "amber") -> Image.Image:
    if accent in _BASE_BG_CACHE:
        return _BASE_BG_CACHE[accent].copy()
    W, H = 1200, 630
    img = Image.new("RGB", (W, H), (11, 11, 12))
    draw = ImageDraw.Draw(img)

    if accent == "sage":
        glow_rgb = (40, 88, 68)
        ring_rgb = (126, 184, 160)
    elif accent == "terra":
        glow_rgb = (98, 46, 30)
        ring_rgb = (212, 105, 74)
    else:
        glow_rgb = (88, 58, 16)
        ring_rgb = (223, 165, 84)

    for r in range(250, 0, -8):
        alpha = (1 - r / 250) ** 2
        col = (
            min(255, int(11 + glow_rgb[0] * alpha)),
            min(255, int(11 + glow_rgb[1] * alpha)),
            min(255, int(12 + glow_rgb[2] * alpha)),
        )
        draw.ellipse([960 - r, 250 - r, 960 + r, 250 + r], fill=col)

    draw.ellipse([900, 190, 1020, 310], outline=ring_rgb, width=5)
    draw.ellipse([942, 232, 978, 268], fill=ring_rgb)
    draw.line([934, 332, 986, 332], fill=ring_rgb, width=5)
    draw.line([942, 350, 978, 350], fill=ring_rgb, width=5)
    draw.line([64, 536, 1136, 536], fill=(48, 46, 42), width=1)

    _BASE_BG_CACHE[accent] = img
    return img.copy()


def _wrap_ko(text: str, width: int = 20, max_lines: int = 2) -> str:
    lines = []
    for raw in text.splitlines():
        wrapped = textwrap.wrap(raw, width=width) or [""]
        lines.extend(wrapped)
    if len(lines) > max_lines:
        lines = lines[:max_lines]
        lines[-1] = lines[-1].rstrip(".") + "…"
    return "\n".join(lines)


def make_og(
    out_path: pathlib.Path,
    title: str,
    subtitle: str,
    badge: str,
    stats_line: str,
    accent: str = "amber",
):
    img = _base_bg(accent)
    draw = ImageDraw.Draw(img)

    title_clean = _wrap_ko(title, width=14 if len(title) > 13 else 18, max_lines=2)
    title_size = 54 if "\n" in title_clean or len(title) > 14 else 70

    f_badge = load_font(22)
    f_title = load_font(title_size)
    f_sub = load_font(28)
    f_stats = load_font(21)

    badge_col = (126, 184, 160) if accent == "sage" else (212, 105, 74) if accent == "terra" else (223, 165, 84)
    draw.text((68, 68), badge[:58], fill=badge_col, font=f_badge)
    draw.multiline_text((64, 128), title_clean, fill=(242, 237, 228), font=f_title, spacing=12)

    sub_y = 285 if "\n" in title_clean else 248
    sub_wrapped = _wrap_ko(subtitle, width=28, max_lines=3)
    draw.multiline_text((68, sub_y), sub_wrapped, fill=(180, 175, 166), font=f_sub, spacing=13)
    draw.text((68, 560), stats_line[:68], fill=(140, 134, 126), font=f_stats)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, format="PNG", optimize=True)


def make_hero_og(out_path: pathlib.Path, week: str, known: int, lit: int):
    """공유 그림: 첫 화면의 아파트(밤 9시). assets/img/building-21.webp는 화면을 찍어 둔 그림이다."""
    W, H = 1200, 630
    img = Image.new("RGB", (W, H), (7, 11, 20))
    shot = Image.open(ROOT / "assets" / "img" / "building-21.webp").convert("RGB")
    shot = shot.resize((W, round(shot.height * W / shot.width)), Image.LANCZOS)
    img.paste(shot, (0, H - shot.height))
    draw = ImageDraw.Draw(img)
    f = load_font(43)
    draw.text((40, 30), f"밤 9시에 AI의 답대로 마시면, {known}집 중", fill=(242, 237, 228), font=f)
    draw.text((40, 88), f"{lit}집", fill=(255, 200, 120), font=f)
    draw.text((40 + draw.textlength(f"{lit}집", font=f), 88), "은 23:30에도 불을 못 끕니다", fill=(242, 237, 228), font=f)
    small = load_font(20)
    right = f"불 꺼질 시간 · GenRank.com {week} 주"
    draw.text((W - 40 - draw.textlength(right, font=small), 40), right, fill=(168, 163, 154), font=small)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, format="PNG", optimize=True)


def make_room_og(out_path, room_path):
    """받은 방의 공유 그림: 불 켜진 방 그대로, 글 없이."""
    with Image.open(room_path) as im:
        w, h = im.size
        ch = round(w * 630 / 1200)
        top = (h - ch) // 2
        room = im.convert("RGB").crop((0, top, w, top + ch)).resize((1200, 630), Image.LANCZOS)
    pathlib.Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    room.quantize(256).save(out_path, optimize=True)


if __name__ == "__main__":
    import os
    wk = os.environ.get("GENRANK_WEEK", "2026-12-20")
    make_hero_og(ROOT / "site" / "og.png", week=wk)
