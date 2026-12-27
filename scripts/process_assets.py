#!/usr/bin/env python3
"""Convert raw bedroom & studio drink photos into optimized WebP assets.

Set ASSETS_SRC_DIR to the folder containing raw JPGs, or place them in assets/raw/.
"""
import os
import pathlib
from PIL import Image, ImageDraw, ImageFilter

ROOT = pathlib.Path(__file__).resolve().parent.parent
ART_DIR = pathlib.Path(os.environ.get("ASSETS_SRC_DIR", str(ROOT / "assets" / "raw")))
OUT_DIR = ROOT / "assets" / "img"
OUT_DIR.mkdir(parents=True, exist_ok=True)


def find_latest(prefix: str) -> pathlib.Path | None:
    if not ART_DIR.exists():
        return None
    hits = sorted(ART_DIR.glob(f"{prefix}*.jpg"), key=lambda p: p.stat().st_mtime)
    return hits[-1] if hits else None


def save_studio_vessel(src_path: pathlib.Path, out_path: pathlib.Path, size: int = 320):
    im = Image.open(src_path).convert("RGB").resize((size, size), Image.Resampling.LANCZOS)
    bg = Image.new("RGB", (size, size), (9, 12, 18))
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    m = int(size * 0.08)
    draw.ellipse([m, m, size - m, size - m], fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(radius=size * 0.09))
    out = Image.composite(im, bg, mask)
    out.save(out_path, format="WEBP", quality=88, method=6)
    print(f"Saved studio vessel: {out_path.name} ({out_path.stat().st_size // 1024}KB)")


def save_room(src_path: pathlib.Path, out_path: pathlib.Path):
    im = Image.open(src_path).convert("RGB").resize((1280, 720), Image.Resampling.LANCZOS)
    im.save(out_path, format="WEBP", quality=85, method=6)
    print(f"Saved room: {out_path.name} ({out_path.stat().st_size // 1024}KB)")


def main():
    room_lit = find_latest("room_lit")
    room_off = find_latest("room_off")
    if room_lit:
        save_room(room_lit, OUT_DIR / "room-lit.webp")
    if room_off:
        save_room(room_off, OUT_DIR / "room-off.webp")

    vessels = [
        ("v_iced_coffee", "cup-tall.webp"),
        ("v_cafe_cup", "cup-cafe.webp"),
        ("v_rtd_cup", "rtd-cup.webp"),
        ("v_energy_can", "can-tall.webp"),
        ("v_energy_can", "can.webp"),
        ("v_tonic_bottle", "bottle.webp"),
        ("v_tea_mug", "mug.webp"),
        ("v_soda_can", "soda-can.webp"),
        ("v_dark_choc", "dark-choc.webp"),
        ("v_herbal_cup", "herbal-cup.webp"),
    ]
    for prefix, out_name in vessels:
        src = find_latest(prefix)
        if src:
            save_studio_vessel(src, OUT_DIR / out_name, size=320)


if __name__ == "__main__":
    main()
