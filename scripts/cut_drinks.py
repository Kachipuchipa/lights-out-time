"""음료 사진(assets/img/*.webp)에서 배경을 오려 *-cut.webp로 저장한다.

외곽선은 사진 위에 눈금을 놓고 손으로 잰 좌표다(400px 기준).
실행: python3 scripts/cut_drinks.py  (Pillow 필요, 사진을 바꿨을 때만 다시 돌린다)
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

IMG = Path(__file__).resolve().parent.parent / "assets" / "img"
UP = 4


def mirror(right, cx=200):
    """오른쪽 외곽선만 적고 좌우로 뒤집어 닫는다."""
    return right + [(2 * cx - x, y) for x, y in reversed(right)]


CAN = mirror([(230, 56), (257, 62), (259, 72), (268, 92), (271, 104), (271, 335), (266, 346), (254, 352), (252, 361), (225, 366)])
SHAPES = {
    "bottle": ([mirror([(228, 58), (232, 62), (232, 95), (228, 100), (229, 114), (241, 126), (251, 142), (254, 158), (254, 336), (250, 347)])], []),
    "can": ([CAN], []),
    "can-tall": ([CAN], []),
    "cup-cafe": ([mirror([(240, 78), (276, 84), (279, 97), (290, 103), (292, 118), (296, 124), (294, 134), (284, 139), (281, 175), (284, 180), (274, 290), (268, 292), (263, 349), (240, 357)])], []),
    "cup-tall": (
        [
            mirror([(215, 80), (238, 90), (255, 108), (266, 137), (276, 141), (275, 154), (263, 158), (248, 362), (238, 371)]),
            [(210, 29), (226, 30), (216, 100), (200, 100)],
        ],
        [],
    ),
    "dark-choc": ([[(200, 109), (317, 150), (321, 178), (290, 192), (301, 200), (293, 232), (322, 242), (323, 268), (202, 322), (80, 276), (78, 248), (98, 238), (95, 210), (106, 195), (84, 180), (85, 152), (100, 140)]], []),
    "herbal-cup": ([mirror([(230, 116), (268, 124), (287, 140), (291, 170), (289, 205), (277, 245), (258, 278), (236, 294), (215, 298)])], []),
    "mug": (
        [
            mirror([(225, 102), (262, 111), (284, 128), (289, 148), (287, 230), (278, 290), (262, 318), (238, 331), (215, 334)]),
            [(280, 166), (310, 160), (336, 170), (349, 192), (345, 222), (325, 252), (298, 274), (270, 292)],
        ],
        [[(290, 184), (312, 178), (329, 188), (331, 210), (318, 234), (298, 254), (284, 262)]],
    ),
    "rtd-cup": (
        [
            [(103, 65), (295, 65), (297, 82), (288, 86), (288, 98), (283, 104), (265, 350), (250, 353), (142, 353), (125, 220), (114, 104), (113, 92), (103, 88)],
            [(104, 108), (117, 106), (126, 220), (141, 330), (141, 341), (127, 340)],
        ],
        [],
    ),
    "soda-can": ([mirror([(230, 71), (257, 77), (258, 90), (268, 108), (270, 120), (270, 312), (265, 326), (254, 333), (250, 340), (225, 344)])], []),
}


def main():
    for name, (solids, holes) in SHAPES.items():
        photo = Image.open(IMG / f"{name}.webp").convert("RGB")
        k = photo.width / 400 * UP
        mask = Image.new("L", (photo.width * UP, photo.height * UP), 0)
        pen = ImageDraw.Draw(mask)
        for pts, fill in [(p, 255) for p in solids] + [(p, 0) for p in holes]:
            pen.polygon([(x * k, y * k) for x, y in pts], fill=fill)
        mask = mask.filter(ImageFilter.GaussianBlur(UP * 1.6)).point(lambda v: max(0, min(255, (v - 96) * 4)))
        mask = mask.resize(photo.size, Image.LANCZOS)
        # 검은 캔도 어두운 방에서 보이도록 그늘만 조금 들어 올린다
        cut = photo.point([round(255 * (v / 255) ** 0.72) for v in range(256)] * 3)
        cut.putalpha(mask)
        cut = cut.crop(mask.getbbox())
        cut.save(IMG / f"{name}-cut.webp", quality=86, method=6)
        print(name, cut.size, (IMG / f"{name}-cut.webp").stat().st_size)


if __name__ == "__main__":
    main()
