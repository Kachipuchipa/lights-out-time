import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { scanIngredients } = require("../src/ingredients.js");

const CASES = [
  // Confirmed caffeine-bearing ingredients -> "found"
  ["오설록 달빛걷기", "후발효차(제주산), 돌배(국산), 캔디류(별사탕), 배향향료제제", "found", ["후발효차"]],
  ["오설록 삼다연 제주영귤", "유기농 후발효차(제주산), 진피(국산), 영귤향", "found", ["유기농 후발효차"]],
  ["쿠스미티 부스트", "마테 47%, 녹차 11%, 시나몬, 생강, 카다몬", "found", ["마테", "녹차"]],
  ["동원 보성홍차 제로", "정제수, 유기농 홍차엽 0.15%, 홍차추출분말, 복숭아농축액", "found", ["유기농 홍차엽"]],
  ["립톤 옐로우 라벨", "홍차 100%(스리랑카산)", "found", ["홍차"]],
  ["트와이닝 얼그레이", "홍차(중국산), 천연베르가못향", "found", ["홍차"]],
  ["오설록 세작", "유기농 녹차(제주산 100%)", "found", ["유기농 녹차"]],
  ["말차 라떼 분말", "우유, 설탕, 제주산 말차 8%", "found", ["말차"]],
  ["우롱차 음료", "정제수, 우롱차 추출액, 비타민C", "found", ["우롱차"]],
  ["보이차 티백", "보이차 100%(중국 운남성)", "found", ["보이차"]],
  ["핫식스 원재료", "정제수, 과라나추출분말, 타우린, 천연카페인", "found", ["과라나추출분말"]],
  ["박카스F 원재료", "타우린 1000mg, 카페인무수물 30mg, 이노시톨", "found", ["카페인무수물"]],
  ["드림카카오 82%", "코코아매스, 설탕, 코코아버터, 코코아분말", "found", ["코코아매스"]],
  ["편의점 컵커피", "정제수, 원유, 커피추출액(브라질산), 설탕", "found", ["커피추출액"]],

  // Ambiguous flavorings / decaf / kombucha -> "check" (NOT falsely "found", NOT falsely "safe")
  ["녹차향 디저트", "정제수, 설탕, 합성향료(녹차향), 구연산", "check", []],
  ["디카페인 아메리카노", "정제수, 디카페인 원두(콜롬비아산)", "check", []],
  ["티젠 콤부차 레몬", "유기농 콤부차분말, 구연산, 레몬과즙분말", "check", []],

  // Non-caffeine herbal/grain teas -> "none_detected" (ZERO false positives!)
  ["오설록 루이보스 문라이트", "루이보스(남아프리카공화국산), 배향, 감초", "none_detected", []],
  ["트와이닝 퓨어 캐모마일", "캐모마일 100%", "none_detected", []],
  ["동서 보리차", "볶은보리 100%(국산) 보리차", "none_detected", []],
  ["동서 옥수수수염차", "옥수수차, 옥수수수염차, 현미", "none_detected", []],
  ["결명자·둥굴레차", "결명자차 50%, 둥굴레차 50%", "none_detected", []],
  ["유자차", "유자당절임 60%, 정제수, 유자차", "none_detected", []],
  ["무카페인 제로 탄산", "정제수, 탄산가스, 구연산, 라임향, 무카페인", "none_detected", []],
];

test("scanIngredients accurately classifies 24 real Korean product labels without false positives", () => {
  for (const [name, text, expectedStatus, mustContain] of CASES) {
    const res = scanIngredients(text);
    assert.equal(res.status, expectedStatus, `${name}: expected ${expectedStatus}, got ${res.status}`);
    for (const term of mustContain) {
      const allTerms = res.found.flatMap((f) => f.terms);
      assert.ok(
        allTerms.some((t) => t.includes(term)),
        `${name}: expected term '${term}' in ${JSON.stringify(allTerms)}`
      );
    }
  }
});

test("scanIngredients handles empty text safely", () => {
  assert.equal(scanIngredients("   ").status, "empty");
});
