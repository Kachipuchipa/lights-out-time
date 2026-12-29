"""첫 화면 HTML. 화면 종류(VIEW)마다 위쪽 장면만 다르고, 시각 막대와 결과, 원재료 대조, 해독 곡선, 음료 찾기는 같다."""
from __future__ import annotations
import html, math, os, re

VIEW = os.environ.get("VIEW", "town")
BED, HL = 23.5, 5.0

def esc(s): return html.escape(str(s))
def rem(mg, at): return mg * 0.5 ** ((BED - at) / HL)

def cutoff(mg):
    if mg <= 25: return "언제든"
    m = int(BED * 60) - math.ceil(HL * 60 * math.log2(mg / 25))
    return f"{m // 60 % 24:02d}:{m % 60:02d}"

HEADS = {
    "town": ("AI가 추천한 음료, 지금 마시면 오늘 밤 불 끌 수 있을까요?",
            "잘 때까지 카페인이 남는 음료에 불이 켜집니다. 누르면 내 방에 놓이고, 한 번 더 누르면 치워집니다.",
            "AI 6곳이 추천한 음료를 지금 마시면 몇 편이 잠을 방해하는지 세고, 고른 음료를 마시면 내 방 불이 언제 꺼지는지 보여 줍니다."),
    "fridge": ("지금 마셔도 잘 수 있는 음료만 열려 있습니다",
               "열린 칸은 지금 마셔도 되는 음료입니다. 밤이 깊을수록 카페인이 많은 오른쪽부터 잠깁니다.",
               "AI가 추천한 음료를 넣은 밤 냉장고. 지금 마셔도 잘 수 있는 음료 칸만 열려 있습니다."),
    "board": ("오늘 밤 자려면, 이 음료는 몇 시가 막차일까요?",
              "음료마다 마지막 시각, 막차를 적었습니다. 그 뒤에 마시면 잘 때까지 카페인이 남습니다.",
              "AI가 추천한 음료마다 '이 시각까지 마셔야 잘 수 있다'는 막차 시각을 지금 시각에 맞춰 보여 줍니다."),
}

def stage(view, payload):
    ds = [d for d in payload["drinks"] if d["caffeine_mg"] is not None and not d["is_medicine"]]
    if view == "town":
        inner = '<div class="town" id="town"><div class="town-in" id="town-in"><canvas id="town-canvas" aria-hidden="true"></canvas><div class="town-hits" id="town-hits" role="group" aria-label="음료 건물"></div></div></div>'
        return f'<div class="scene is-town">{inner}{room()}</div>'
    if view == "board":
        rows = sorted((d for d in ds if d["caffeine_mg"] > 25), key=lambda d: d["caffeine_mg"])
        lis = "".join(f'<li><a href="./drink/{d["id"]}/"><time>{cutoff(d["caffeine_mg"])}</time><strong>{esc(d["brand"])}</strong><span>{d["caffeine_mg"]:g}mg</span></a></li>' for d in rows)
        return f'<div class="scene is-board"><section class="board" id="board" aria-label="음료별 막차 시각"><header><b>막차</b><b>음료</b><b>남은 시간</b><time id="board-now">--:--</time></header><ol id="board-rows">{lis}</ol><button type="button" id="board-more" class="text-btn" hidden>떠난 막차도 보기</button></section>{room()}</div>'
    lis = "".join(f'<li>{esc(d["brand"])} {cutoff(d["caffeine_mg"])}</li>' for d in ds[:18])
    return f'<div class="scene is-fridge"><section class="fridge" id="fridge" aria-label="AI가 추천한 음료 냉장고"><ul class="fridge-ssr">{lis}</ul></section>{room()}</div>'

def room():
    return '<figure class="room" id="stage-shell"><canvas id="bedroom-canvas" role="img" aria-label="내 방: 고른 음료가 탁자에 놓이고, 잘 때 카페인이 남으면 스탠드가 켜져 있습니다"></canvas><figcaption id="room-cap">내 방</figcaption></figure>'

def label_checks(rows):
    if not rows: return ""
    li = "".join(f"""
        <li><h3>{esc(r['brand'])}</h3>
          <p><span>{esc(r['model'])}의 답</span><q>{re.sub(r"^카페인(?=이나)|^카페인이 없는", lambda m: f"<s>{m.group(0)}</s>", esc(r['said']))}</q><a href="https://www.genrank.com/ko-kr/q/{r['slug']}" target="_blank" rel="noopener">GenRank 원문 ↗</a></p>
          <p><span>실제 원재료</span><b>{esc(r['really'])}</b><a href="{esc(r['source_url'])}" target="_blank" rel="noopener">{esc(r['where'])} ↗</a></p></li>""" for r in rows)
    who = "Gemini가" if {r["model"] for r in rows} == {"Gemini"} else "AI가"
    return f'<section class="block checks"><h2>{who} “카페인이 없다”고 한 음료에 찻잎과 마테가 들어 있었습니다</h2><ul>{li}\n      </ul></section>'

