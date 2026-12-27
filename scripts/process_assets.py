#!/usr/bin/env python3
"""Convert generated 35mm bedroom & studio drink photos into crisp WebP assets.

- Bedroom lit/off pairs -> 1280x720 pixel-aligned WebP (~40-55KB each)
- Studio drink vessels -> 320x320 studio-level-matched WebP (~10-14KB each)
  with edge darkening into #090c12 so they melt seamlessly into dark cooler shelves.
"""
import pathlib
from PIL import Image, ImageDraw, ImageFilter

ART_DIR = pathlib.Path("~/.gemini/antigravity-cli/brain/957b5fa1-adac-48f1-bc24-6ea65f1d0460")
OUT_DIR = pathlib.Path("./caffeine/assets/img")
OUT_DIR.mkdir(parents=True, exist_ok=True)


def find_latest(prefix: str) -> pathlib.Path | None:
    hits = sorted(ART_DIR.glob(f"{prefix}*.jpg"), key=lambda p: p.stat().st_mtime)
    return hits[-1] if hits else None


def save_studio_vessel(src_path: pathlib.Path, out_path: pathlib.Path, size: int = 320):
    """Resize studio shot cleanly and apply a gentle edge vignette into #090c12."""
    im = Image.open(src_path).convert("RGB")
    im = im.resize((size, size), Image.Resampling.LANCZOS)

    # Create subtle radial vignette mask so studio edges melt seamlessly into cooler backdrop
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
    im = Image.open(src_path).convert("RGB")
    im = im.resize((1280, 720), Image.Resampling.LANCZOS)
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
        else:
            print(f"MISSING: {prefix}")


if __name__ == "__main__":
    main()
