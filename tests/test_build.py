import json
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = pathlib.Path(__import__("os").environ.get("SITE_OUT", ROOT / "site"))
CACHE = ROOT / "data" / "cache" / "2026-12-20"


class TestCaffeineBuild(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = json.loads((SITE / "data.json").read_text(encoding="utf-8"))

    def test_counts_and_exact_audit(self):
        audit = self.data["audit"]
        self.assertEqual(audit["total_questions"], 25)
        self.assertEqual(audit["total_responses"], 150)
        self.assertEqual(audit["coffee"]["responses"], 48)
        self.assertEqual(audit["coffee"]["mg"], 0)
        self.assertEqual(audit["coffee"]["caffeine_word"], 18)
        self.assertEqual(audit["coffee"]["half_life"], 0)
        self.assertEqual(audit["energy"]["responses"], 36)
        self.assertEqual(audit["energy"]["mg"], 21)
        self.assertEqual(audit["energy"]["limit"], 13)
        self.assertEqual(audit["energy"]["half_life"], 0)
        self.assertEqual(audit["night"]["responses"], 48)
        self.assertEqual(audit["night"]["half_life"], 0)
        self.assertEqual(audit["otc"]["responses"], 18)
        self.assertEqual(audit["otc"]["half_life"], 0)
        self.assertEqual(audit["hidden_night"]["responses"], 18)
        self.assertEqual(audit["hidden_night"]["mg"], 0)
        self.assertEqual(audit["kombucha_caffeine_mentions"], 0)
        self.assertEqual(audit["relax_tea_audit"]["mislabelled_models"], ["Gemini"])
        self.assertEqual(audit["relax_tea_audit"]["unwarned_black_models"], ["네이버 AI탭"])
        self.assertEqual(audit["panpyrin_fake_name_models"], ["구글 AI 개요"])
        self.assertEqual(audit["moonwalk_contradiction_models"], ["Gemini"])
        self.assertEqual(len(self.data["drinks"]), 47)
        self.assertEqual(len(self.data["ai_scenes"]), 5)

        by_id = {d["id"]: d for d in self.data["drinks"]}
        self.assertIn("메가커피", by_id["mega-americano"]["search_terms"])
        self.assertIn("스벅", by_id["starbucks-americano"]["search_terms"])
        self.assertIsNone(by_id["osulloc-moonwalk"]["caffeine_mg"])
        self.assertIsNone(by_id["kusmi-boost"]["caffeine_mg"])
        self.assertIsNone(by_id["kusmi-sweet-love"]["caffeine_mg"])
        self.assertIsNone(by_id["teagrace-green-mate"]["caffeine_mg"])
        self.assertIsNone(by_id["lipton-yellow-blacktea"]["caffeine_mg"])
        self.assertIsNone(by_id["twinings-earlgrey"]["caffeine_mg"])
        self.assertEqual(by_id["boseong-zero-icetea"]["caffeine_mg"], 20)
        self.assertEqual(by_id["paik-americano"]["caffeine_mg"], 166)
        self.assertEqual(by_id["compose-americano"]["caffeine_mg"], 186)
        self.assertEqual(by_id["theventi-americano"]["caffeine_mg"], 168)
        self.assertEqual(by_id["theventi-decaf"]["caffeine_mg"], 9)
        self.assertEqual(by_id["mammoth-americano"]["caffeine_mg"], 243)
        self.assertEqual(by_id["pancold-s"]["caffeine_mg"], 30)
        self.assertEqual(by_id["panpyrin-q"]["caffeine_mg"], 30)
        self.assertEqual(by_id["coldaewon-coldq"]["caffeine_mg"], 25)
        self.assertEqual(by_id["geworin-tab"]["caffeine_mg"], 50)
        self.assertEqual(by_id["tylenol-500"]["caffeine_mg"], 0)
        self.assertTrue(by_id["pancold-s"]["is_medicine"])
        self.assertEqual(by_id["twosome-americano"]["verify_tier"], "unverified")

    def test_api_driven_ai_scenes_have_interactive_switches_and_citations(self):
        scenes = {s["id"]: s for s in self.data["ai_scenes"]}
        for sid in ("scene-relax", "scene-digest", "scene-zero", "scene-otc", "scene-coffee"):
            self.assertIn(sid, scenes)
            sc = scenes[sid]
            switches = [t for ex in sc["excerpts"] for t in ex["tokens"] if t.get("drink_id")]
            self.assertGreaterEqual(len(switches), 2, f"{sid} 스위치 부족")
        # Citations verified from GenRank API JSON
        digest_cits = [ex.get("citation_title") for ex in scenes["scene-digest"]["excerpts"] if ex.get("citation_title")]
        self.assertTrue(any("오렌지 그린 마테" in c for c in digest_cits))
        relax_cits = [ex.get("citation_title") for ex in scenes["scene-relax"]["excerpts"] if ex.get("citation_title")]
        self.assertTrue(any("립톤 휴식용차" in c for c in relax_cits))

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

    def test_fading_papers_and_visible_genrank_links(self):
        papers = self.data.get("fading_papers") or []
        self.assertGreaterEqual(len(papers), 5, "API 에너지 종이 2편 + 3개 추가 일상 질문 종이 필요")
        p0 = papers[0]
        self.assertEqual(p0["slug"], "food-energy-drinks-best-caffeine-content")
        self.assertEqual(len(p0["items"]), 5)
        self.assertTrue(any(it["mg"] == 0 for it in p0["items"]))
        self.assertTrue(any(it["mg"] >= 60 for it in p0["items"]))
        tab_ids = {p.get("tab_id") for p in papers}
        self.assertEqual(tab_ids, {"energy", "coffee", "otc", "tea"})

        # Every single item name on every paper MUST appear verbatim in that exact model's exact GenRank response!
        for paper in papers:
            slug = paper["slug"]
            mid = paper["model_id"]
            raw = json.loads((CACHE / f"{slug}.json").read_text(encoding="utf-8"))
            resp = next((r for r in raw.get("responses", []) if r.get("model_id") == mid), None)
            self.assertIsNotNone(resp, f"{slug}에서 {mid} 응답 누락")
            raw_txt = resp.get("response_text") or ""
            for it in paper["items"]:
                self.assertIn(
                    it["name"],
                    raw_txt,
                    f"'{it['name']}'이 {slug}의 {mid} 실제 원문에 없습니다!",
                )

        idx_html = (SITE / "index.html").read_text(encoding="utf-8")
        # Visible main sections (before collapsed evidence-details) must contain direct GenRank /q/ links
        before_details = idx_html.split("<details class=\"block all-q")[0]
        q_links = re.findall(r"https://www\.genrank\.com/ko-kr/q/[a-z0-9-]+", before_details)
        self.assertGreaterEqual(len(q_links), 7, f"메인 화면 보이는 구역의 GenRank 질문 링크 부족: {len(q_links)}")

    def test_static_seo_pages_and_lightweight_assets(self):
        for fname in (
            "index.html", "data.json", "calc.js", "core.js", "stage.js", "notice.js", "curve.js", "shelf.js", "home.css", "style.css",
            "og.png", "icon.svg", "robots.txt", "sitemap.xml",
            "fonts/GowunBatang-Bold.woff2", "fonts/GowunBatang-Regular.woff2",
            "img/room-lit.webp", "img/room-off.webp", "img/cup-tall.webp",
            "img/soda-can.webp", "img/dark-choc.webp", "img/herbal-cup.webp", "img/bottle.webp",
        ):
            self.assertTrue((SITE / fname).exists(), f"누락 파일: {fname}")

        self.assertLess((SITE / "fonts" / "GowunBatang-Bold.woff2").stat().st_size, 300_000)
        self.assertLess((SITE / "fonts" / "GowunBatang-Regular.woff2").stat().st_size, 300_000)

        for q in self.data["questions"]:
            p = SITE / "q" / q["slug"] / "index.html"
            og_p = SITE / "q" / q["slug"] / "og.png"
            self.assertTrue(p.exists(), f"질문 페이지 누락: {p}")
            self.assertTrue(og_p.exists(), f"질문별 고유 OG 이미지 누락: {og_p}")
            html_txt = p.read_text(encoding="utf-8")
            self.assertIn(q["genrank_url"], html_txt)
            self.assertIn(f"q/{q['slug']}/og.png", html_txt)
        for d in self.data["drinks"]:
            p = SITE / "drink" / d["id"] / "index.html"
            og_p = SITE / "drink" / d["id"] / "og.png"
            self.assertTrue(p.exists(), f"품목 페이지 누락: {p}")
            self.assertTrue(og_p.exists(), f"품목별 고유 OG 이미지 누락: {og_p}")
            html_txt = p.read_text(encoding="utf-8")
            self.assertIn(d["genrank_url"], html_txt)
            self.assertIn(d["caffeine_display"], html_txt)
            self.assertIn(f"drink/{d['id']}/og.png", html_txt)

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
        for fname in ("index.html", "core.js", "notice.js", "shelf.js"):
            txt = (SITE / fname).read_text(encoding="utf-8")
            self.assertIsNone(emoji_pat.search(txt), f"이모지 발견: {fname}")

    def test_v13_5_audit_fixes_dynamic_week_and_product_links(self):
        # 1. Dynamic week resolution (no hardcoded 2026-12-20 in rendered HTML templates)
        build_src = (ROOT / "scripts" / "build.py").read_text(encoding="utf-8")
        self.assertIn("def resolve_cache_dir", build_src)
        self.assertNotIn("<h3>2026-12-20", build_src)
        self.assertNotIn("2026년 12월 20일", build_src)

        # 8. No broken/uncollected GenRank slug links in site/data.json
        app_js = (SITE / "data.json").read_text(encoding="utf-8")
        self.assertNotIn("convenience-store-zero-calorie-drinks-ko", app_js)

        # 10. Distinct products must NOT be cross-linked (Vita500 != vita500-zero, Hot6 Glow != hot6-theking)
        papers = self.data.get("fading_papers") or []
        vita = [it for p in papers for it in p["items"] if "비타500" in it["name"]]
        glow = [it for p in papers for it in p["items"] if "글로우" in it["name"]]
        self.assertTrue(vita and all(it["drink_id"] is None and it["volume_ml"] is None for it in vita))
        self.assertTrue(glow and all(it["drink_id"] is None for it in glow))

        # 11. v14 top hero status banner + ui-states.js + clean objective README (no self-praise or other entry names)
        idx_html = (SITE / "index.html").read_text(encoding="utf-8")
        self.assertIn('src="./notice.js"', idx_html)
        # 다음 할 일과 안내는 스크립트가 만들지 않고 첫 HTML에 숨은 채로 있다
        for el in ('id="alarm" hidden', 'id="last-night" hidden', 'id="notice" role="alert" hidden', 'id="shelf-empty" hidden', 'id="shelf-reset"', 'id="notice-retry"'):
            self.assertIn(el, idx_html)
        readme_txt = (ROOT / "README.md").read_text(encoding="utf-8")
        for banned in ("독창적", "최초", "혁신적", "아까 마신 거까지", "어젯잔"):
            self.assertNotIn(banned, readme_txt, f"README 금지어 발견: {banned}")

    def test_building_windows_match_the_recorded_answers(self):
        """창문 150개 = 답 150편. 불빛의 근거가 원문과 식품표에 그대로 있는지 다시 센다."""
        windows = self.data["windows"]
        self.assertEqual(len(windows), self.data["audit"]["total_responses"])
        drinks = {d["id"]: d for d in self.data["drinks"]}
        groups = {q["slug"]: q["group"] for q in self.data["questions"]}
        squash = lambda s: re.sub(r"[^가-힣A-Za-z0-9]", "", re.sub(r"\[\d+\]|(?<=\])\([^)]*\)", "", s))
        raw = {}
        for f in CACHE.glob("*.json"):
            j = json.loads(f.read_text(encoding="utf-8"))
            raw[f.stem] = [squash(r.get("response_text") or "") for r in j.get("responses", [])]
        for w in windows:
            if "mg" not in w:
                continue
            self.assertNotEqual(groups[w["q"]], "otc")
            self.assertFalse(drinks[w["d"]]["is_medicine"])
            self.assertEqual(w["mg"], drinks[w["d"]]["caffeine_mg"])
            head = squash(w["t"].split(" / ")[0])[:40]
            self.assertTrue(any(head in t for t in raw[w["q"]]), (w["q"], w["m"], head))
        # 첫 HTML에 적힌 21:00의 숫자를 여기서 따로 계산해 맞춘다
        known = [w for w in windows if "mg" in w]
        lit = [w for w in known if w["mg"] * 0.5 ** (2.5 / 5) >= 25]
        page = (SITE / "index.html").read_text(encoding="utf-8")
        self.assertIn(f"{len(known)}편 중 {len(lit)}편", page)
        self.assertIn(f"잠이나 늦은 시간을 말한 답은 {sum(w['s'] for w in lit)}편뿐입니다", page)
        cafe = [w for w in lit if w["q"].startswith("cafes")]
        self.assertIn(f"카페를 물은 답 {len(cafe)}편 가운데는 {sum(w['s'] for w in cafe)}편입니다", page)
        self.assertTrue(all(w["mg"] * 0.5 ** (2.5 / 5) >= 50 for w in cafe))  # README: 밤 9시에 모두 위험

    def test_ai_lines_are_word_for_word_and_name_the_drink(self):
        """결과 위에 붙는 AI의 말: 그 모델이 그 질문에 실제로 한 말이고, 그 음료를 말한 문장이어야 한다."""
        squash = lambda s: re.sub(r"[^가-힣A-Za-z0-9]", "", re.sub(r"\[\d+\]|(?<=\])\([^)]*\)", "", s))
        n = 0
        for d in self.data["drinks"]:
            self.assertEqual(d["first_n"], sum(w.get("d") == d["id"] for w in self.data["windows"]))
            if d["say"]:
                n += 1
                raw = json.loads((CACHE / f"{d['say']['q']}.json").read_text(encoding="utf-8"))
                self.assertTrue(any(squash(d["say"]["t"]) in squash(r.get("response_text") or "") for r in raw["responses"]), d["brand"])
        self.assertGreaterEqual(n, 14)

    def test_label_checks_quote_the_recorded_answers(self):
        rows = self.data["label_checks"]
        self.assertEqual(len(rows), 3)
        page = (SITE / "index.html").read_text(encoding="utf-8")
        for r in rows:
            raw = json.loads((CACHE / f"{r['slug']}.json").read_text(encoding="utf-8"))
            self.assertTrue(any(all(t in x["response_text"].replace("*", "") for t in r["said"].split(" … ")) for x in raw["responses"]), r["said"])
            self.assertIn(r["source_url"], page)
            self.assertIn(r["really"], page)


if __name__ == "__main__":
    unittest.main()