def findings(payload, count):
    a = payload["audit"]; n = count(payload["windows"], 2.5)
    q = "https://www.genrank.com/ko-kr/q/"
    return f"""<section class="block finds"><h2>밤 9시에 AI의 답대로 마시면, {n['known']}편 중 {n['lit']}편은 잘 때까지 카페인이 남습니다</h2>
      <p>그 {n['lit']}편 가운데 잠이나 밤 이야기를 꺼낸 답은 {n['said']}편입니다. AI 6곳에 25가지를 물은 답 {a['total_responses']}편을 다 읽어도, 마시고 몇 시에 잘 수 있는지 계산한 답은 없었습니다.</p>
      <dl><div><dt>제로 음료, 다크초콜릿</dt><dd>카페인 양을 적은 답 {a['hidden_night']['mg']}/{a['hidden_night']['responses']}편 <a href="{q}food-softdrinks-best-zero-soda" target="_blank" rel="noopener">GenRank 원문 ↗</a></dd></div>
      <div><dt>종합감기약</dt><dd>구글 AI 개요가 식약처 허가 목록에 없는 ‘판피린 로우’를 추천 <a href="{q}health-otc-best-cold-medicine-2" target="_blank" rel="noopener">GenRank 원문 ↗</a></dd></div>
      <div><dt>커피, 디카페인, 녹차</dt><dd>카페인 양을 적은 답 {a['coffee']['mg']}/{a['coffee']['responses']}편. 메가커피 한 잔은 몬스터 두 캔보다 많은 236mg입니다 <a href="{q}cafes-transactional-general" target="_blank" rel="noopener">GenRank 원문 ↗</a></dd></div></dl></section>"""

