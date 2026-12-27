#!/usr/bin/env python3
"""Generate crisp 1200x630 Open Graph PNG for '불 꺼질 시간' using repo-local font."""
import pathlib
from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
FONT_CANDIDATES = [
    ROOT / "assets" / "fonts" / "GowunBatang-OG.ttf",
    pathlib.Path("/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc"),
    pathlib.Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
]


def load_font(size: int):
    for fp in FONT_CANDIDATES:
        if fp.exists():
            try:
                return ImageFont.truetype(str(fp), size=size)
            except Exception:
                continue
    return ImageFont.load_default()


def make_og(out_path: pathlib.Path, title: str, subtitle: str, badge: str, stats_line: str):
    W, H = 1200, 630
    img = Image.new("RGB", (W, H), (11, 11, 12))
    draw = ImageDraw.Draw(img)

    # Subtle radial tungsten glow around right-side editorial bulb
    for r in range(250, 0, -6):
        alpha = (1 - r / 250) ** 2
        col = (
            min(255, int(11 + 88 * alpha)),
            min(255, int(11 + 58 * alpha)),
            min(255, int(12 + 16 * alpha)),
        )
        draw.ellipse([960 - r, 250 - r, 960 + r, 250 + r], fill=col)

    # Minimal architectural lamp icon on right
    draw.ellipse([900, 190, 1020, 310], outline=(223, 165, 84), width=5)
    draw.ellipse([942, 232, 978, 268], fill=(223, 165, 84))
    draw.line([934, 332, 986, 332], fill=(223, 165, 84), width=5)
    draw.line([942, 350, 978, 350], fill=(223, 165, 84), width=5)
    draw.line([64, 536, 1136, 536], fill=(48, 46, 42), width=1)

    f_badge = load_font(22)
    f_title = load_font(74)
    f_sub = load_font(30)
    f_stats = load_font(22)

    draw.text((68, 72), badge, fill=(223, 165, 84), font=f_badge)
    draw.text((64, 134), title, fill=(242, 237, 228), font=f_title)
    draw.multiline_text((68, 254), subtitle, fill=(180, 175, 166), font=f_sub, spacing=14)
    draw.text((68, 560), stats_line, fill=(140, 134, 126), font=f_stats)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, format="PNG", optimize=True)


if __name__ == "__main__":
    make_og(
        ROOT / "site" / "og.png",
        title="불 꺼질 시간",
        subtitle="지금 마시는 그 커피, 자정에 몇 mg 남을까요?\nGenRank AI 6곳 답변 120편 실측과 취침 전 소등 판정",
        badge="GENRANK.COM · 2026-12-20 주 실측",
        stats_line="커피·차 mg 표기 0/48편 vs 에너지 드링크 21/36편 · 반감기 0/120편",
    )
