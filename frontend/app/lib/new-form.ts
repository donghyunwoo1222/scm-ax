// 공급업체·품목 화면의 접힌 등록 폼을 펼친 채로 여는 부품 (#465)
import { NEW_FORM_HASH } from "./setup-checklist"; // 주소 끝의 #new

// 주소가 #new 로 끝나면 폼을 펼치고 첫 칸에 커서를 둔다. 화면이 열릴 때 한 번 부른다
// clearEdit: 떠난 화면은 상태가 남으므로, 수정하던 항목이 있으면 비워 새 등록이 기존 항목을 덮어쓰지 않게 한다
export function openNewForm(form: HTMLDetailsElement | null, clearEdit: () => void) {
  if (window.location.hash !== NEW_FORM_HASH || !form) return;
  window.history.replaceState(null, "", window.location.pathname + window.location.search); // 등록한 뒤 새로고침해도 다시 열리지 않게 #new 만 지운다
  clearEdit();
  form.open = true;
  // 펼치는 동안에는 바로 포커스가 안 먹고, Next.js 가 # 주소를 보고 스크롤을 옮기므로 다음 화면 갱신 때 폼 맨 위로 맞춘다
  requestAnimationFrame(() => {
    form.scrollIntoView({ block: "start" }); // 모바일 상단 바에 가리지 않는 여백은 globals.css 의 scroll-margin-top
    form.querySelector("input")?.focus({ preventScroll: true });
  });
}
