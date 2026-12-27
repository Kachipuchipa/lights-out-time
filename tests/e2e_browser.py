#!/usr/bin/env python3
"""End-to-end headless browser test & screenshot capture for '불 꺼질 시간' v8."""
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
            page.wait_for_selector(".drink-row")
            page.wait_for_timeout(250)
            check_layout(page, "desktop-1280")

            # ACT 1: Moonwalk Reveal
            page.locator("#btn-reveal-check").click()
            page.wait_for_timeout(450)
            assert "후발효차" in page.locator("#reveal-result").inner_text()
            page.screenshot(path=str(SHOTS / "desktop-home.png"), full_page=False)

            # ACT 2: Ingredient Scanner
            page.locator("#scanner-section").scroll_into_view_if_needed()
            page.locator('[data-sample="moonwalk"]').click()
            page.wait_for_timeout(150)
            assert "카페인 함유 원료" in page.locator("#scanner-output").inner_text()
            page.screenshot(path=str(SHOTS / "desktop-scanner.png"), full_page=False)
            page.locator('[data-sample="rooibos"]').click()
            page.wait_for_timeout(100)
            assert "찾지 못했습니다" in page.locator("#scanner-output").inner_text()

            # ACT 3: 6-AI Compare
            page.locator("#compare-section").scroll_into_view_if_needed()
            page.wait_for_timeout(150)
            assert page.locator(".compare-card").count() == 6
            page.screenshot(path=str(SHOTS / "desktop-compare.png"), full_page=False)

            # ACT 4: Search & Shared Tray URL round-trip (B4)
            page.locator("#search-input").fill("스벅")
            assert page.locator(".drink-row").count() >= 2
            # Regular Starbucks Americano must appear BEFORE Decaf
            first_sb = page.locator(".drink-row .row-brand").first.inner_text()
            assert first_sb == "스타벅스", f"Expected 스타벅스 first, got {first_sb}"
            page.locator("#search-input").fill("메가커피")
            assert page.locator(".drink-row").count() >= 1
            page.locator("#search-input").fill("")

            # Shared tray URL (?t=900:236&drink=redbull-original) -> matches ~92mg, NOT 19mg!
            page.goto(f"{base}/?drink=redbull-original&at=900&bed=1410&t=900:236", wait_until="networkidle")
            page.wait_for_selector("#drink-drawer .verdict-main")
            verdict_txt = page.locator("#drink-drawer .verdict-main").inner_text()
            assert "92mg" in verdict_txt, f"B4 공유 링크 누적 반영 실패: {verdict_txt}"
            ctx.close()

            # 2. Mobile 390x844 full flow + B16 static drink page check
            ctx = browser.new_context(viewport={"width": 390, "height": 844})
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(f"mobile pageerror: {e}"))
            page.on("console", lambda m: errors.append(f"mobile console.{m.type}: {m.text}") if m.type == "error" else None)
            page.goto(f"{base}/?at=960&bed=1410", wait_until="networkidle")
            page.wait_for_selector(".drink-row")
            page.wait_for_timeout(250)
            check_layout(page, "mobile-390")
            mobile_height = page.evaluate("() => document.documentElement.scrollHeight")
            assert mobile_height < 6000, f"모바일 길이가 너무 김: {mobile_height}px"
            page.locator("#btn-reveal-check").click()
            page.wait_for_timeout(350)
            page.screenshot(path=str(SHOTS / "mobile-home.png"), full_page=False)

            # Open Mega Coffee drawer
            page.locator('[data-drink-id="mega-americano"]').click()
            page.wait_for_selector("#drink-drawer .decay-svg")
            assert page.locator("#drink-drawer .swap-item").count() >= 2
            page.screenshot(path=str(SHOTS / "mobile-drawer.png"), full_page=False)

            # Add to today's tray & close
            page.locator("#btn-add-tray").click()
            assert page.locator("#tray-count").inner_text() == "1"
            page.locator("#drawer-close").click()
            page.wait_for_timeout(150)

            # B16 regression guard: static /drink/mega-americano/ MUST show 236mg visibly on mobile!
            page.goto(f"{base}/drink/mega-americano/", wait_until="networkidle")
            assert page.locator(".static-page .hero-sub").is_visible(), "B16: 모바일 음료 페이지 .hero-sub 숨겨짐"
            assert "236mg" in page.locator(".static-page .hero-sub").inner_text()
            ctx.close()

            # 3. Small mobile viewports: 360x740 & 320x568
            for w, h in ((360, 740), (320, 568)):
                ctx = browser.new_context(viewport={"width": w, "height": h})
                page = ctx.new_page()
                page.goto(f"{base}/?at=960&bed=1410", wait_until="networkidle")
                page.wait_for_selector(".drink-row")
                check_layout(page, f"mobile-{w}")
                ctx.close()

            browser.close()
    finally:
        httpd.shutdown()

    assert not errors, f"브라우저 오류 발생: {errors}"
    print(f"E2E 브라우저 검증 100% 통과 (320/360/390/1280px, 모바일 전체 높이 {mobile_height}px, 콘솔 오류 0, 가로 밀림 0, 44px 이상 버튼 통과)")


if __name__ == "__main__":
    main()
