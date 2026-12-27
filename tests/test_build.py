import json
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
CACHE = ROOT / "data" / "cache" / "2026-12-20"


class TestCaffeineBuild(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = json.loads((SITE / "data.json").read_text(encoding="utf-8"))

    def test_counts_and_exact_audit(self):
        audit = self.data["audit"]
        self.assertEqual(audit["total_questions"], 20)
        self.assertEqual(audit["total_responses"], 120)
        self.assertEqual(audit["coffee"]["responses"], 48)
        self.assertEqual(audit["coffee"]["mg"], 0)
        self.assertEqual(audit["coffee"]["caffeine_word"], 18)
        self.assertEqual(audit["coffee"]["half_life"], 0)
        self.assertEqual(audit["energy"]["responses"], 36)
        # Strict caffeine-context mg regex excludes '아미노산 7200mg'
        self.assertEqual(audit["energy"]["mg"], 21)
        self.assertEqual(audit["energy"]["limit"], 13)
        self.assertEqual(audit["energy"]["half_life"], 0)
        self.assertEqual(audit["night"]["responses"], 36)
        self.assertEqual(audit["night"]["half_life"], 0)
        self.assertEqual(audit["hidden_night"]["responses"], 18)
        self.assertEqual(audit["hidden_night"]["mg"], 0)
        self.assertEqual(audit["relax_tea_audit"]["mislabelled_models"], ["Gemini"])
        self.assertEqual(audit["relax_tea_audit"]["unwarned_black_models"], ["네이버 AI탭"])
        self.assertEqual(len(self.data["drinks"]), 39)

        by_id = {d["id"]: d for d in self.data["drinks"]}
        self.assertIn("메가커피", by_id["mega-americano"]["search_terms"])
        self.assertIn("스벅", by_id["starbucks-americano"]["search_terms"])
        self.assertIsNone(by_id["osulloc-moonwalk"]["caffeine_mg"])
        self.assertIsNone(by_id["kusmi-boost"]["caffeine_mg"])
        self.assertEqual(by_id["boseong-zero-icetea"]["caffeine_mg"], 20)
        self.assertEqual(by_id["paik-americano"]["caffeine_mg"], 166)
        self.assertEqual(by_id["compose-americano"]["caffeine_mg"], 186)
        self.assertEqual(by_id["theventi-americano"]["caffeine_mg"], 168)
        self.assertEqual(by_id["theventi-decaf"]["caffeine_mg"], 9)
        self.assertEqual(by_id["mammoth-americano"]["caffeine_mg"], 243)
        # Unverified items must NOT default to "lab"
        self.assertEqual(by_id["twosome-americano"]["verify_tier"], "unverified")

    def test_verbatim_quotes_exist_in_raw_cache(self):
        for d in self.data["drinks"]:
            if not d["quote_text"]:
                continue
            raw = json.loads((CACHE / f"{d['quote_slug']}.json").read_text(encoding="utf-8"))
            texts = [r.get("response_text") or "" for r in raw.get("responses", [])]
            self.assertTrue(
                any(d["quote_text"] in t for t in texts),
                f"{d['id']} 인용 문장이 {d['quote_slug']} 원문과 일치하지 않습니다",
            )

    def test_static_seo_pages_and_lightweight_assets(self):
        for fname in (
            "index.html", "data.json", "calc.js", "vessels.js", "stage.js", "app.js", "style.css",
            "og.png", "icon.svg", "robots.txt", "sitemap.xml",
            "fonts/GowunBatang-Bold.woff2", "fonts/GowunBatang-Regular.woff2",
            "img/room-lit.webp", "img/room-off.webp", "img/cup-tall.webp",
            "img/soda-can.webp", "img/dark-choc.webp", "img/herbal-cup.webp",
        ):
            self.assertTrue((SITE / fname).exists(), f"누락 파일: {fname}")

        # Lightweight subsetted WOFF2 fonts (< 300KB each instead of 16.6MB TTF)
        self.assertLess((SITE / "fonts" / "GowunBatang-Bold.woff2").stat().st_size, 300_000)
        self.assertLess((SITE / "fonts" / "GowunBatang-Regular.woff2").stat().st_size, 300_000)

        for q in self.data["questions"]:
            p = SITE / "q" / q["slug"] / "index.html"
            self.assertTrue(p.exists(), f"질문 페이지 누락: {p}")
            self.assertIn(q["genrank_url"], p.read_text(encoding="utf-8"))
        for d in self.data["drinks"]:
            p = SITE / "drink" / d["id"] / "index.html"
            self.assertTrue(p.exists(), f"음료 페이지 누락: {p}")
            html_txt = p.read_text(encoding="utf-8")
            self.assertIn(d["genrank_url"], html_txt)
            self.assertIn(d["caffeine_display"], html_txt)

    def test_no_api_key_leakage_dev_paths_or_removed_claims(self):
        secret_pat = re.compile(r"(grk_[a-f0-9]{20,}|vck_[A-Za-z0-9]{20,})")
        for p in SITE.rglob("*"):
            if p.is_file() and p.suffix in (".html", ".js", ".json", ".css", ".xml", ".txt"):
                txt = p.read_text(encoding="utf-8", errors="ignore")
                self.assertIsNone(secret_pat.search(txt), f"키 노출 의심: {p}")
        idx_html = (SITE / "index.html").read_text(encoding="utf-8")
        self.assertNotIn(".cache/2026-12-20", idx_html)
        self.assertNotIn("scripts/build.py", idx_html)
        self.assertNotIn("핫식스더킹", idx_html)
        self.assertNotIn("커피에는 침묵", idx_html)
        self.assertNotIn("키워드 때문에", idx_html)

    def test_no_emoji_icons_in_ui(self):
        emoji_pat = re.compile(r"[\U0001F300-\U0001FAFF\u2600-\u26FF]")
        for fname in ("index.html", "app.js"):
            txt = (SITE / fname).read_text(encoding="utf-8")
            self.assertIsNone(emoji_pat.search(txt), f"이모지 발견: {fname}")


if __name__ == "__main__":
    unittest.main()
