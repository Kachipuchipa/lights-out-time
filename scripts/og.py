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


def make_hero_og(
    out_path: pathlib.Path,
    week: str = "2026-12-20",
    rows: list[tuple[str, str, bool]] | None = None,
):
    """Build 1200x630 main contest thumbnail: lit 35mm bedroom + fading AI answer redaction scene."""
    W, H = 1200, 630
    img = Image.new("RGB", (W, H), (13, 12, 11))

    # Left half: actual lit bedroom studio photograph (assets/img/room-lit.webp)
    room_path = ROOT / "assets" / "img" / "room-lit.webp"
    if room_path.exists():
        room = Image.open(room_path).convert("RGB")
        # Cover-crop into 575 x 630 focusing on window + table + lamp (right side of room)
        target_w, target_h = 575, 630
        scale = max(target_w / room.width, target_h / room.height)
        nw, nh = int(room.width * scale), int(room.height * scale)
        room = room.resize((nw, nh), Image.Resampling.LANCZOS)
        # Shift slightly right so the glowing lampshade & table sit centered in the left pane
        x0 = max(0, min(nw - target_w, int((nw - target_w) * 0.78)))
        y0 = max(0, (nh - target_h) // 2)
        room_crop = room.crop((x0, y0, x0 + target_w, y0 + target_h))
        img.paste(room_crop, (0, 0))

        # Soft right-edge gradient blend into dark vellum editorial background
        fade = Image.new("RGBA", (120, H), (0, 0, 0, 0))
        fdraw = ImageDraw.Draw(fade)
        for x in range(120):
            a = int(255 * (x / 119) ** 1.4)
            fdraw.line([(x, 0), (x, H)], fill=(13, 12, 11, a))
        img_rgba = img.convert("RGBA")
        img_rgba.alpha_composite(fade, (target_w - 120, 0))

        # Top/bottom subtle cinema vignette on photo
        bot_fade = Image.new("RGBA", (target_w, 130), (0, 0, 0, 0))
        bdraw = ImageDraw.Draw(bot_fade)
        for y in range(130):
            a = int(215 * (y / 129) ** 1.3)
            bdraw.line([(0, y), (target_w, y)], fill=(11, 11, 12, a))
        img_rgba.alpha_composite(bot_fade, (0, H - 130))
        img = img_rgba.convert("RGB")

    draw = ImageDraw.Draw(img)

    # Crisp Braun bedside clock pill on bottom-left of bedroom photo
    f_clock_sm = load_font(18)
    f_clock_lg = load_font(36)
    draw.rectangle([34, 496, 252, 588], fill=(15, 14, 14), outline=(223, 165, 84), width=2)
    draw.text((52, 507), "23:30에 자려면", fill=(212, 105, 74), font=f_clock_sm)
    draw.text((52, 535), "22:30 섭취", fill=(246, 210, 148), font=f_clock_lg)

    # Right half: editorial headline + actual crossed-out AI answer card
    rx = 588
    f_kicker = load_font(20)
    f_title = load_font(42)
    f_card_q = load_font(19)
    f_row = load_font(24)
    f_meta = load_font(19)
    f_foot = load_font(18)

    draw.text((rx, 46), f"불 꺼질 시간 · GenRank.com ({week})", fill=(223, 165, 84), font=f_kicker)
    draw.multiline_text(
        (rx, 84),
        "시각을 밀면 늦은 음료가\nAI 답에서 지워집니다",
        fill=(242, 237, 228),
        font=f_title,
        spacing=10,
    )

    # Vellum AI answer box
    bx0, by0, bx1, by1 = rx, 206, 1156, 542
    draw.rectangle([bx0, by0, bx1, by1], fill=(24, 21, 18), outline=(96, 76, 46), width=2)
    draw.text((bx0 + 22, by0 + 16), "“카페인 적게 든 에너지 드링크 추천해 줘” — 실제 AI 답", fill=(180, 173, 162), font=f_card_q)
    draw.line([(bx0 + 20, by0 + 52), (bx1 - 20, by0 + 52)], fill=(54, 50, 44), width=1)

    sample_rows = rows or [
        ("동아제약 박카스 F", "주의", None),
        ("롯데칠성 핫식스 오리지널", "22:10부터 위험", True),
        ("동서식품 레드불 에너지 드링크", "21:50부터 위험", True),
        ("광동 비타500", "0mg · 괜찮음", False),
    ]

    ry = by0 + 70
    for name, meta, faded in sample_rows[:4]:
        if faded:
            ncol = (124, 118, 110)
            mcol = (212, 105, 74)
        elif faded is None:  # 주의: 이름은 지우지 않는다
            ncol = (245, 241, 234)
            mcol = (223, 165, 84)
        else:
            draw.rectangle([bx0 + 14, ry - 8, bx1 - 14, ry + 42], fill=(32, 42, 37), outline=(126, 184, 160), width=1)
            ncol = (245, 241, 234)
            mcol = (126, 184, 160)

        draw.text((bx0 + 24, ry), name, fill=ncol, font=f_row)
        # Measure name width for vivid terracotta redaction strike-through
        bbox = draw.textbbox((bx0 + 24, ry), name, font=f_row)
        if faded:
            mid_y = (bbox[1] + bbox[3]) // 2 + 1
            draw.line([(bbox[0] - 2, mid_y), (bbox[2] + 4, mid_y)], fill=(216, 102, 70), width=3)

        mbbox = draw.textbbox((0, 0), meta, font=f_meta)
        mw = mbbox[2] - mbbox[0]
        draw.text((bx1 - 24 - mw, ry + 4), meta, fill=mcol, font=f_meta)
        ry += 66

    draw.text((rx, 566), "AI 6곳 답변 150편 · 음료·상비약 47종 · 식약처·천문연구원 대조", fill=(142, 136, 128), font=f_foot)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, format="PNG", optimize=True)


if __name__ == "__main__":
    import os
    wk = os.environ.get("GENRANK_WEEK", "2026-12-20")
    make_hero_og(ROOT / "site" / "og.png", week=wk)
