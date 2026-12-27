#!/usr/bin/env python3
"""Generate clean 1200x630 Open Graph PNG images using Pillow."""
import pathlib
from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
FONT_CANDIDATES = [
    str(ROOT.parent / "assets" / "fonts" / "GowunBatang-Bold.ttf"),
    "/usr/share/fonts/truetype/nanum/NanumGothicBold.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/mnt/c/Windows/Fonts/malgunbd.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
REG_FONT_CANDIDATES = [
    str(ROOT.parent / "assets" / "fonts" / "GowunBatang-Regular.ttf"),
    "/usr/share/fonts/truetype/nanum/NanumGothic.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/mnt/c/Windows/Fonts/malgun.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]


def load_font(size: int, bold: bool = True):
    cands = FONT_CANDIDATES if bold else REG_FONT_CANDIDATES
    for path in cands:
        if pathlib.Path(path).exists():
            try:
                return ImageFont.truetype(path, size)
            except Exception:
                pass
    return ImageFont.load_default()


def make_og(out_path: pathlib.Path, title: str, subtitle: str, badge: str, stats_line: str):
    w, h = 1200, 630
    img = Image.new("RGB", (w, h), "#111318")
    draw = ImageDraw.Draw(img)

    # Subtle architectural grid lines
    for x in range(80, w, 120):
        draw.line([(x, 0), (x, h)], fill="#1a1e28", width=1)
    for y in range(70, h, 90):
        draw.line([(0, y), (w, y)], fill="#1a1e28", width=1)

    # Warm bulb glow circle (right side)
    cx, cy = 975, 250
    for r, col in [(160, "#1d1a16"), (115, "#2b2217"), (76, "#453118"), (46, "#8c5b1b"), (28, "#f5a623")]:
        draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=col)

    # Top badge pill
    f_badge = load_font(22, bold=True)
    draw.rounded_rectangle([72, 64, 430, 112], radius=8, fill="#1c212d", outline="#323a4d", width=2)
    draw.text((94, 75), badge, font=f_badge, fill="#f5a623")

    # Main title
    f_title = load_font(60, bold=True)
    draw.text((72, 150), title, font=f_title, fill="#f5f3ee")

    # Subtitle (wrap simple)
    f_sub = load_font(30, bold=False)
    y_pos = 246
    for line in subtitle.split("\n"):
        draw.text((72, y_pos), line, font=f_sub, fill="#b7bfce")
        y_pos += 44

    # Comparison strip
    draw.rounded_rectangle([72, 396, 1128, 502], radius=12, fill="#181c25", outline="#2a3142", width=2)
    f_stat = load_font(26, bold=True)
    draw.text((98, 432), stats_line, font=f_stat, fill="#e8edf7")

    # Footer
    f_foot = load_font(22, bold=False)
    draw.text((72, 548), "출처: GenRank.com (2026-12-20 주) · 식약처 카페인 권고량 및 브랜드 공식 영양성분표", font=f_foot, fill="#7c879d")

    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, format="PNG", optimize=True)
