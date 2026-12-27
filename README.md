# 불 꺼질 시간

**“카페인이 없다”던 AI 추천 차, 공식 원재료표엔 찻잎이 있었습니다.**

GenRank.com의 AI 6곳에게 **“휴식할 때 마시기 좋은 차 브랜드는?”**을 물었을 때, Gemini(`gemini-3.5-flash-lite`)는 오설록 **‘달빛걷기’**와 **‘삼다연 제주영귤’**을 *“카페인이 없는 허브 블렌딩 티”*로 추천했습니다. 하지만 오설록 공식 상품 페이지의 1번 원재료는 **제주산 후발효차(찻잎)**이며, 같은 페이지는 카페인 걱정 없는 허브티 버전으로 별도 제품 **‘루이보스 문라이트’**를 안내하고 있습니다.

**「불 꺼질 시간」**은 이 한 장면에서 시작해 **① AI가 추천한 차의 공식 원재료 대조**, **② 내가 마시려는 차·음료 원재료 붙여넣기 확인기**, **③ 같은 질문에 대한 AI 6곳 답변 나란히 비교**, **④ 카페인 함량이 확인된 음료의 반감기 추정 잔량 계산**을 한 흐름으로 묶은 정적 웹 서비스입니다.

출처: [GenRank.com](https://www.genrank.com/ko-kr) (측정 주 `2026-12-20`, 방법론 `7.2`) · 오설록·쿠스미티·각 커피 브랜드 공식 페이지 · 식품의약품안전처 카페인 일일 최대섭취권고량

| 첫 화면 · 달빛걷기 원재료 확인 (1280×800) | 내 차 원재료 붙여넣기 확인기 | AI 6곳 답변 나란히 비교 | 모바일 첫 화면 (390×844) | 상세 · 잔량 곡선 & 대안 |
|---|---|---|---|---|
| ![달빛걷기 AI 답변과 공식 후발효차 원재료 대조](docs/img/desktop-home.png) | ![원재료명 입력 시 카페인 원료 표시와 GenRank 답변 연결](docs/img/desktop-scanner.png) | ![휴식 차 질문 AI 6곳 답변 나란히 비교](docs/img/desktop-compare.png) | ![모바일 달빛걷기 원재료 확인 첫 화면](docs/img/mobile-home.png) | ![메가커피 추정 잔량 곡선과 디카페인·0mg 대안](docs/img/mobile-drawer.png) |

---

## GenRank.com 데이터에서 새로 발견한 것

2026년 12월 20일 주 GenRank.com 답변 **20개 질문 · 120편**을 전수 감사(`scripts/build.py`)하고 공식 원재료표·영양성분표와 대조한 결과입니다.

### 1) AI가 ‘카페인 없다’고 답했지만 공식 원재료에 찻잎·마테가 들어 있는 사례
*(아래 3건은 모두 `gemini-3.5-flash-lite` 단일 모델의 답변이며, 전체 AI의 일반적 비율로 과장하지 않습니다.)*

| 제품 | GenRank 질문과 AI 원문 요약 | 공식 원재료 확인 | 비고 |
|---|---|---|---|
| **오설록 달빛걷기 · 삼다연 제주영귤** | [휴식할 때 마시기 좋은 차](https://www.genrank.com/ko-kr/q/tea-brands-relaxation-winding-down-ko) · Gemini: *“카페인이 없는 허브 블렌딩 티 라인인 ‘달빛걷기’나 ‘삼다연 제주영귤’”* | **후발효차(제주산 찻잎)** ([오설록 공식](https://www.osulloc.com/kr/ko/shop/item/teashop/17083)) | 같은 페이지가 무카페인 대안으로 ‘루이보스 문라이트’ 별도 안내. mg 미공개 |
| **쿠스미티 부스트** | 같은 질문 · Gemini: *“카페인이 없는 ‘부스트’”* | **마테 47%, 녹차 11%** ([쿠스미티 공식](https://www.kusmitea.com/en/products/boost)) | 마테·녹차 베이스 차. mg 미공개 |
| **동원 보성홍차 아이스티 제로** | [요즘 나온 제로 음료](https://www.genrank.com/ko-kr/q/food-softdrinks-best-zero-soda) · Gemini: *“카페인이나 탄산 없이 깔끔한 음료”* | **유기농 홍차엽 0.15%, 홍차추출분말** ([동원몰 상품 문의 답변](https://www.dongwonmall.com/product/detail.do?productId=001540415): 복숭아맛 500mL당 20mg) | 홍차 원료 함유 |

- 같은 ‘휴식할 때 마시기 좋은 차’ 질문에서 **Claude · ChatGPT · 구글 AI 개요 · 네이버 AI 브리핑** 4곳은 무카페인 허브티를 안내했고, **네이버 AI탭**은 상품명에 ‘휴식용차’가 든 홍차 2종(립톤·트와이닝 얼그레이)을 카페인 언급 없이 추천했습니다.

### 2) 카페인 `mg` 숫자는 에너지 드링크에서만 나오고, 커피·제로 탄산·다크 초콜릿 답변에는 없습니다

| 질문 묶음 | 질문 수 | AI 답변 | 카페인 `mg` 표기 | 1일 권고량(400mg 등) | 반감기 계산 |
|---|---:|---:|---:|---:|---:|
| 저가 커피 · 프랜차이즈 · 컵커피 · 디카페인/스틱/캡슐/녹차 | 8 | 48편 | **0편 (0%)** *(‘카페인’ 단어 18편)* | **0편 (0%)** | **0편 (0%)** |
| 에너지 · 피로회복 드링크 | 6 | 36편 | **21편 (58%)** | **13편 (36%)** | **0편 (0%)** |
| 야간 음료·간식 (휴식 차 · 허브티 · 보리차 · 제로 탄산 2종 · 다크 초콜릿) | 6 | 36편 | **1편 (3%)** *(제로·초코 0/18)* | **0편 (0%)** | **0편 (0%)** |
| **합계** | **20** | **120편** | **22편 (18%)** | **13편 (11%)** | **0편 (0%)** |

*(커피·제로 탄산 질문은 카페인을 직접 묻지 않은 일반 추천 질문이므로 mg이 생략된 것이며, 아미노산 7200mg·타우린 1000mg 같은 비카페인 수치는 제외해 집계했습니다.)*

### 3) 공식 영양성분표로 확인한 주요 음료 카페인 (2026-12-27 기준)

| 음료 | AI 추천 (6곳 중) | 공식 카페인 | 23:30 취침 25mg 참고 마감 (반감기 5h) | 출처 |
|---|---:|---:|---:|---|
| 매머드커피 아이스 아메리카노 (M 22oz) | 2/6 | **243 mg** *(243.26)* | 오전 7:05 | [매머드 공식](https://mmthcoffee.com/sub/menu/list_coffee_view.php?menuSeq=137) |
| 메가MGC커피 아이스 아메리카노 (710mL) | **6/6** | **236 mg** | 오전 7:18 | [메가MGC 공식](https://www.mega-mgccoffee.com/menu/menu.php?menu_category1=1&menu_category2=1&category=&list_checkbox_all=all&page=6) |
| 이디야커피 아이스 아메리카노 (L 520mL) | 5/6 | **202 mg** | 오전 8:25 | [이디야 공식](https://www.ediya.com/contents/drink.html) |
| 컴포즈커피 아이스 아메리카노 (591mL) | 5/6 | **186 mg** *(185.81)* | 오전 9:01 | [컴포즈 공식](https://composecoffee.com/index.php?mid=compose&act=dispCafemenuGalleryItem&category_srl=303364&item_srl=303753) |
| 더벤티 아이스 아메리카노 시그니처 (600mL) | 4/6 | **168 mg** | 오전 9:46 | [더벤티 공식](https://www.theventi.co.kr/new2022/menu/all-view.new.html?uid=364) |
| 빽다방 앗!메리카노 (ICE 660mL) | 5/6 | **166 mg** | 오전 9:51 | [빽다방 공식](https://paikdabang.com/menu/menu_coffee/) |
| 스타벅스 아이스 아메리카노 (Tall 355mL) | **6/6** | **150 mg** | 오전 10:35 | [스타벅스 공식](https://www.starbucks.co.kr/menu/drink_list.do) |
| 레드불 오리지널 (250mL 캔) | **6/6** | **62.5 mg** | 오후 4:53 | [레드불 공식](https://www.redbull.com/kr-ko/energydrink/questions/can-you-drink-too-much-red-bull-energy-drink) |
| 더벤티 디카페인 아메리카노 (600mL) | 2/6 | **9 mg** | 25mg 미만 (단독 기준) | [더벤티 공식](https://www.theventi.co.kr/new2022/menu/all-view.new.html?uid=267) |
| 컴포즈 디카페인 아메리카노 (591mL) | 2/6 | **9 mg** *(9.16)* | 25mg 미만 (단독 기준) | [컴포즈 공식](https://composecoffee.com/index.php?mid=compose&act=dispCafemenuGalleryItem&category_srl=303364&item_srl=303844) |

---

## 주요 기능

1. **첫 화면 원재료 확인 (`달빛걷기` · `쿠스미 부스트` · `보성홍차 제로`)**: 불 꺼진 침실에 Gemini의 원문 답변을 띄우고, `공식 원재료 확인` 버튼을 누르면 원재료표 속 찻잎(`후발효차`, `마테`, `녹차`, `홍차엽`)에 텅스텐 불빛이 켜지며 공식 무카페인 대안(`루이보스 문라이트`)으로 이어집니다.
2. **내 차·음료 원재료 확인기 (`src/ingredients.js`)**: 쇼핑몰·포장 뒷면 원재료명을 붙여 넣으면 외부 AI 호출 없이 브라우저에서 즉시 카페인 함유 원료를 표시하고 관련 GenRank AI 답변 원문을 연결합니다. 결과는 과장 없이 **‘카페인 원료 찾음 / 추가 확인 필요 / 적힌 원재료에서 못 찾음’** 3단계로만 표기하며, `디카페인·녹차향·보리차·옥수수차` 오탐을 24개 테스트로 검증했습니다.
3. **같은 질문 AI 6곳 나란히 비교**: Claude·ChatGPT·Gemini·구글·네이버 6곳의 답변을 질문별로 나란히 비교하고 `GenRank.com` 원문으로 바로 이동합니다.
4. **컴팩트 반감기 추정 계산기 (`src/calc.js`)**:
   - 정밀 슬라이더 + `−30분/+30분` 조절, `오늘/내일/오늘 새벽` 명확한 날짜 표시
   - 잔마다 실제 타임스탬프 저장(자정을 넘겨도 유지, 30시간 뒤 자동 정리), 섭취 시각 수정, 공유 URL에 누적 잔 포함(`&t=`)
   - 임산부(평균 반감기 10.5시간 · PMID 6954898, 식약처 300mg · NHS/EFSA 200mg 병기)와 청소년(체중×2.5mg) 선택 시 성인 수면 표시선을 끄고 일일 권고량과 추정 잔량만 안내

---

## 실행 및 검증

```bash
# 1. 정적 사이트 빌드 (로컬 캐시 사용, API 호출 없음)
python3 caffeine/scripts/build.py

# 2. 단위 테스트 (Python 5건 + 약동학 12건 + 원재료 검사기 24건)
python3 -m unittest discover -s caffeine/tests -v
node --test caffeine/tests/test_calc.mjs caffeine/tests/test_ingredients.mjs

# 3. 브라우저 E2E 검증 (320 / 360 / 390 / 1280px)
python3 caffeine/tests/e2e_browser.py

# 4. 로컬 실행 (http://localhost:8760)
python3 -m http.server 8760 -d caffeine/site

# 5. 주간 갱신 (GENRANK_API_KEY를 .env에 설정 후)
python3 caffeine/scripts/fetch.py && python3 caffeine/scripts/build.py
```

---

## 한계와 주의사항

- **한 주, 특정 모델 측정 결과**: ‘카페인 없음’ 오표기 사례 3건은 모두 `2026-12-20` 주 `google/gemini-3.5-flash-lite` 답변에서 확인된 것으로, 모든 AI나 일반 앱 전체로 일반화하지 않습니다.
- **mg 미공개 제품과 비공식 참고값**: `오설록 달빛걷기`, `쿠스미티 부스트`는 공식 mg이 공개되지 않아 추정 숫자를 넣지 않고 원재료명만 대조했습니다. 브랜드 공식 표기를 직접 확인하지 못한 일부 RTD·티백·초콜릿은 출처와 `unverified` 상태를 데이터에 명시했습니다.
- **비의료 안내**: 반감기 계산은 성인 평균(5시간, 개인차 큼 · 임신 후반 평균 10.5시간)에 기반한 체내 추정 잔량이며, 실제 수면 여부나 잠드는 시각을 보장하지 않습니다. 25mg과 50mg은 본 서비스가 정한 표시선입니다.
- **사용한 도구와 자산**: Python 3, Vanilla JS, Canvas 2D, Pillow, Playwright(검증), Gowun Batang 폰트(SIL OFL, `pyftsubset` WOFF2 약 162KB 경량화). 침실 배경 2장과 무브랜드 음료 스튜디오 사진 9종은 이미지 생성 AI(Nano Banana)로 생성해 WebP로 최적화했습니다. 런타임 외부 AI API 비용은 0원입니다.
