#!/usr/bin/env python3
"""End-to-end headless browser test & screenshot capture for '불 꺼질 시간' v10."""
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
            pw_cache = pathlib.Path.home() / ".cache" / "ms-playwright"
            exe_cands = sorted(
                pw_cache.glob("chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell")
            ) or sorted(
                pw_cache.glob("chromium-*/chrome-linux64/chrome")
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
            page.wait_for_timeout(350)
            check_layout(page, "desktop-1280")

            # Verify 47 items & 6-item ticker
            assert page.locator(".drink-card").count() == 47, "47종 카드 누락"
            assert page.locator('.ticker-track .ticker-item:not([aria-hidden="true"])').count() == 6, "6건 티커 불일치"
            page.screenshot(path=str(SHOTS / "desktop-home.png"), full_page=False)

            # Optional 1-tap AI Recommendation Simulation inside Calculator Status Strip
            page.locator("#btn-ai-sim-toggle").click()
            page.wait_for_timeout(450)
            assert page.locator("#tray-count").inner_text() == "4", "AI 추천 조합 4건 합산 실패"
            assert "115mg" in page.locator("#my-status-strip").inner_text()
            page.locator("#stage-shell").scroll_into_view_if_needed()
            page.wait_for_timeout(250)
            page.screenshot(path=str(SHOTS / "desktop-dawn.png"), full_page=False)

            # Open Nightstand Bedside Clock Modal + 3s preview
            page.locator("#btn-nightstand-mode").click()
            page.wait_for_selector("#nightstand-clock")
            page.wait_for_timeout(200)
            page.locator("#btn-ns-preview").click()
            page.wait_for_timeout(3400)
            assert "소등 완료" in page.locator("#ns-status-line").inner_text(), "협탁 시계 3초 소등 미리보기 실패"
            page.screenshot(path=str(SHOTS / "desktop-nightstand-clock.png"), full_page=False)
            page.locator("#ns-close").click()
            page.wait_for_timeout(150)

            # Exit AI simulation -> cleanly restores previous user tray (0)
            page.locator("#btn-ai-sim-exit").click()
            page.wait_for_timeout(200)
            assert page.locator("#tray-count").inner_text() == "0", "내 기록으로 돌아가기 복구 실패"

            # Pull cord -> lights off 0mg alternative AND assert 0px button position shift!
            btn_boxes_before = page.evaluate(
                """() => ['#btn-tug-switch', '#btn-nightstand-mode', '#btn-stage-detail'].map(sel => {
                    const r = document.querySelector(sel).getBoundingClientRect();
                    return { x: Math.round(r.left), y: Math.round(r.top) };
                })"""
            )
            page.locator("#btn-tug-switch").click()
            page.wait_for_timeout(450)
            assert "소등 가능" in page.locator("#stage-status-pill").inner_text()
            btn_boxes_after = page.evaluate(
                """() => ['#btn-tug-switch', '#btn-nightstand-mode', '#btn-stage-detail'].map(sel => {
                    const r = document.querySelector(sel).getBoundingClientRect();
                    return { x: Math.round(r.left), y: Math.round(r.top) };
                })"""
            )
            for b0, b1 in zip(btn_boxes_before, btn_boxes_after):
                assert abs(b0["x"] - b1["x"]) <= 1 and abs(b0["y"] - b1["y"]) <= 1, f"버튼 위치 이동 발생: {b0} -> {b1}"
            page.screenshot(path=str(SHOTS / "desktop-lightsout.png"), full_page=False)

            # Search alias & ranking ("스벅" -> 스타벅스 before 스타벅스 디카페인)
            page.locator("#search-input").fill("스벅")
            assert page.locator(".drink-card").count() >= 2
            first_sb = page.locator(".drink-card .card-brand").first.inner_text()
            assert first_sb == "스타벅스", f"Expected 스타벅스 first, got {first_sb}"
            page.locator("#search-input").fill("판콜")
            assert page.locator(".drink-card").count() >= 1
            page.locator("#search-input").fill("")

            # Item 18: Teen daily limit exceeded (60kg = 150mg) must NOT show '소등 가능'
            page.goto(f"{base}/?at=480&bed=1410&prof=teen", wait_until="networkidle")
            page.wait_for_selector(".drink-card")
            paik_cls = page.locator('[data-drink-id="paik-americano"]').get_attribute("class")
            assert "lamp-on" in paik_cls and "lamp-off" not in paik_cls, f"Item 18 실패: {paik_cls}"

            # Item 14: Shared tray URL (?t=900:236&drink=redbull-original) -> ~92mg
            page.goto(f"{base}/?drink=redbull-original&at=900&bed=1410&t=900:236", wait_until="networkidle")
            page.wait_for_selector("#drink-drawer .verdict-main")
            verdict_txt = page.locator("#drink-drawer .verdict-main").inner_text()
            assert "92mg" in verdict_txt, f"Item 14 공유 링크 누적 반영 실패: {verdict_txt}"

            # Item 16: Browser Back closes drawer instead of leaving site
            page.go_back()
            page.wait_for_timeout(200)
            assert page.locator("#drawer-backdrop").is_hidden(), "Item 16: 뒤로가기로 서랍이 닫히지 않음"
            ctx.close()

            # 2. Mobile 390x844 full flow + horizontal shelf check + B16 static drink page check
            ctx = browser.new_context(viewport={"width": 390, "height": 844})
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(f"mobile pageerror: {e}"))
            page.on("console", lambda m: errors.append(f"mobile console.{m.type}: {m.text}") if m.type == "error" else None)
            page.goto(f"{base}/?at=960&bed=1410", wait_until="networkidle")
            page.wait_for_selector(".drink-card")
            page.wait_for_timeout(350)
            check_layout(page, "mobile-390")
            mobile_h = page.evaluate("() => document.documentElement.scrollHeight")
            # Mobile-only horizontal shelves keep total vertical height super compact
            assert mobile_h < 6000, f"모바일 세로 높이가 너무 김: {mobile_h}px"
            page.screenshot(path=str(SHOTS / "mobile-home.png"), full_page=False)

            # Verify horizontal shelf display on mobile
            shelf_disp = page.evaluate("() => getComputedStyle(document.querySelector('.cooler-row')).display")
            assert shelf_disp == "flex", f"모바일 가로 선반 미적용: {shelf_disp}"

            # Item 15: Vertical touch scroll over range slider must NOT change bedtime
            bed_after_scroll = page.evaluate(
                """() => {
                    const el = document.getElementById('bed-range');
                    const r = el.getBoundingClientRect();
                    const cx = r.left + r.width * 0.5;
                    const cy = r.top + r.height * 0.5;
                    const mkTouch = (x, y) => new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
                    el.dispatchEvent(new TouchEvent('touchstart', { touches: [mkTouch(cx, cy)], changedTouches: [mkTouch(cx, cy)], bubbles: true }));
                    el.value = '1320';
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                    el.dispatchEvent(new TouchEvent('touchmove', { touches: [mkTouch(cx + 2, cy - 35)], changedTouches: [mkTouch(cx + 2, cy - 35)], bubbles: true }));
                    el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [mkTouch(cx + 2, cy - 35)], bubbles: true }));
                    return el.value;
                }"""
            )
            assert bed_after_scroll == "1410", f"Item 15 실패: {bed_after_scroll}"

            # Open Mega Coffee drawer & check medicine pharmacy notice on Panpyrin Q
            page.locator('[data-drink-id="mega-americano"]').click()
            page.wait_for_selector("#drink-drawer .decay-svg")
            assert page.locator("#drink-drawer .swap-item").count() >= 2
            page.screenshot(path=str(SHOTS / "mobile-drawer.png"), full_page=False)
            page.locator("#btn-add-tray").click()
            page.locator("#drawer-close").click()
            page.wait_for_timeout(200)
            page.locator("#my-status-strip").scroll_into_view_if_needed()
            page.wait_for_timeout(150)
            page.screenshot(path=str(SHOTS / "mobile-status-strip.png"), full_page=False)

            page.locator('[data-drink-id="panpyrin-q"]').click()
            page.wait_for_selector("#drink-drawer .science-callout")
            assert "약사·의사와 상담" in page.locator("#drink-drawer").inner_text()
            assert page.locator("#drink-drawer .swap-item").count() == 0, "의약품에 자동 음료 교체 버튼이 뜨면 안 됨"
            page.locator("#drawer-close").click()

            # B16 regression guard
            page.goto(f"{base}/drink/mega-americano/", wait_until="networkidle")
            assert page.locator(".static-page .hero-sub").is_visible()
            assert "236mg" in page.locator(".static-page .hero-sub").inner_text()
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
    print(f"E2E 브라우저 검증 100% 통과 (320/360/390/1280px, 모바일 높이 {mobile_h}px, 가로 선반, 일출 창문, 협탁 시계, 14/15/16/18/B16 통과)")


if __name__ == "__main__":
    main()
