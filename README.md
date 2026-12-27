# 불 꺼질 시간

**오후의 커피 한 잔, 오늘 밤 잠들 때 몇 mg 남는지 불빛으로 확인합니다.**

오후 2시~밤 10시, 카페 키오스크나 편의점 냉장고 앞에서 *"지금 이거 마셔도 오늘 밤 잘 수 있나?"* 망설일 때, 그리고 **이미 오후에 커피를 마신 밤에 또 뭘 마셔도 되는지** 확인할 때 여는 웹입니다. **오늘 잘 시각**을 밀면 GenRank.com의 AI 6곳이 추천한 음료·야간 간식 36종 가운데 취침 시점 체내 잔여 카페인이 25mg 아래로 내려가는 항목만 불이 꺼집니다.

출처: [GenRank.com](https://www.genrank.com/ko-kr) (측정 주 `2026-12-20`, 방법론 `7.2`) · 식품의약품안전처 카페인 일일 최대섭취권고량 및 고카페인 표시 기준 · 한국소비자원 제로 음료·초콜릿 품질 시험 · USDA FoodData Central · 각 브랜드 공식 영양성분표

| 불 못 끔 · 메가커피 (1280×800) | 줄 당겨 소등 · 오설록 녹차 (1280×800) | 야간 숨은 카페인 실측·시뮬레이터 | 모바일 첫 화면 (390×844) | 상세·실제 소등 시각 |
|---|---|---|---|---|
| ![메가커피를 올렸을 때 환하게 켜진 침실 무대](docs/img/desktop-home.png) | ![줄을 당겨 불이 꺼진 침실과 별빛](docs/img/desktop-lightsout.png) | ![이미 마신 밤 21시 숨은 카페인 지연 시뮬레이터](docs/img/desktop-night-audit.png) | ![모바일 침실 조명 무대와 조절 바](docs/img/mobile-home.png) | ![메가커피 잔량 곡선과 실제 소등 시각 안내](docs/img/mobile-drawer.png) |

---

## 데이터에서 새로 알게 된 것 (2가지 실측 반전)

### 1) AI 6곳은 에너지 드링크(60~100mg)만 경고하고, 2~4배 센 저가 커피(118~243mg)에는 침묵했습니다
### 2) ‘휴식 차’를 물었는데 네이버 AI탭만 홍차(45~50mg)를 1·2순위로 추천했고, 제로 탄산·다크 초콜릿 18편의 mg 언급은 0편입니다

2026년 12월 20일 주 GenRank.com API v2 응답 **20개 질문·120편**(`scripts/build.py`로 재집계, `tests/test_build.py`로 검증) 결과입니다.

| 질문 묶음 | 질문 수 | AI 답변 | 카페인 `mg` 언급 | 수면 영향 언급 | 1일 권고량 언급 | 반감기 계산 |
|---|---:|---:|---:|---:|---:|---:|
| 저가 커피 · 프랜차이즈 · 편의점 컵커피 · 디카페인/스틱/캡슐/녹차 | 8 | 48편 | **0편 (0%)** | **0편 (0%)** | **0편 (0%)** | **0편 (0%)** |
| 밤샘·제로·가성비·저카페인 에너지 드링크 · 피로회복 드링크 | 6 | 36편 | **22편 (61%)** | **16편 (44%)** | **16편 (44%)** | **0편 (0%)** |
| 야간 음료·간식 (휴식 차 · 허브티 · 보리차 · 제로 탄산 2종 · 다크 초콜릿) | 6 | 36편 | **1편 (3%)** *(제로·초코 0/18)* | **5편 (14%)** *(제로·초코 0/18)* | **0편 (0%)** | **0편 (0%)** |
| **합계** | **20** | **120편** | **23편 (19%)** | **21편 (18%)** | **16편 (13%)** | **0편 (0%)** |

- **휴식 차 질문(`tea-brands-relaxation-winding-down-ko`)의 함정**: 5개 AI는 무카페인 허브티(캐모마일·루이보스·오설록·트와이닝 허브)를 권했지만, 유독 **네이버 AI탭**만 네이버 쇼핑 상품명에 `'휴식용차'` 키워드가 들어 있다는 이유로 카페인 45~50mg 홍차 2종(**립톤 옐로우 라벨 홍차**, **트와이닝 얼그레이 홍차**)을 카페인 경고 없이 1·2순위로 추천했습니다.
- **이미 마신 밤의 과학적 진실**: Cleveland Clinic·Harvard Health·Sleep Foundation 등 수면의학 기준, 이미 흡수된 카페인을 빠르게 배출·중화하는 음식이나 음료는 없습니다. 따라서 이 서비스는 *"마시면 잠이 오는 해독 음료"* 같은 유사과학을 배제하고, **① 실제 각성 해제(50mg)·완전 소등(25mg) 시각 역산**과 **② 밤 21시 숨은 카페인(홍차·제로콜라·다크초콜릿) 추가 지연 차단 + 진짜 0mg 대안(허브티·보리차·제로카페인)**으로 연결합니다.

### 실제 카페인 역전 (공식 영양성분 대조)

| AI 추천 음료 | AI 추천 (6곳 중) | 실제 카페인 | 레드불(62.5mg) 환산 | 23:30 취침 마감 (반감기 5h) | GenRank.com 질문 |
|---|---:|---:|---:|---:|---|
| 매머드커피 아이스 아메리카노 (M 591mL) | 2/6 | **243 mg** | 3.9캔 | 오전 7:05 | [카페 프랜차이즈 순위](https://www.genrank.com/ko-kr/q/cafes-best-general) |
| 빽다방 앗!메리카노 (ICE 710mL) | 5/6 | **237 mg** | 3.8캔 | 오전 7:16 | [저가 커피 브랜드 추천](https://www.genrank.com/ko-kr/q/cafes-transactional-general) |
| 메가MGC커피 아이스 아메리카노 (710mL) | **6/6** | **236 mg** | 3.8캔 | 오전 7:18 | [저가 커피 브랜드 추천](https://www.genrank.com/ko-kr/q/cafes-transactional-general) |
| 바리스타룰스 에스프레소 라떼 (250mL) | 4/6 | **120 mg** | 1.9캔 | 오후 12:12 | [편의점 컵커피 추천](https://www.genrank.com/ko-kr/q/food-coffee-best-rtd-coffee) |
| 몬스터 에너지 (355mL 캔) | **6/6** | **100 mg** | 1.6캔 | 오후 1:30 | [밤샘 에너지 드링크](https://www.genrank.com/ko-kr/q/food-energy-drinks-best-stamina-fatigue) |
| 레드불 오리지널 (250mL 캔) | **6/6** | **62.5 mg** | 1.0캔 | 오후 4:53 | [밤샘 에너지 드링크](https://www.genrank.com/ko-kr/q/food-energy-drinks-best-stamina-fatigue) |
| 핫식스 오리지널 (250mL 캔) | 5/6 | **60 mg** | 1.0캔 | 오후 5:11 | [카페인 적은 에너지 드링크](https://www.genrank.com/ko-kr/q/food-energy-drinks-best-caffeine-content) |
| 박카스F (120mL 병) | 5/6 | **30 mg** | 0.5캔 | 오후 10:11 | [편의점 피로회복 드링크](https://www.genrank.com/ko-kr/q/food-energy-drinks-transactional-stamina-fatigue) |
| 오설록 녹차 (티백 1잔) | **6/6** | **20 mg** | 0.3캔 | 언제든 불 꺼짐 | [녹차 브랜드 추천](https://www.genrank.com/ko-kr/q/food-tea-best-green-tea) |
| 스타벅스 디카페인 아메리카노 (Tall) | 4/6 | **10 mg** | 0.2캔 | 언제든 불 꺼짐 | [디카페인 커피 브랜드](https://www.genrank.com/ko-kr/q/food-coffee-best-decaf-coffee) |

---

## 누가 언제 열고, 바로 무엇을 하나

1. **여는 순간**: 오후 카페 키오스크·편의점 냉장고 앞에서 *"지금 아메리카노 한 잔 더 마셔도 자정에 잘 수 있을까?"* 고민할 때.
2. **설명 없이 바로 쓰기**: 열자마자 현재 시각과 `23:30` 취침 기준 불빛 상태가 켜져 있습니다. `오늘 잘 시각` 슬라이더를 밀면 27종 음료의 전구가 실시간으로 꺼지고 켜집니다.
3. **누르면 이어지는 행동**:
   - **지금 마셔도 자는 AI 추천 대안으로 바로 바꾸기**: 취침 시 잔량이 25mg 미만인 GenRank 추천 음료(디카페인·녹차·무카페인) 3종을 즉시 제시해 1탭으로 전환합니다.
   - **오늘 이미 마신 잔 누적 (`오늘 마신 잔에 추가`)**: 아침에 마신 커피를 담으면 식약처 1일 권고량(성인 400mg · 임산부 300mg · 청소년 체중×2.5mg) 게이지와 **합산 취침 잔량**이 진열대 27종 전체에 동시 반영됩니다.
   - **내일 마감 시각 알람 (`.ics`)**: 선택한 음료의 마감 시각 10분 전 캘린더 알림 파일을 바로 내려받습니다.
   - **동료에게 보내기**: 현재 시각·취침 시각·음료 상태가 담긴 링크와 한 줄 문구를 바로 복사·공유합니다.
4. **다시 찾아올 이유**: 내 평소 취침 시각, 반감기 민감도, 오늘 마신 잔이 기기(`localStorage`)에 남아 다음 날 오후에 열면 현재 시각 기준으로 마감 지난 음료와 남은 대안이 바로 보입니다.

---

## GenRank.com 데이터 연결과 주간 갱신

- **사용한 GenRank API v2 경로** (`scripts/fetch.py`, 방문자 브라우저에서는 API를 직접 부르지 않음):
  - `GET /api/v2/runs?language=ko&limit=1` — 완료된 최신 측정 주 확인
  - `GET /api/v2/questions/{slug}/results?week={week}&language=ko` — 14개 질문의 AI 6곳 답변 원문과 4주 언급(`cells_4w`) 수집
- **원문 대조 검증**: `scripts/build.py`는 음료별 AI 추천 인용 문장이 GenRank 답변 원문(`response_text`) 안에 글자 그대로 존재하는지 매 빌드마다 `assert`로 검증합니다.
- **검색 노출(SEO)**:
  - 첫 HTML(`site/index.html`)에 핵심 집계표와 대표 음료 목록 포함
  - 14개 질문별 페이지(`site/q/{slug}/index.html`)와 27개 음료별 페이지(`site/drink/{id}/index.html`)에 개별 `<title>`, `<meta description>`, `og:image`(`site/og.png`), `GenRank.com` 질문 원문 링크 포함
  - `site/robots.txt`, `site/sitemap.xml` 자동 생성

---

## 심사 기준별 확인 지점

| 항목 | 확인 가능한 구현과 코드 |
|---|---|
| 독창성 | 순위표·차트 대신 **취침 시각 슬라이더 연동 진열대 전구 소등** 인터랙션 (`src/app.js` `renderShelf`, `src/style.css` `.lamp-off/.lamp-dim/.lamp-on`) |
| 데이터의 새 쓰임 | GenRank 84편 전수 집계(`scripts/build.py`) + 식약처 권고량·브랜드 공식 영양성분·반감기 약동학 결합(`src/calc.js`) |
| 사용자와 문제 | 오후 카페·편의점 구매 직전 상황, 첫 화면 즉시 조작, `localStorage` 누적 기록으로 매일 재방문 |
| 핵심 기능 | 1탭 대안 갈아타기, 오늘 마신 잔 합산, `.ics` 마감 알람(`buildCutoffICS`), 상태 URL 공유 |
| 디자인과 만듦새 | 이모지 0개(커스텀 SVG 전구·아이콘), 보라·파랑 그라데이션 없음, 320/360/390/1280px 가로 밀림 0px·버튼 높이 44px 이상 실측(`tests/e2e_browser.py`) |
| 검색 노출 | SSR 초기 HTML + 질문 14페이지 + 음료 27페이지 + `og.png` + `robots.txt` + `sitemap.xml` |
| GenRank 연결 | 상단·카드 상세·질문 14페이지·음료 27페이지마다 `GenRank.com` 해당 질문 URL과 측정 주(`2026-12-20`) 표기 |
| 안정성 | API 키 무노출(`test_no_api_key_leakage`), 빈 검색·느림·불러오기 오류 안내(`src/app.js` `loadData`, `renderShelf`), 단위 테스트 11건 + E2E 통과 |

---

## 실행 및 검증 방법

```bash
# 1. 정적 사이트 빌드 (로컬 캐시 .cache/2026-12-20/results/ 사용, API 호출 없음)
python3 caffeine/scripts/build.py

# 2. 단위 테스트 (Python 5건 + Node 약동학 수학 6건)
python3 -m unittest discover -s caffeine/tests -v
node --test caffeine/tests/test_calc.mjs

# 3. 로컬 실행 (http://localhost:8760)
python3 -m http.server 8760 -d caffeine/site

# 4. 새 측정 주 갱신 시 (GENRANK_API_KEY를 .env에 설정 후)
python3 caffeine/scripts/fetch.py && python3 caffeine/scripts/build.py
```

### 안 될 때 나오는 화면
- **데이터 불러오기 1.2초 지연**: `음료 목록을 불러오고 있습니다…` 안내 (`src/app.js` `loadData`)
- **네트워크·파일 오류**: 확인 안내와 `다시 불러오기` 버튼 (`src/app.js` `#btn-retry-load`)
- **검색·필터 결과 0건**: 안내 문구와 `조건 초기화` 버튼 (`src/app.js` `#btn-reset-filter`)

---

## 한계와 주의사항

- **개인차와 비의료 안내**: 성인 카페인 반감기는 평균 5시간(일반 범위 4~6시간, 개인·연령·흡연·복용 약물에 따라 3~7시간 이상 변동)입니다. 25mg / 50mg 취침 잔량 기준은 일반 수면 연구 참고선이며 의학적 진단이 아닙니다.
- **매장·레시피 편차**: 프랜차이즈 커피의 실제 카페인은 원두 배합·추출 상태·샷 추가·얼음 양에 따라 공식 영양성분표와 달라질 수 있습니다.
- **AI 답변의 맥락**: 카페·저가 커피 질문은 카페인을 직접 묻지 않은 일반 추천 질문이므로, AI가 카페인 mg을 적지 않은 것은 오류가 아니라 **질문 맥락상 생략된 정보**입니다. 이 서비스는 그 생략된 정보를 구매 직전 수면 시각으로 보완합니다.
- **사용한 도구와 이미지 출처**: Python 3, Vanilla JS, Canvas 2D, Pillow, Playwright(검증), Gowun Batang 폰트(SIL OFL). 침실 배경 이미지 2장(`img/room-lit.webp`, `img/room-off.webp`)과 무브랜드 음료·간식 스튜디오 이미지 9종(`img/*.webp`)은 이미지 생성 AI(Nano Banana)로 생성해 WebP로 최적화했습니다. 런타임 외부 AI API는 사용하지 않습니다(비용 0원).
