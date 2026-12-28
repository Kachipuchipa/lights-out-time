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

            # 1. Desktop 1280x800 — Clean landing with Fading AI Answer Paper + Unobstructed Bedroom
            ctx = browser.new_context(viewport={"width": 1280, "height": 800})
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(f"desktop pageerror: {e}"))
            page.on("console", lambda m: errors.append(f"desktop console.{m.type}: {m.text}") if m.type == "error" else None)

            # First verify default landing '/' opens at REAL current clock time with 5 clean AI recommendation lines
            page.goto(f"{base}/", wait_until="networkidle")
            page.wait_for_selector(".paper-row")
            page.wait_for_timeout(300)
            check_layout(page, "desktop-landing")
            assert page.locator(".paper-row").count() == 5, "첫 종이 5개 품목 누락"
            assert "is-active" in (page.locator("#btn-drink-now").get_attribute("class") or ""), "초기 시각이 실제 지금 시각이 아님"

            # Tap 1-click '22:30' night preview -> 3-tier: 2 위험(crossed out), 2 주의(no strike), 1 괜찮음!
            page.locator("#btn-drink-night").click()
            page.wait_for_timeout(350)
            assert page.locator(".paper-row.is-faded.is-danger").count() == 2, "22:30 위험(50mg+) 취소선 2개 불일치"
            assert page.locator(".paper-row.is-caution").count() == 2, "22:30 주의(25~50mg) 2개 불일치"
            assert page.locator(".paper-row.is-safe").count() == 1, "22:30 괜찮음(0mg) 1개 불일치"
            # Nothing drunk and nothing tapped yet -> lamp stays OFF, no 마시기 button, no preselected can
            assert "아직 마신 것이 없습니다" in page.locator("#stage-drink-name").inner_text(), "처음부터 음료가 골라져 있음"
            assert "괜찮음" in page.locator("#stage-status-pill").inner_text(), "아무것도 안 마셨는데 불이 켜져 있음"
            assert page.locator("#btn-act-drink").count() == 0, "고르기 전에 마시기 버튼이 보임"
            page.locator(".paper-row", has_text="레드불").click()
            page.wait_for_timeout(250)
            assert "위험" in page.locator("#stage-status-pill").inner_text(), "22:30 레드불 판정은 '위험'이어야 함"
            assert "잠들기 어려울 수 있어요" in page.locator("#paper-verdict-text").inner_text(), "위험 판정에 수면 맥락 문구 누락"
            assert page.locator("#btn-act-drink").is_visible(), "마시기 버튼 미표시"
            assert page.locator("#btn-act-swap").count() == 0, "어색한 교체 버튼이 남아 있으면 안 됨"
            assert page.locator("#btn-act-open-curve").count() == 0, "마시기 전에는 내 현황 버튼이 없어야 함"
            assert page.locator("#sip-control-box").is_visible(), "마실 양 막대 미표시"
            visible_q_links = page.evaluate(
                """() => Array.from(document.querySelectorAll('a[href*="genrank.com/ko-kr/q/"]'))
                    .filter(a => a.getBoundingClientRect().width > 0 && a.getBoundingClientRect().height > 0).length"""
            )
            assert visible_q_links >= 12, f"보이는 GenRank 질문 링크 부족: {visible_q_links}"
            page.screenshot(path=str(SHOTS / "desktop-home.png"), full_page=False)

            # Reduce the amount -> 마시기 -> lamp OFF (괜찮음) + logged (1) + 내 해독 곡선 appears -> clear tray back to 0
            page.evaluate("() => { const el = document.getElementById('sip-range'); el.value = '100'; el.dispatchEvent(new Event('input', { bubbles: true })); }")
            page.wait_for_timeout(200)
            page.locator("#btn-act-drink").click()
            page.wait_for_timeout(350)
            assert "괜찮음" in page.locator("#stage-status-pill").inner_text(), "100mL 마시기 뒤 괜찮음 전환 실패"
            assert page.locator("#tray-count").inner_text() == "1", "마시기 저장 실패"
            assert page.locator("#btn-act-open-curve").is_visible(), "마신 뒤 내 해독 곡선 버튼 미표시"
            assert page.locator("#btn-act-drink").count() == 0, "마신 직후 마시기 버튼이 남아 있음"
            page.evaluate("() => localStorage.clear()")
            page.goto(f"{base}/", wait_until="networkidle")
            page.locator("#btn-drink-night").click()
            page.locator(".paper-row", has_text="레드불").click()
            page.wait_for_timeout(300)

            # Drag interactive sip-cutoff slider down to 40% -> bedroom lamp clicks OFF (괜찮음)!
            page.evaluate(
                """() => {
                    const el = document.getElementById('sip-range');
                    el.value = '100';
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                }"""
            )
            page.wait_for_timeout(450)
            assert "괜찮음" in page.locator("#stage-status-pill").inner_text(), "남김선 드래그 소등 실패"

            # Click caution drink at 18:00 (~29mg at 23:30) -> 3-tier MUST say '주의' (NO strikethrough)!
            page.evaluate(
                """() => {
                    const el = document.getElementById('drink-range');
                    el.value = '1080';
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                }"""
            )
            page.wait_for_timeout(200)
            assert page.locator(".paper-row.is-caution").count() >= 1, "18:00 주의(25~50mg) 항목 누락"
            assert page.locator(".paper-row.is-faded").count() == 0, "18:00에는 50mg+ 위험 취소선이 없어야 함"
            page.locator(".paper-row.is-caution").first.click()
            page.wait_for_timeout(200)
            assert "주의" in page.locator("#stage-status-pill").inner_text(), "18:00 29mg 구간은 '주의'여야 함"

            # Click surviving 0mg drink ('광동 비타500') -> stays 괜찮음 & NO unverified 355mL; switch to Paper 2/2
            page.locator(".paper-row.is-safe").last.click()
            page.wait_for_timeout(300)
            assert "괜찮음" in page.locator("#stage-status-pill").inner_text()
            assert "355mL" not in page.locator("#stage-drink-name").inner_text(), "비타500에 없는 355mL 표기가 들어가면 안 됨"
            page.locator("#btn-next-paper").click()
            page.wait_for_timeout(250)
            assert page.locator(".paper-row").count() == 3, "둘째 종이(네이버 브리핑 3개) 전환 실패"

            # Bug #4 regression: Paper 2 '핫식스 글로우(80mg)' -> Nightstand clock shows 80mg 핫식스 글로우, NOT 100mg 더킹!
            page.locator("#btn-drink-night").click()
            page.locator(".paper-row").first.click()
            page.wait_for_timeout(200)
            page.locator("#btn-nightstand-mode").click()
            page.wait_for_selector("#nightstand-clock")
            page.wait_for_timeout(200)
            ns_txt = page.locator("#nightstand-clock").inner_text()
            assert "핫식스 글로우" in ns_txt and "80mg" in ns_txt, f"Bug #4 실패(다른 음료 표시): {ns_txt}"
            assert "더킹" not in ns_txt and "100mg" not in ns_txt, f"Bug #4 실패(100mg 더킹 노출): {ns_txt}"
            page.locator("#ns-close").click()
            page.wait_for_timeout(150)

            # Bug #2 & #3 regression: Log Red Bull at real current time -> non-zero mg, AND AI sim + half-life 6.5h must NOT overwrite saved user tray!
            page.goto(f"{base}/", wait_until="networkidle")
            page.locator(".paper-row", has_text="레드불").click()
            page.locator("#btn-act-drink").click()
            page.wait_for_timeout(200)
            strip_txt = page.locator("#my-status-strip").inner_text()
            assert "현재 체내 잔량\n0mg" not in strip_txt and "0mg\n누적" not in strip_txt, f"Bug #2 실패(방금 기록했는데 0mg): {strip_txt}"
            page.locator("#btn-ai-sim-toggle").click()
            page.wait_for_timeout(200)
            page.locator("#profile-summary").click()
            page.locator('[data-hl="6.5"]').click()
            page.wait_for_timeout(150)
            saved_tray_len = page.evaluate("() => JSON.parse(localStorage.getItem('lightsout_caffeine_v2') || '{}').tray?.length || 0")
            assert saved_tray_len == 1, f"Bug #3 실패(예시 중 반감기 변경이 사용자 기록을 덮어씀): saved={saved_tray_len}"
            page.evaluate("() => localStorage.clear()")

            # Explicit afternoon URL (?at=960&bed=1410) -> Mega Coffee 83mg + Braun bedside clock step-by-step
            page.goto(f"{base}/?at=960&bed=1410", wait_until="networkidle")
            page.wait_for_selector(".drink-card")
            page.wait_for_timeout(350)
            check_layout(page, "desktop-1280")

            # Verify 47 items & initial Mega Coffee radial lit state at 16:00
            assert page.locator(".drink-card").count() == 47, "47종 카드 누락"
            assert "메가MGC커피" in page.locator("#stage-drink-name").inner_text(), "16:00 초기 선택 메가커피 불일치"
            assert "위험" in page.locator("#stage-status-pill").inner_text(), "초기 상태 위험 불일치"

            # Interactive Braun bedside clock inside bedroom canvas: tap +1h step-by-step
            # Must NEVER swap drink AND must keep 0px shift on all 3 stage buttons!
            btn_boxes_before = page.evaluate(
                """() => ['#btn-time-play', '#btn-nightstand-mode', '#btn-stage-detail'].map(sel => {
                    const r = document.querySelector(sel).getBoundingClientRect();
                    return { x: Math.round(r.left), y: Math.round(r.top) };
                })"""
            )
            clock_box = page.evaluate(
                """() => {
                    const c = document.getElementById('bedroom-canvas');
                    const r = c.getBoundingClientRect();
                    const [x, y, w, h] = (c.dataset.clockBox || '').split(',').map(Number);
                    return { cx: r.left + x + w * 0.65, cy: r.top + y + h * 0.5, lx: r.left + x + w * 0.14 };
                }"""
            )
            assert clock_box["cx"] > 0 and clock_box["cy"] > 0, f"탁자 시계 좌표 없음: {clock_box}"

            # Step +4 hours (23:30 -> 03:30, ~48mg, medium radial lamp pool -> 주의!)
            for _ in range(4):
                page.mouse.click(clock_box["cx"], clock_box["cy"])
                page.wait_for_timeout(120)
            page.wait_for_timeout(450)
            assert "메가MGC커피" in page.locator("#stage-drink-name").inner_text(), "시계 클릭 시 음료가 바뀌면 안 됨"
            assert "03:30" in page.locator("#stage-drink-sub").inner_text(), "시계 +4시간 반영 실패"
            assert "주의" in page.locator("#stage-status-pill").inner_text(), "03:30 48mg은 25~50mg 구간이므로 '주의'여야 함"
            page.screenshot(path=str(SHOTS / "desktop-mid.png"), full_page=False)

            # Step +5 more hours (03:30 -> 08:30, ~24mg < 25mg, radial lamp completely OFF -> 괜찮음!)
            for _ in range(5):
                page.mouse.click(clock_box["cx"], clock_box["cy"])
                page.wait_for_timeout(120)
            page.wait_for_timeout(550)
            assert "괜찮음" in page.locator("#stage-status-pill").inner_text(), "08:30 괜찮음 도달 실패"
            assert "메가MGC커피" in page.locator("#stage-drink-name").inner_text(), "소등 후에도 선택 음료 유지 필요"
            assert page.locator("#btn-time-play").inner_text().strip() == "취침 시각으로"
            btn_boxes_after = page.evaluate(
                """() => ['#btn-time-play', '#btn-nightstand-mode', '#btn-stage-detail'].map(sel => {
                    const r = document.querySelector(sel).getBoundingClientRect();
                    return { x: Math.round(r.left), y: Math.round(r.top) };
                })"""
            )
            for b0, b1 in zip(btn_boxes_before, btn_boxes_after):
                assert abs(b0["x"] - b1["x"]) <= 1 and abs(b0["y"] - b1["y"]) <= 1, f"버튼 위치 이동 발생: {b0} -> {b1}"
            page.screenshot(path=str(SHOTS / "desktop-lightsout.png"), full_page=False)

            # Click '취침 시각으로' -> resets cleanly back to 23:30 (83mg -> 위험)
            page.locator("#btn-time-play").click()
            page.wait_for_timeout(350)
            assert "위험" in page.locator("#stage-status-pill").inner_text(), "취침 시각 복귀 실패"

            # Test REAL continuous pointer drag on the 24-hour Circular Clock Hand (00:00 -> 06:00 -> 08:00 + fine +5m!)
            page.locator("#btn-edit-bed-time").click()
            page.wait_for_selector("#tp-dial-svg")
            dial_box = page.locator("#tp-dial-svg").bounding_box()
            cx = dial_box["x"] + dial_box["width"] / 2
            cy = dial_box["y"] + dial_box["height"] / 2
            # Drag smoothly from 3 o'clock (06:00) -> 4 o'clock (08:00) on the 24h ring!
            page.mouse.move(cx + 95, cy)
            page.mouse.down()
            page.mouse.move(cx + 82, cy + 48, steps=8)
            page.mouse.up()
            page.wait_for_timeout(150)
            dragged_bed = page.locator("#bed-display").inner_text().strip()
            assert dragged_bed.startswith("08:"), f"24시간 원형 시계 드래그 실패: {dragged_bed}"
            # Verify fine +5m stepper works on top of dragged position
            page.locator('[data-tp-step="5"]').click()
            page.wait_for_timeout(100)
            stepped_bed = page.locator("#bed-display").inner_text().strip()
            assert stepped_bed != dragged_bed, f"미세 +5분 조정 실패: {stepped_bed}"
            check_layout(page, "desktop-time-picker")
            page.screenshot(path=str(SHOTS / "desktop-time-picker.png"), full_page=False)
            page.locator('[data-tp-preset="1410"]').click()
            page.locator("#tp-close").click()
            page.wait_for_timeout(150)

            # Test top-level High-Craft Interactive Caffeine Decay Curve Modal
            page.locator("#btn-tray-open").click()
            page.wait_for_selector("#tray-body .curve-empty")
            assert page.locator("#tray-curve-host").count() == 0, "마신 것이 없는데 음료를 넣어 곡선을 그림"
            page.locator("#btn-curve-ai-sim").click()
            page.wait_for_selector("#tray-curve-host .interactive-decay-svg")
            page.wait_for_timeout(250)
            page.locator("#tray-curve-host [data-toggle-ghost]").click()
            page.wait_for_timeout(150)
            assert "4잔" in page.locator("#tray-body").inner_text(), "해독 곡선 모달 4잔 현황 미표시"
            check_layout(page, "desktop-curve-modal")
            page.screenshot(path=str(SHOTS / "desktop-curve-modal.png"), full_page=False)
            page.locator("#tray-close").click()
            page.wait_for_timeout(150)

            # Exit AI simulation -> cleanly restores previous user tray (0)
            page.locator("#btn-ai-sim-exit").click()
            page.wait_for_timeout(200)
            assert page.locator("#tray-count").inner_text() == "0", "내 기록으로 돌아가기 복구 실패"

            # Optional 1-tap AI Recommendation Simulation inside Calculator Status Strip (4 verified items -> 92mg)
            page.locator("#btn-ai-sim-toggle").click()
            page.wait_for_timeout(500)
            assert page.locator("#tray-count").inner_text() == "4", "AI 추천 조합 4건 합산 실패"
            assert "92mg" in page.locator("#my-status-strip").inner_text()
            page.locator("#stage-shell").scroll_into_view_if_needed()
            page.wait_for_timeout(300)
            page.screenshot(path=str(SHOTS / "desktop-dawn.png"), full_page=False)

            # Open Nightstand Bedside Clock Modal + 3s preview
            page.locator("#btn-nightstand-mode").click()
            page.wait_for_selector("#nightstand-clock")
            page.wait_for_timeout(200)
            page.locator("#btn-ns-preview").click()
            page.wait_for_timeout(3400)
            assert "소등 완료" in page.locator("#ns-status-line").inner_text(), "침실 시계 3초 소등 미리보기 실패"
            page.screenshot(path=str(SHOTS / "desktop-nightstand-clock.png"), full_page=False)
            page.locator("#ns-close").click()
            page.wait_for_timeout(150)

            # Exit AI simulation -> cleanly restores previous user tray (0)
            page.locator("#btn-ai-sim-exit").click()
            page.wait_for_timeout(200)
            assert page.locator("#tray-count").inner_text() == "0", "내 기록으로 돌아가기 복구 실패"

            # Search alias & ranking ("스벅" -> 스타벅스 before 스타벅스 디카페인)
            page.locator("#search-input").fill("스벅")
            assert page.locator(".drink-card").count() >= 2
            first_sb = page.locator(".drink-card .card-brand").first.inner_text()
            assert first_sb == "스타벅스", f"Expected 스타벅스 first, got {first_sb}"
            page.locator("#search-input").fill("판콜")
            assert page.locator(".drink-card").count() >= 1
            # Empty search result state check (UIStates.showEmptyResultState)
            page.locator("#search-input").fill("존재하지않는음료xyz")
            page.wait_for_timeout(150)
            assert page.locator('#status-banner[data-ui-state="empty"]').is_visible(), "빈 결과 안내 미표시"
            page.locator("#btn-reset-filter").click()
            page.wait_for_timeout(150)
            assert page.locator(".drink-card").count() == 47, "조건 초기화 버튼 미작동"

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
            page.goto(f"{base}/?at=1350&bed=1410", wait_until="networkidle")
            page.wait_for_selector(".paper-row")
            page.wait_for_timeout(350)
            check_layout(page, "mobile-390")
            # Verify Mobile First-Screen Rule (384/390x844):
            # Single-line title + Lamp + 4 Tabs + Slider + ALL 5 rows + Sip slider ABOVE 마시기 button ALL inside 844px!
            fold_check = page.evaluate(
                """() => {
                    const h1 = document.querySelector('.hero-title').getBoundingClientRect();
                    const lamp = document.getElementById('bedroom-canvas').getBoundingClientRect();
                    const slider = document.getElementById('drink-range').getBoundingClientRect();
                    const rows = document.querySelectorAll('.paper-row');
                    const lastRow = rows[rows.length - 1].getBoundingClientRect();
                    const sip = document.getElementById('sip-control-box').getBoundingClientRect();
                    const nextAct = document.getElementById('verdict-next-actions').getBoundingClientRect();
                    return {
                        h1H: Math.round(h1.height),
                        lampB: Math.round(lamp.bottom),
                        sliderB: Math.round(slider.bottom),
                        lastRowB: Math.round(lastRow.bottom),
                        sipTop: Math.round(sip.top),
                        sipB: Math.round(sip.bottom),
                        nextActTop: Math.round(nextAct.top),
                        nextActB: Math.round(nextAct.bottom),
                    };
                }"""
            )
            assert fold_check["h1H"] <= 30, f"모바일 제목이 2줄로 꺾임: {fold_check}"
            assert fold_check["sipTop"] < fold_check["nextActTop"], f"마실 양 막대가 마시기 버튼 위에 없음: {fold_check}"
            assert fold_check["sliderB"] < 844 and fold_check["lastRowB"] <= 844 and fold_check["sipB"] <= 844 and fold_check["nextActB"] <= 844, (
                f"모바일 첫 화면에 전등·막대·비타500·마실양·마시기 동시 노출 실패: {fold_check}"
            )
            mobile_h = page.evaluate("() => document.documentElement.scrollHeight")
            assert mobile_h < 6400, f"모바일 세로 높이가 너무 김: {mobile_h}px"
            page.screenshot(path=str(SHOTS / "mobile-home.png"), full_page=False)

            # Verify horizontal 2-row Braun cutoff ledger on mobile
            shelf_style = page.evaluate(
                """() => {
                    const cs = getComputedStyle(document.querySelector('.cooler-row'));
                    return { display: cs.display, overflowX: cs.overflowX, flow: cs.gridAutoFlow };
                }"""
            )
            assert shelf_style["display"] in ("flex", "grid") and shelf_style["overflowX"] == "auto", (
                f"모바일 가로 스크롤 시간표 미적용: {shelf_style}"
            )

            # v16: Verify 1-tap safe sip snap (110mL 맞춤), 3-tier coffee/medicine/tea tabs, and zero 기준 초과!
            page.locator("#btn-snap-safe-sip").click()
            page.wait_for_timeout(200)
            assert "괜찮음" in page.locator("#stage-status-pill").inner_text(), "110mL 맞춤 원탭 괜찮음 실패"
            # Switch to 저가 커피 tab -> 22:30 all 4 coffee chains 위험(crossed out), NO swap button!
            page.locator('[data-paper-tab="coffee"]').click()
            page.wait_for_timeout(200)
            assert page.locator(".paper-row.is-faded.is-danger").count() == 4, "저가 커피 4곳 22:30 위험 취소선 미표시"
            page.locator(".paper-row").first.click()
            page.wait_for_timeout(150)
            assert page.locator("#btn-act-swap").count() == 0, "교체 버튼이 남아 있으면 안 됨"
            # Switch to 감기약 tab (ChatGPT verbatim 3 products) -> ZERO strikethrough, NO sip slider!
            page.locator('[data-paper-tab="otc"]').click()
            page.wait_for_timeout(200)
            assert page.locator(".paper-row.is-faded").count() == 0, "감기약에 취소선이 그어지면 안 됨"
            assert page.locator(".paper-row.is-medicine").count() == 3, "감기약 3종 미표시"
            page.locator(".paper-row").first.click()
            page.wait_for_timeout(150)
            assert page.locator("#sip-control-box").is_hidden(), "감기약에 용량 줄이기 막대가 뜨면 안 됨"
            assert page.locator("#btn-act-detail").is_visible(), "감기약 식약처 안내 버튼 미표시"
            # Switch to 밤 휴식 차 tab (Gemini verbatim 5 products) -> ZERO strikethrough, 3 원재료 확인!
            page.locator('[data-paper-tab="tea"]').click()
            page.wait_for_timeout(200)
            assert page.locator(".paper-row.is-faded").count() == 0, "mg 미공개 차에 취소선이 그어지면 안 됨"
            assert page.locator(".paper-row.is-ingredient").count() == 3, "휴식 차 원재료 확인 3종 미표시"
            page.locator(".paper-row.is-ingredient").first.click()
            page.wait_for_timeout(150)
            assert "원재료 확인" in page.locator("#stage-status-pill").inner_text()
            assert page.locator("#btn-act-swap").count() == 0, "교체 버튼이 남아 있으면 안 됨"
            # Return cleanly to energy tab for remaining mobile tests
            page.locator('[data-paper-tab="energy"]').click()
            page.wait_for_timeout(150)

            # Verify Item 15 vertical touch scroll guard on drink-range scrubber
            drink_after_scroll = page.evaluate(
                """() => {
                    const el = document.getElementById('drink-range');
                    const r = el.getBoundingClientRect();
                    const cx = r.left + r.width * 0.5;
                    const cy = r.top + r.height * 0.5;
                    const mkTouch = (x, y) => new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
                    el.dispatchEvent(new TouchEvent('touchstart', { touches: [mkTouch(cx, cy)], changedTouches: [mkTouch(cx, cy)], bubbles: true }));
                    el.value = '1020';
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                    el.dispatchEvent(new TouchEvent('touchmove', { touches: [mkTouch(cx + 2, cy - 35)], changedTouches: [mkTouch(cx + 2, cy - 35)], bubbles: true }));
                    el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [mkTouch(cx + 2, cy - 35)], bubbles: true }));
                    return el.value;
                }"""
            )
            assert drink_after_scroll == "1350", f"Item 15 실패: {drink_after_scroll}"

            # Open Mega Coffee drawer & check medicine pharmacy notice on Panpyrin Q
            page.locator('[data-drink-id="mega-americano"]').click()
            page.wait_for_selector("#drink-drawer .decay-svg")
            assert page.locator("#drink-drawer .swap-item").count() >= 2
            page.screenshot(path=str(SHOTS / "mobile-drawer.png"), full_page=False)
            page.locator("#btn-add-tray").click()
            page.wait_for_timeout(250)
            assert page.locator("#drawer-backdrop").is_hidden(), "마신 뒤에도 상세 창이 열려 있음"
            page.locator("#my-status-strip").scroll_into_view_if_needed()
            page.wait_for_timeout(150)
            page.screenshot(path=str(SHOTS / "mobile-status-strip.png"), full_page=False)

            page.locator('[data-drink-id="panpyrin-q"]').click()
            page.wait_for_selector("#drink-drawer .science-callout")
            assert "약사·의사와 상담" in page.locator("#drink-drawer").inner_text()
            assert page.locator("#drink-drawer .swap-item").count() == 0, "의약품에 자동 음료 교체 버튼이 뜨면 안 됨"
            page.locator("#drawer-close").click()

            # Every way to drink or remove must update the header, answer card, status strip and saved record together
            page.evaluate("() => localStorage.clear()")
            page.goto(f"{base}/", wait_until="networkidle")

            def same_count(n, where):
                page.wait_for_timeout(250)
                got = page.evaluate(
                    """() => ({
                        header: Number(document.getElementById('tray-count').textContent),
                        card: Number((document.getElementById('btn-act-open-curve')?.textContent.match(/\\d+/) || [0])[0]),
                        strip: document.querySelectorAll('[data-strip-del]').length,
                        saved: (JSON.parse(localStorage.getItem('lightsout_caffeine_v2') || '{}').tray || []).length,
                    })"""
                )
                assert set(got.values()) == {n}, f"{where}: 잔 수가 서로 다름 {got}, 기대 {n}"

            same_count(0, "처음")
            page.goto(f"{base}/", wait_until="networkidle")
            page.locator(".paper-row", has_text="레드불").click()
            page.locator("#btn-act-drink").click()
            page.locator(".paper-row", has_text="박카스").click()
            page.locator(".paper-row", has_text="레드불").click()
            page.wait_for_timeout(300)
            stage_mg = page.evaluate("() => document.getElementById('stage-drink-sub').textContent.match(/([0-9]+)mg/)[1]")
            assert f"{stage_mg}mg" in page.locator("#paper-verdict-text").inner_text().split("이것까지")[-1], "두 번째 잔 미리보기의 침실과 판정 숫자가 다름"
            page.evaluate("() => localStorage.clear()")
            page.goto(f"{base}/", wait_until="networkidle")
            page.locator('[data-drink-id="mega-americano"]').click()
            page.locator("#btn-add-tray").click()
            same_count(1, "진열대에서 마시기")
            assert "마셨습니다" in page.locator("#paper-verdict-text").inner_text(), "진열대에서 마신 뒤 카드 문구 미반영"
            assert page.locator(".paper-row.is-safe").count() == 1, "이미 기준을 넘었는데 목록에 0mg이 아닌 음료가 남아 있음"
            page.locator('[data-drink-id="mega-americano"]').click()
            page.locator("#btn-add-tray").click()
            same_count(2, "진열대에서 한 잔 더")
            page.locator(".paper-row").first.click()
            page.locator("#btn-act-drink").click()
            same_count(3, "AI 답 카드에서 마시기")
            page.locator("[data-strip-del]").first.click()
            same_count(2, "가운데 기록에서 빼기")
            assert "오늘 2잔" in page.locator("#paper-verdict-text").inner_text(), "뺀 음료가 미리보기로 다시 나타남"
            page.locator("#btn-act-open-curve").click()
            assert page.locator("#btn-curve-export-png").is_visible(), "내 해독 곡선 PNG 저장 버튼 미표시"
            page.locator("[data-del-idx]").first.click()
            same_count(1, "내 현황에서 빼기")
            page.locator("#tray-close").click()
            page.locator("#btn-strip-clear").click()
            page.locator("#btn-strip-clear").click()
            same_count(0, "비우기")

            # B16 regression guard
            page.goto(f"{base}/drink/mega-americano/", wait_until="networkidle")
            assert page.locator(".static-page .hero-sub").is_visible()
            assert "236mg" in page.locator(".static-page .hero-sub").inner_text()
            ctx.close()

            # 3. Small mobile viewports: 384x844 (Galaxy single-line title!), 360x740 & 320x568
            for w, h in ((384, 844), (360, 740), (320, 568)):
                ctx = browser.new_context(viewport={"width": w, "height": h})
                page = ctx.new_page()
                page.goto(f"{base}/?at=960&bed=1410", wait_until="networkidle")
                page.wait_for_selector(".drink-card")
                check_layout(page, f"mobile-{w}")
                if w == 384:
                    h1_h = page.evaluate("() => Math.round(document.querySelector('.hero-title').getBoundingClientRect().height)")
                    assert h1_h <= 30, f"384px에서 제목이 두 줄로 꺾임: {h1_h}px"
                    assert "기준 초과" not in page.locator("#stage-drink-sub").inner_text(), "기준 초과 문구 잔존"
                ctx.close()

            # 4. Blocked data.json on 390x844 mobile -> visible top #hero-status-banner, NO wrong 83mg, working retry!
            err_ctx = browser.new_context(viewport={"width": 390, "height": 844})
            err_page = err_ctx.new_page()
            block_active = True

            def handle_data_route(route):
                if block_active:
                    route.fulfill(status=503, body="Service Unavailable")
                else:
                    route.continue_()

            err_page.route("**/data.json*", handle_data_route)
            err_page.goto(f"{base}/", wait_until="domcontentloaded")
            err_page.wait_for_selector('#hero-status-banner[data-ui-state="error"]')
            err_page.wait_for_timeout(250)
            banner_box = err_page.locator("#hero-status-banner").bounding_box()
            assert banner_box and banner_box["y"] < 260, f"오류 배너가 첫 화면 상단에 없음: {banner_box}"
            body_txt = err_page.locator("body").inner_text()
            assert "83mg" not in body_txt, "data.json 실패 시 잘못된 83mg 노출됨"
            err_page.screenshot(path=str(SHOTS / "mobile-error-state.png"), full_page=False)
            # Unblock and click retry -> recovers cleanly!
            block_active = False
            err_page.locator("#btn-retry-load").click()
            err_page.wait_for_selector(".paper-row")
            assert err_page.locator("#hero-status-banner").is_hidden(), "재시도 후 오류 배너가 닫히지 않음"
            err_ctx.close()

            browser.close()
    finally:
        httpd.shutdown()

    assert not errors, f"브라우저 오류 발생: {errors}"
    print(f"E2E 브라우저 검증 100% 통과 (320/360/390/1280px, 모바일 높이 {mobile_h}px, 가로 선반, 일출 창문, 협탁 시계, 14/15/16/18/B16 통과)")


if __name__ == "__main__":
    main()
