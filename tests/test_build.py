import json
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
CACHE = ROOT.parent / ".cache" / "2026-12-20" / "results"


class TestCaffeineBuild(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = json.loads((SITE / "data.json").read_text(encoding="utf-8"))

    def test_counts_and_reversal(self):
        audit = self.data["audit"]
        self.assertEqual(audit["total_questions"], 20)
        self.assertEqual(audit["total_responses"], 120)
        self.assertEqual(audit["coffee"]["responses"], 48)
        self.assertEqual(audit["coffee"]["mg"], 0)
        self.assertEqual(audit["coffee"]["sleep"], 0)
        self.assertEqual(audit["coffee"]["half_life"], 0)
        self.assertEqual(audit["energy"]["responses"], 36)
        self.assertEqual(audit["energy"]["mg"], 22)
        self.assertEqual(audit["energy"]["half_life"], 0)
        self.assertEqual(audit["night"]["responses"], 36)
        self.assertEqual(audit["night"]["half_life"], 0)
        self.assertEqual(audit["hidden_night"]["responses"], 18)
        self.assertEqual(audit["hidden_night"]["mg"], 0)
        self.assertEqual(audit["hidden_night"]["sleep"], 0)
        self.assertEqual(audit["relax_tea_caffeine_trap"]["flagged_models"], 2)
        self.assertIn("Gemini", audit["relax_tea_caffeine_trap"]["model_labels"])
        self.assertIn("네이버 AI탭", audit["relax_tea_caffeine_trap"]["model_labels"])
        self.assertEqual(len(self.data["drinks"]), 39)

        # Verify nickname search aliases exist for common Korean nicknames
        by_id = {d["id"]: d for d in self.data["drinks"]}
        self.assertIn("메가커피", by_id["mega-americano"]["search_terms"])
        self.assertIn("스벅", by_id["starbucks-americano"]["search_terms"])
        self.assertIsNone(by_id["osulloc-moonwalk"]["caffeine_mg"])
        self.assertIsNone(by_id["kusmi-boost"]["caffeine_mg"])
        self.assertEqual(by_id["boseong-zero-icetea"]["caffeine_mg"], 20)
        self.assertEqual(by_id["paik-americano"]["caffeine_mg"], 166)
        self.assertEqual(by_id["compose-americano"]["caffeine_mg"], 186)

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

    def test_static_seo_pages_and_assets_exist(self):
        for fname in ("index.html", "data.json", "calc.js", "vessels.js", "stage.js", "app.js", "style.css", "og.png", "icon.svg", "robots.txt", "sitemap.xml", "fonts/GowunBatang-Bold.ttf", "img/room-lit.webp", "img/room-off.webp", "img/cup-tall.webp", "img/can-tall.webp", "img/mug.webp", "img/soda-can.webp", "img/dark-choc.webp", "img/herbal-cup.webp"):
            self.assertTrue((SITE / fname).exists(), f"누락 파일: {fname}")
        for q in self.data["questions"]:
            p = SITE / "q" / q["slug"] / "index.html"
            self.assertTrue(p.exists(), f"질문 페이지 누락: {p}")
            html_txt = p.read_text(encoding="utf-8")
            self.assertIn(q["genrank_url"], html_txt)
        for d in self.data["drinks"]:
            p = SITE / "drink" / d["id"] / "index.html"
            self.assertTrue(p.exists(), f"음료 페이지 누락: {p}")
            html_txt = p.read_text(encoding="utf-8")
            self.assertIn(d["genrank_url"], html_txt)
            self.assertIn(d["caffeine_display"], html_txt)

    def test_no_api_key_leakage(self):
        secret_pat = re.compile(r"(grk_[a-f0-9]{20,}|vck_[A-Za-z0-9]{20,})")
        for p in SITE.rglob("*"):
            if p.is_file() and p.suffix in (".html", ".js", ".json", ".css", ".xml", ".txt"):
                txt = p.read_text(encoding="utf-8", errors="ignore")
                self.assertIsNone(secret_pat.search(txt), f"키 노출 의심: {p}")

    def test_no_emoji_icons_in_ui(self):
        emoji_pat = re.compile(r"[\U0001F300-\U0001FAFF\u2600-\u26FF]")
        for fname in ("index.html", "app.js"):
            txt = (SITE / fname).read_text(encoding="utf-8")
            self.assertIsNone(emoji_pat.search(txt), f"이모지 발견: {fname}")


if __name__ == "__main__":
    unittest.main()
