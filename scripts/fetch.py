#!/usr/bin/env python3
"""Fetch weekly GenRank API v2 responses for caffeine-related questions.

Reads GENRANK_API_KEY from environment or parent .env file.
Never prints or writes the API key into build outputs.
"""
import json
import os
import pathlib
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
DRINKS_PATH = ROOT / "data" / "drinks.json"
DEFAULT_CACHE = ROOT.parent / ".cache"
BASE_URL = "https://www.genrank.com/api/v2"


def load_api_key() -> str:
    key = os.environ.get("GENRANK_API_KEY", "").strip()
    if key:
        return key
    for env_path in (ROOT / ".env", ROOT.parent / ".env"):
        if env_path.exists():
            for line in env_path.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if line.startswith("GENRANK_API_KEY="):
                    return line.split("=", 1)[1].strip().strip('"').strip("'")
    return ""


def api_get(path: str, api_key: str) -> dict:
    req = urllib.request.Request(
        f"{BASE_URL}{path}",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Accept": "application/json",
            "User-Agent": "lights-out-caffeine/1.0",
        },
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main() -> int:
    api_key = load_api_key()
    if not api_key:
        print("GENRANK_API_KEY가 설정되어 있지 않습니다. .env에 추가한 뒤 다시 실행하세요.", file=sys.stderr)
        return 1

    runs = api_get("/runs?language=ko&limit=1", api_key)
    run_list = runs.get("runs") or runs.get("data") or []
    if not run_list:
        print("최신 측정 주(runs)를 찾지 못했습니다.", file=sys.stderr)
        return 1

    week = run_list[0].get("week_start") or run_list[0].get("week")
    out_dir = DEFAULT_CACHE / week / "results"
    out_dir.mkdir(parents=True, exist_ok=True)

    cfg = json.loads(DRINKS_PATH.read_text(encoding="utf-8"))
    slugs = [q["slug"] for q in cfg["questions"]]
    fetched = 0
    for slug in slugs:
        data = api_get(f"/questions/{slug}/results?week={week}&language=ko", api_key)
        resps = data.get("responses") or []
        if len(resps) < 6:
            print(f"경고: {slug} 응답이 {len(resps)}건뿐이라 갱신을 중단합니다.", file=sys.stderr)
            return 2
        (out_dir / f"{slug}.json").write_text(
            json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        fetched += 1
        print(f"저장 완료 ({fetched}/{len(slugs)}): {slug} [{week}]")

    print(f"완료: {week} 주 {fetched}개 질문 저장 → {out_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
