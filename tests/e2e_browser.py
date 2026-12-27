#!/usr/bin/env python3
"""End-to-end headless browser test & screenshot capture for '불 꺼질 시간'."""
import functools
import http.server
import pathlib
import socketserver
import threading
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
SHOTS = ROOT / "docs" / "img"
SHOTS.mkdir(parents=True, exist_ok=True)


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def start_server():
    handler = functools.partial(QuietHandler, directory=str(SITE))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, port


def check_layout(page, label):
    overflow = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
    assert overflow <= 1, f"[{label}] 가로 스크롤 발생: {overflow}px"
    small_btns = page.evaluate(
        """() => {
            const els = Array.from(document.querySelectorAll('button, .primary-btn, .secondary-btn'));
            return els.filter(el => {
                const r = el.getBoundingClientRect();
                return r.width > 0 && r.height > 0 && r.height < 43.5;
            }).map(el => ({ text: el.textContent.trim().slice(0,20), h: Math.round(el.getBoundingClientRect().height) }));
        }"""
    )
    assert len(small_btns) == 0, f"[{label}] 44px 미만 버튼 발견: {small_btns}"


def main():
    httpd, port = start_server()
    base = f"http://127.0.0.1:{port}"
    errors = []

    try:
        with sync_playwright() as p:
            exe_cands = sorted(
                pathlib.Path("~/.cache/ms-playwright").glob("chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell")
            ) or sorted(
                pathlib.Path("~/.cache/ms-playwright").glob("chromium-*/chrome-linux64/chrome")
            )
            launch_kw = {"headless": True, "args": ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"]}
            if exe_cands:
                launch_kw["executable_path"] = str(exe_cands[-1])
            browser = p.chromium.launch(**launch_kw)

            # 1. Desktop 1280x800
            ctx = browser.new_context(viewport={"width": 1280, "height": 800})
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(f"desktop pageerror: {e}"))
            page.on("console", lambda m: errors.append(f"desktop console.{m.type}: {m.text}") if m.type == "error" else None)
            page.goto(f"{base}/?at=960&bed=1410", wait_until="networkidle")
            page.wait_for_selector(".drink-card")
            page.wait_for_timeout(300)
            check_layout(page, "desktop-1280")
            cards = page.locator(".drink-card").count()
            assert cards == 39, f"Expected 39 cards, got {cards}"
            page.screenshot(path=str(SHOTS / "desktop-home.png"), full_page=False)

            # Test editorial ticker pause/play control and clicking a ticker item
            page.locator("#btn-ticker-toggle").click()
            assert page.locator("#btn-ticker-toggle").inner_text() == "재생"
            page.locator('#ai-ticker-bar .ticker-item[data-scene-id="mega-americano"]').first.click()
            page.wait_for_timeout(180)
            assert "불 못 끔" in page.locator("#stage-status-pill").inner_text()

            # Test nickname search: '메가커피' and '스벅' MUST find drinks!
            page.locator("#search-input").fill("메가커피")
            assert page.locator(".drink-card").count() >= 1, "'메가커피' 검색 실패"
            page.locator("#search-input").fill("스벅")
            assert page.locator(".drink-card").count() >= 2, "'스벅' 검색 실패"
            page.locator("#search-input").fill("")

            # Tug pull-cord switch -> room goes dark, stars appear!
            page.locator("#btn-tug-switch").click()
            page.wait_for_timeout(650)
            assert "소등 가능" in page.locator("#stage-status-pill").inner_text()
            page.screenshot(path=str(SHOTS / "desktop-lightsout.png"), full_page=False)

            # Test past-bedtime bug fix: 23:35 drinking with 23:30 bedtime MUST NOT say all 39 safe!
            page.goto(f"{base}/?at=1415&bed=1410", wait_until="networkidle")
            page.wait_for_selector(".drink-card")
            page.locator("#btn-ticker-toggle").click()
            page.locator('#ai-ticker-bar .ticker-item[data-scene-id="mega-americano"]').first.click()
            page.wait_for_timeout(150)
            assert "불 못 끔" in page.locator("#stage-status-pill").inner_text(), "취침 시각 5분 경과 시 오판 버그 재발"
            page.goto(f"{base}/?at=960&bed=1410", wait_until="networkidle")
            page.wait_for_selector(".drink-card")

            # Scroll to Night Audit & interactive 21:00 add-on simulator
            page.locator("#night-audit-section").scroll_into_view_if_needed()
            page.wait_for_timeout(200)
            assert "밀림" in page.locator("#night-sim-result").inner_text()
            page.screenshot(path=str(SHOTS / "desktop-night-audit.png"), full_page=False)
            page.locator('[data-night-id="osulloc-chamomile"]').click()
            page.wait_for_timeout(120)
            assert "+0분" in page.locator("#night-sim-result").inner_text()

            # Check SEO subpages
            page.goto(f"{base}/q/cafes-transactional-general/", wait_until="networkidle")
            assert "저가 커피" in page.title()
            page.goto(f"{base}/drink/mega-americano/", wait_until="networkidle")
            assert "236mg" in page.title()
            ctx.close()

            # 2. Mobile 390x844 full user flow
            ctx = browser.new_context(viewport={"width": 390, "height": 844})
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(f"mobile pageerror: {e}"))
            page.on("console", lambda m: errors.append(f"mobile console.{m.type}: {m.text}") if m.type == "error" else None)
            page.goto(f"{base}/?at=960&bed=1410", wait_until="networkidle")
            page.wait_for_selector(".drink-card")
            page.wait_for_timeout(300)
            check_layout(page, "mobile-390")

            # Verify live bedtime dial changes safe count
            before_txt = page.locator("#live-summary-text").inner_text()
            page.screenshot(path=str(SHOTS / "mobile-home.png"), full_page=False)

            # Scroll to cooler shelves for visual verification
            page.locator("#shelf-grid").scroll_into_view_if_needed()
            page.wait_for_timeout(200)
            page.screenshot(path=str(SHOTS / "mobile-shelf.png"), full_page=False)

            # Open Mega Coffee drawer (should be lamp-on at 16:00 -> 23:30)
            page.locator('[data-drink-id="mega-americano"]').click()
            page.wait_for_selector("#drink-drawer .decay-svg")
            assert page.locator("#drink-drawer .swap-item").count() >= 1, "대안 음료가 표시되지 않음"
            page.screenshot(path=str(SHOTS / "mobile-drawer.png"), full_page=False)

            # Add to today's tray -> switches cleanly to 'tray' mode (1 cup, no double counting!) & updates status strip
            page.locator("#btn-add-tray").click()
            assert page.locator("#tray-count").inner_text() == "1"
            assert page.locator('[data-drawer-mode="tray"]').is_visible()
            assert "오늘 마신 잔 기준 (1잔" in page.locator('[data-drawer-mode="tray"]').inner_text()

            # Switch to '+1잔 더 마실 경우' -> verify dynamic X-axis shifts further right
            page.locator('[data-drawer-mode="plus"]').click()
            page.wait_for_timeout(120)
            assert "50mg 해제" in (page.locator("#drink-drawer .decay-svg").text_content() or "")

            # Tap first safe swap alternative
            page.locator("#drink-drawer .swap-item").first.click()
            page.wait_for_timeout(150)

            # Close drawer -> verify live personal status strip on main page!
            page.locator("#drawer-close").click()
            page.locator("#my-status-strip").scroll_into_view_if_needed()
            page.wait_for_timeout(150)
            assert "오늘 내 카페인" in page.locator("#my-status-strip").inner_text()
            page.screenshot(path=str(SHOTS / "mobile-status-strip.png"), full_page=False)

            page.locator("#btn-tray-open").click()
            page.wait_for_selector("#tray-drawer .limit-meter")
            page.screenshot(path=str(SHOTS / "mobile-tray.png"), full_page=False)
            page.locator("#tray-close").click()

            # Change bedtime to 01:00 and verify summary updates
            page.locator('[data-bed="1500"]').click()
            after_txt = page.locator("#live-summary-text").inner_text()
            assert after_txt != before_txt, "취침 시각 변경 후 요약이 갱신되지 않음"

            # Empty search & reset
            page.locator("#search-input").fill("존재하지않는음료XYZ")
            page.wait_for_selector("#btn-reset-filter")
            page.locator("#btn-reset-filter").click()
            assert page.locator(".drink-card").count() == 39
            ctx.close()

            # 3. Small mobile viewports: 360x740 & 320x568
            for w, h in ((360, 740), (320, 568)):
                ctx = browser.new_context(viewport={"width": w, "height": h})
                page = ctx.new_page()
                page.goto(f"{base}/?at=960&bed=1410", wait_until="networkidle")
                page.wait_for_selector(".drink-card")
                check_layout(page, f"mobile-{w}")
                ctx.close()

            browser.close()
    finally:
        httpd.shutdown()

    assert not errors, f"브라우저 오류 발생: {errors}"
    print("E2E 브라우저 검증 100% 통과 (320/360/390/1280px, 콘솔 오류 0, 가로 밀림 0, 44px 이상 버튼 통과)")


if __name__ == "__main__":
    main()
