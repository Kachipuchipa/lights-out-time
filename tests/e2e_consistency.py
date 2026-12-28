"""화면끼리 숫자가 어긋나지 않는지 본다: 새벽, 자정, 시각 조정, 예시, 공유 링크, 한도, 키보드."""
import datetime, functools, http.server, json, re, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

SITE = Path(__file__).resolve().parents[1] / "site"
KST = datetime.timezone(datetime.timedelta(hours=9))
KEY = "lightsout_caffeine_v2"
FAILS = []


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def main():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(SITE)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_port}"
    with sync_playwright() as p:
        cache = Path.home() / ".cache" / "ms-playwright"
        found = sorted(cache.glob("chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell"))
        b = p.chromium.launch(**({"executable_path": str(found[-1])} if found else {}))

        def page(h, m=0, saved=None, query=""):
            c = b.new_context(viewport={"width": 390, "height": 844}, timezone_id="Asia/Seoul")
            g = c.new_page()
            g.set_default_timeout(3000)
            g.on("pageerror", lambda e: FAILS.append(f"페이지 오류 {e}"))
            g.clock.install(time=datetime.datetime(2026, 12, 28, h, m, tzinfo=KST))
            if saved:
                g.add_init_script(f"if(!localStorage.getItem('{KEY}'))localStorage.setItem('{KEY}',{json.dumps(json.dumps(saved))})")
            g.goto(base + "/" + query, wait_until="load")
            g.wait_for_selector(".paper-row [class=paper-meta], .paper-meta")
            g.wait_for_timeout(250)
            return g

        row = lambda g, t: (g.locator(".paper-row", has_text=t).first.click(), g.wait_for_timeout(120))
        drink = lambda g: (g.click("#btn-act-drink"), g.wait_for_timeout(150))
        card = lambda g: g.inner_text("#paper-verdict-text")
        lamp = lambda g: g.inner_text("#stage-drink-sub")
        name = lambda g: g.inner_text("#stage-drink-name")
        mg = lambda t: int(re.findall(r"(\d+)mg", t)[-1])
        saved_of = lambda g: json.loads(g.evaluate(f"localStorage.getItem('{KEY}')") or "{}")

        def ok(cond, what):
            print("통과" if cond else "실패", what)
            if not cond:
                FAILS.append(what)

        # ±30분 뒤에도 침실과 카드가 같은 값
        g = page(20)
        row(g, "레드불"); drink(g)
        g.click("#btn-act-open-curve"); g.locator('[data-shift-delta="30"]').first.click(); g.click("#tray-close"); g.wait_for_timeout(150)
        ok(mg(card(g)) == mg(lamp(g)) == 41, f"30분 미룬 뒤 {card(g)} / {lamp(g)}")

        # 같은 음료 두 번째 잔 미리보기
        g = page(14)
        row(g, "레드불"); drink(g); row(g, "박카스"); row(g, "레드불")
        ok(mg(card(g).split("mL")[0]) == mg(lamp(g).split("·")[0]) == 33, f"두 번째 잔 {card(g)} / {lamp(g)}")

        # 진열대에서 대안을 고르고 닫으면 카드도 그 음료
        g = page(20)
        g.click('[data-drink-id="redbull-original"]')
        g.locator("[data-swap-id]").last.click(); g.wait_for_timeout(150)
        title = g.inner_text("#drawer-title"); g.click("#drawer-close"); g.wait_for_timeout(200)
        drink(g)
        ok(saved_of(g)["tray"][0]["brand"] == title and title in name(g), f"대안 {title} 기록 {saved_of(g)['tray'][0]['brand']}")

        # 예시는 내 기록과 설정을 건드리지 않음
        g = page(14, saved={"bedtimeMin": 120, "halfLife": 6.5, "profile": "pregnant", "teenWeight": 60, "selectedDrinkId": "redbull-original", "tray": []})
        row(g, "레드불"); drink(g); before = saved_of(g)
        g.click("#btn-ai-sim-toggle"); g.wait_for_timeout(200)
        ok(mg(lamp(g)) == int(re.search(r"(\d+)mg", card(g))[1]) == 92 and g.locator("#btn-act-drink").count() == 0, f"예시 {lamp(g)} / {card(g)}")
        g.click("#btn-act-open-curve"); g.click("#btn-clear-tray"); g.click("#btn-clear-tray"); g.wait_for_timeout(200); g.click("#tray-close")
        ok(saved_of(g) == before and g.inner_text("#bed-display") == "02:00" and g.inner_text("#tray-count") == "1", "예시 비우기 뒤 내 기록과 설정 유지")

        # 새벽 4시, 8시 취침
        g = page(4, saved={"bedtimeMin": 480, "tray": []})
        ok("04:00" in g.inner_text("#drink-time-display"), f"새벽 4시 표시 {g.inner_text('#drink-time-display')}")
        row(g, "레드불")
        ok("36mg" in card(g) and "170mL" in card(g), f"새벽 4시 {card(g)}")
        drink(g)
        ok("10:36" in card(g) or "10:37" in card(g), f"새벽 4시 마신 뒤 {card(g)}")
        ok("내일" not in card(g), "같은 날 아침을 내일이라고 하지 않음")

        # 자정을 넘긴 미래 시각: 미리보기와 기록이 같음
        g = page(22, saved={"bedtimeMin": 480, "tray": []}, query="?at=330&bed=480")
        row(g, "레드불"); a = re.search(r"(\d+)mg", card(g))[1]; drink(g)
        ok(f"{a}mg" in card(g), f"미리보기 {a}mg, 담은 뒤 {card(g)}")

        # 하루 한도: 이유를 말하고, 양 안내도 한도를 지킴
        g = page(7, saved={"bedtimeMin": 1410, "profile": "teen", "teenWeight": 50, "tray": []})
        g.click('[data-drink-id="mega-americano"]'); g.click("#drawer-close"); g.wait_for_timeout(200)
        t = card(g); ml = re.search(r"(\d+)mL까지", t)
        ok("하루 권고량 125mg" in t and ml and int(ml[1]) / 710 * 236 <= 125, f"청소년 {t}")
        g = page(7, saved={"bedtimeMin": 1410, "profile": "teen", "teenWeight": 40, "tray": []})
        row(g, "레드불"); drink(g); row(g, "핫식스"); drink(g)
        ok("하루 권고량 100mg을 넘었습니다" in card(g), f"한도 넘긴 뒤 {card(g)}")

        # 어제 저녁 잔은 남은 양에만
        y = datetime.datetime(2026, 12, 27, 21, tzinfo=KST).timestamp() * 1000
        g = page(10, saved={"bedtimeMin": 1410, "tray": [{"id": "x", "brand": "어제 커피", "menu": "", "mg": 202, "timeMin": 1260, "loggedAtMs": y}]})
        g.click('[data-drink-id="mega-americano"]'); g.click("#btn-add-tray"); g.wait_for_timeout(200); g.click("#btn-act-open-curve"); g.wait_for_timeout(200)
        t = g.inner_text("#tray-body"); k = re.search(r"거의 풀리는 시각 \(25mg 아래\)\s*(내일 )?(\d\d:\d\d)", t)
        ok("236mg" in t and "어제 1잔" in t and k and f"도달: {k[1] or ''}{k[2]}" in t, f"어제 잔 {k and k[0]}")

        # 공유 링크는 내 기록을 덮어쓰지 않음
        mine = {"bedtimeMin": 1410, "tray": [{"id": "x", "brand": "내 커피", "menu": "", "mg": 50, "timeMin": 600, "loggedAtMs": datetime.datetime(2026, 12, 28, 10, tzinfo=KST).timestamp() * 1000}]}
        g = page(14, saved=mine, query="?t=720:150")
        row(g, "레드불")
        ok([x["brand"] for x in saved_of(g)["tray"]] == ["내 커피"], "공유 링크를 보기만 함"); drink(g)
        ok([x["brand"] for x in saved_of(g)["tray"]][0] == "내 커피" and len(saved_of(g)["tray"]) == 2, "공유 링크에서 마셔도 내 기록에 더해짐")

        # 탁자 시계를 눌러도 제목 유지
        g = page(14)
        g.evaluate("document.getElementById('bedroom-canvas').scrollIntoView({block:'center'})")
        x = g.evaluate("""() => { const c = document.getElementById('bedroom-canvas'), r = c.getBoundingClientRect(), [x, y, w, h] = c.dataset.clockBox.split(',').map(Number); return [r.left + x + w * 0.65, r.top + y + h * 0.5]; }""")
        g.mouse.click(*x); g.wait_for_timeout(300)
        ok(name(g) == "아직 마신 것이 없습니다", f"탁자 시계 뒤 제목 {name(g)}")

        # 키보드
        g = page(14)
        g.locator(".paper-row").first.focus(); g.keyboard.press("Enter"); g.wait_for_timeout(150)
        ok(g.evaluate("document.activeElement.className").startswith("paper-row"), "음료를 고른 뒤 초점 유지")
        g.focus("#btn-act-drink"); g.keyboard.press("Enter"); g.wait_for_timeout(150)
        ok(g.evaluate("document.activeElement.id") == "btn-act-open-curve", "마신 뒤 초점은 내 현황")
        g.keyboard.press("Enter"); g.wait_for_timeout(200)
        for _ in range(25):
            g.keyboard.press("Tab")
        ok(g.evaluate("document.getElementById('tray-backdrop').contains(document.activeElement)"), "Tab이 창 안에 머묾")

        # 열어 둔 화면
        g = page(14); g.clock.fast_forward("02:00:00"); g.wait_for_timeout(200)
        ok("16:0" in g.inner_text("#drink-time-display"), f"2시간 뒤 지금 {g.inner_text('#drink-time-display')}")
        b.close()
    srv.shutdown()
    assert not FAILS, "\n".join(FAILS)
    print("화면 일치 검사 통과")


if __name__ == "__main__":
    main()