def render(payload, *, abs_or_rel, canonical, count, view=VIEW):
    a = payload["audit"]; week = a["week_start"]; h1, sub, desc = HEADS[view]
    qs = "".join(f'<li><a href="./q/{q["slug"]}/">{esc(q["text"])}</a> <a href="{q["genrank_url"]}" target="_blank" rel="noopener">GenRank 원문 ↗</a></li>' for q in payload["questions"])
    meds = " · ".join(f'<a href="./drink/{d["id"]}/">{esc(d["brand"])} 카페인 {esc(d["caffeine_display"])}</a>' for d in payload["drinks"] if d["is_medicine"])
    find = '<section class="block" id="find-block"><h2>다른 음료 찾기</h2><p class="find-row"><label for="find">이름</label><input id="find" type="search" placeholder="메가커피, 스벅, 디카페인" autocomplete="off"><label class="check"><input id="only-ok" type="checkbox"> 지금 괜찮은 것만</label></p><div id="shelf" class="shelf"></div><p id="shelf-empty" hidden>찾는 음료가 없습니다. <button type="button" class="text-btn" id="shelf-reset">조건 지우기</button></p><p class="quiet">감기약과 두통약에도 카페인이 들어 있습니다. 약은 순위나 시각으로 거르지 않고 양만 적습니다. ' + meds + '</p></section>'
    return f"""<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>불 꺼질 시간: {esc(h1)}</title>
  <meta name="description" content="{esc(desc)} GenRank.com에 기록된 AI 6곳의 답 {a['total_responses']}편과 식약처, 브랜드 영양성분표로 계산합니다.">
  <meta property="og:type" content="website">
  <meta property="og:title" content="불 꺼질 시간: {esc(h1)}">
  <meta property="og:description" content="{esc(desc)}">
  <meta property="og:image" content="{abs_or_rel('og.png')}">
{canonical}  <meta name="theme-color" content="#10151f">
  <link rel="icon" type="image/svg+xml" href="./icon.svg">
  <link rel="preload" href="./fonts/GowunBatang-Bold.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="./home.css">
</head>
<body class="view-{view}">
  <header class="top"><a class="brand" href="./"><svg viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="11.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10.5 19.5h7M11.5 23h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="14" cy="11.5" r="2.3" fill="currentColor"/></svg>불 꺼질 시간</a><a class="top-link" href="#curve">내 해독 곡선</a></header>
  <main>
    <div class="notice" id="notice" role="alert" hidden><span id="notice-text">AI의 답을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.</span> <button type="button" class="text-btn" id="notice-retry" onclick="location.reload()">다시 불러오기</button></div>
    <noscript><p class="notice">자바스크립트가 꺼져 있어 시각에 따른 계산이 멈춰 있습니다. 아래 막차 시각은 23:30에 잘 때 기준입니다.</p></noscript>
    <p class="last-night" id="last-night" hidden></p>
    <section class="hero">
      <h1 id="headline">{esc(h1)}</h1>
      <p class="lead">{esc(sub)}</p>
      {stage(view, payload)}
      <div class="panel" id="now-panel">
        <div class="time"><button type="button" class="clock" id="clock" aria-label="마실 시각 바꾸기">--:--</button><span class="clock-note" id="clock-note">지금, 마실 시각</span>
          <input id="range" type="range" min="360" max="1410" step="5" value="1260" aria-label="마실 시각">
          <button type="button" class="text-btn" id="live" hidden>지금으로</button><span class="bed">잘 시각 <button type="button" class="text-btn" id="bed" aria-label="잘 시각 바꾸기">23:30</button></span></div>
        <div class="result"><img id="pick-img" src="./img/b-monster-cut.webp" alt="" width="44" height="84">
          <div class="say" aria-live="polite"><p class="who"><strong id="pick-name">몬스터 에너지</strong> <a id="pick-src" href="https://www.genrank.com/ko-kr/q/food-energy-drinks-best-stamina-fatigue" target="_blank" rel="noopener">GenRank 원문 ↗</a></p><p class="ai-say" id="ai-say" hidden></p>
            <p class="verdict" id="verdict">시각에 맞춰 계산하고 있습니다</p><p class="verdict-sub" id="verdict-sub">한 캔은 13:30까지 괜찮습니다</p></div>
          <div class="acts"><button type="button" class="text-btn" id="amount">양 355mL</button><button type="button" class="main-btn" id="drink">마시기</button><button type="button" class="text-btn" id="alarm" hidden>마감 알림</button></div></div>
      </div>
    </section>
    <section class="block" id="curve"><h2 id="curve-title">내 해독 곡선</h2><p class="quiet" id="curve-sub">마시기를 누르면 이 자리가 내 해독 곡선이 됩니다. 내일 아침에 열면 어젯밤 불 꺼진 시각이 맨 위에 나옵니다.</p><h3 class="cups-title" id="cups-title" hidden></h3><ul class="cups" id="cups"></ul><div id="curve-host" class="curve-host"></div><button type="button" class="text-btn" id="share" hidden>내 방 불빛 보내기</button>
      <details class="body-set"><summary>내 몸에 맞추기</summary><p>카페인이 절반 빠지는 시간 <button type="button" data-hl="3.5">빠름 3.5시간</button><button type="button" data-hl="5">보통 5시간</button><button type="button" data-hl="6.5">느림 6.5시간</button></p><p>하루 권고량 <button type="button" data-prof="adult">성인 400mg</button><button type="button" data-prof="pregnant">임산부 300mg</button><button type="button" data-prof="teen">청소년 150mg (60kg)</button></p></details></section>
    {find}
    {label_checks(payload["label_checks"])}
    {findings(payload, count)}
    <details class="block all-q"><summary>GenRank 질문 {len(payload['questions'])}개와 원문</summary><ul>{qs}</ul></details>
    <footer><p>출처: <a href="https://www.genrank.com/ko-kr" target="_blank" rel="noopener">GenRank.com</a> ({week} 주, 방법론 {a['methodology_version']}) · <a href="https://nedrug.mfds.go.kr/searchDrug" target="_blank" rel="noopener">식약처 의약품안전나라</a> · 브랜드 공식 영양성분표</p>
      <p>잘 때 25mg 미만은 괜찮음, 50mg 미만은 주의, 그 위는 위험으로 적습니다. 이 사이트가 정한 표시선이며 수면을 보장하지 않습니다. 카페인이 빠지는 속도는 사람마다 다릅니다. 기록은 이 브라우저에만 남습니다.</p></footer>
  </main>
  <dialog class="dial" id="dial" aria-label="시각 맞추기"><div class="dial-tabs"><button type="button" data-dial="drink">마실 시각 <b id="dial-min"></b></button><button type="button" data-dial="bed">잘 시각 <b id="dial-bed"></b></button></div><div id="dial-face"></div><p id="dial-gap"></p><div class="dial-steps"><button type="button" data-step="-15">−15분</button><button type="button" data-step="-5">−5분</button><button type="button" data-step="5">+5분</button><button type="button" data-step="15">+15분</button></div><button type="button" class="main-btn" id="dial-done">맞춤</button></dialog>
  <dialog class="dial amount" id="amount-box" aria-label="양 맞추기"><p><strong id="amount-name"></strong></p>
    <div class="cup-row"><div class="cup" id="cup" role="slider" tabindex="0" aria-label="마실 양" aria-orientation="vertical"><img class="ghost" alt="" draggable="false"><img class="full" alt="" draggable="false"><i class="level"></i><button type="button" id="amount-safe" tabindex="-1"></button></div></div>
    <p class="amount-now" id="amount-now"></p><p id="amount-mg"></p><button type="button" class="main-btn" id="amount-drink">마시기</button><button type="button" class="text-btn" id="amount-close">닫기</button></dialog>
  <div class="toast" id="toast" role="status" hidden></div>
  <script src="./calc.js"></script><script src="./curve.js"></script><script src="./notice.js"></script><script src="./stage.js"></script><script src="./wall.js"></script>
  <script src="./dial.js"></script><script src="./core.js"></script><script src="./amount.js"></script><script src="./room-view.js"></script><script src="./view-{view}.js"></script><script src="./shelf.js"></script>
  <script>window.Night ? Night.start() : (document.getElementById("notice").hidden = false)</script>
</body>
</html>
"""
