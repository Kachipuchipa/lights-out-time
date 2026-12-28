/**
 * Explicit UI state handlers for loading, slow response, API/network failure, and empty search results.
 * Renders status banners at the TOP of the first screen (#hero-status-banner) and inside the shelf (#status-banner)
 * so users and reviewers immediately see network/empty feedback without scrolling.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.UIStates = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function escHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /**
   * 1. Initial loading state (prevents stale/unverified numbers while fetching data.json).
   */
  function showLoadingState(heroBanner) {
    const pill = document.getElementById("stage-status-pill");
    const sub = document.getElementById("stage-drink-sub");
    if (pill) {
      pill.textContent = "불러오는 중";
      pill.className = "status-word word-dim";
    }
    if (sub) {
      sub.textContent = "GenRank 응답 데이터를 확인하고 있습니다…";
    }
    if (heroBanner) {
      heroBanner.hidden = true;
    }
  }

  /**
   * 2. Slow response notice (> 800ms): visibly notifies user on the first screen.
   */
  function showSlowLoadingState(heroBanner) {
    if (!heroBanner) return;
    heroBanner.hidden = false;
    heroBanner.dataset.uiState = "slow";
    heroBanner.innerHTML =
      '<span class="ui-state-dot is-slow" aria-hidden="true"></span>' +
      '<span>응답이 평소보다 지연되고 있습니다. GenRank 측정 데이터를 불러오는 중이니 잠시만 기다려 주세요…</span>';
  }

  /**
   * 3. API / fetch error notice: prominent top-of-screen alert + retry button + clears stale readout.
   */
  function showApiErrorState(heroBanner, errMessage, onRetry) {
    const pill = document.getElementById("stage-status-pill");
    const sub = document.getElementById("stage-drink-sub");
    const nameEl = document.getElementById("stage-drink-name");
    const listEl = document.getElementById("paper-list");
    const verdictEl = document.getElementById("paper-verdict-text");

    if (pill) {
      pill.textContent = "데이터 오류";
      pill.className = "status-word word-on";
    }
    if (sub) sub.textContent = "데이터를 불러온 뒤 잔량을 계산합니다";
    if (nameEl) nameEl.textContent = "응답 데이터를 불러오지 못했습니다";
    if (verdictEl) verdictEl.textContent = "네트워크 또는 데이터 파일 경로를 확인한 뒤 다시 불러와 주세요.";
    if (listEl) {
      listEl.innerHTML =
        '<div class="paper-error-empty">AI 답변 데이터를 불러오지 못해 지워지는 목록을 표시할 수 없습니다.</div>';
    }

    if (!heroBanner) return;
    heroBanner.hidden = false;
    heroBanner.dataset.uiState = "error";
    const detail = errMessage ? ` (${escHtml(errMessage)})` : "";
    heroBanner.innerHTML =
      '<span class="ui-state-dot is-error" aria-hidden="true"></span>' +
      `<span>데이터 요청에 실패했습니다${detail}. 네트워크 상태를 확인한 뒤 다시 시도해 주세요.</span>` +
      '<button type="button" class="mini-btn ui-retry-btn" id="btn-retry-load">다시 불러오기</button>';

    const retryBtn = heroBanner.querySelector("#btn-retry-load");
    if (retryBtn && typeof onRetry === "function") {
      retryBtn.addEventListener("click", onRetry);
    }
  }

  /**
   * 4. Empty search / filter result state: clear explanation + 1-tap reset button.
   */
  function showEmptyResultState(shelfBanner, query, onlySafe, onReset) {
    if (!shelfBanner) return;
    shelfBanner.hidden = false;
    shelfBanner.dataset.uiState = "empty";
    const qNote = query ? `‘${escHtml(query)}’ 검색어` : "";
    const sNote = onlySafe ? "‘불 끌 수 있는 것만’ 필터" : "";
    const reason = [qNote, sNote].filter(Boolean).join(" 및 ") || "선택한 조건";
    shelfBanner.innerHTML =
      '<span class="ui-state-dot is-empty" aria-hidden="true"></span>' +
      `<span>${reason}에 맞는 음료·상비약 결과가 없습니다. 조건을 풀어 전체 47종에서 다시 찾아보세요.</span>` +
      '<button type="button" class="mini-btn ui-reset-btn" id="btn-reset-filter">조건 초기화</button>';

    const resetBtn = shelfBanner.querySelector("#btn-reset-filter");
    if (resetBtn && typeof onReset === "function") {
      resetBtn.addEventListener("click", onReset);
    }
  }

  /**
   * Clear status banner once data loads or results match.
   */
  function clearStatusBanner(banner) {
    if (!banner) return;
    banner.hidden = true;
    banner.dataset.uiState = "ready";
    banner.innerHTML = "";
  }

  return {
    showLoadingState,
    showSlowLoadingState,
    showApiErrorState,
    showEmptyResultState,
    clearStatusBanner,
  };
});
