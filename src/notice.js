/* 첫 화면 맨 위의 세 가지 안내: 느린 응답, 받지 못함(까닭과 다시 시도), 빈 결과는 음료 찾기의 #shelf-empty. */
window.UIStates = {
  notice(kind, why = "", retry = null) {
    const box = document.getElementById("notice"), text = document.getElementById("notice-text"), again = document.getElementById("notice-retry");
    box.hidden = !kind; box.dataset.kind = kind || "";
    if (kind === "slow") { text.textContent = "AI의 답을 불러오는 중입니다. 평소보다 오래 걸리고 있습니다."; again.hidden = true; }
    if (kind === "error") { text.textContent = `AI의 답을 불러오지 못했습니다 (${why}). 인터넷 연결을 확인해 주세요.`; again.hidden = false; again.onclick = retry; }
  },
};
