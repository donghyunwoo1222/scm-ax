// 시작하기 체크리스트 규칙 (대시보드). 화면 없이 시험할 수 있게 계산만 따로 둔다.

export type SetupKey = "supplier" | "product" | "receipt" | "sale";
export type SetupCounts = { suppliers: number; products: number; receipts: number; sales: number }; // 단계별 실제 데이터 개수 (목록 API의 meta.total)

export const NEW_FORM_HASH = "#new"; // 주소 끝에 붙으면 공급업체·품목 화면이 등록 폼을 펼친 채로 연다

// 단계 순서는 업무 순서: 품목에는 공급업체가 필요하고, 판매(출고)는 재고가 있어야 한다
// hash 는 그 화면에서 바로 입력할 자리 (출고 화면은 폼이 맨 위라 필요 없다)
export const SETUP_STEPS: { key: SetupKey; label: string; hint: string; href: string; hash: string; action: string }[] = [
  { key: "supplier", label: "공급업체 등록", hint: "물건을 사 오는 곳과 입고 소요일(리드타임)을 적어요.", href: "/suppliers", hash: NEW_FORM_HASH, action: "공급업체 등록하기" },
  { key: "product", label: "품목 등록", hint: "관리할 상품과 기본 공급업체를 정해요.", href: "/products", hash: NEW_FORM_HASH, action: "품목 등록하기" },
  { key: "receipt", label: "첫 입고", hint: "처음 들어온 수량을 기록하면 현재고가 생겨요.", href: "/receipts", hash: "#direct-receipt", action: "입고 등록하기" },
  { key: "sale", label: "첫 판매(출고)", hint: "판매 기록이 쌓여야 발주 추천을 계산할 수 있어요.", href: "/shipments", hash: "", action: "출고 등록하기" },
];

const COUNT_OF: Record<SetupKey, keyof SetupCounts> = { supplier: "suppliers", product: "products", receipt: "receipts", sale: "sales" };

// 개수가 1 이상이면 그 단계는 끝난 것 (다른 단계와 상관없이 데이터대로 판단)
export function checklistView(counts: SetupCounts) {
  const steps = SETUP_STEPS.map((s) => ({ ...s, done: counts[COUNT_OF[s.key]] > 0 }));
  const doneCount = steps.filter((s) => s.done).length;
  return { steps, doneCount, allDone: doneCount === steps.length };
}

// 입출고 등록에 성공한 뒤 보여 줄 다음 단계. salesTotal 은 방금 등록한 것까지 센 판매 기록 수
// 판매가 1건이라도 있으면 시작하기의 마지막 단계가 끝난 회사라 입고 뒤에는 안내하지 않는다
// 예) 입고 뒤 판매 0건 → 첫 판매 안내, 판매 뒤 1건 → 방금이 첫 판매라 추천 안내, 판매 뒤 2건 → 없음
export function nextStepAfter(type: string, salesTotal: number): { text: string; href: string } | null {
  if (type === "RECEIPT" && salesTotal === 0) return { text: "다음: 첫 판매 기록하기", href: "/shipments" };
  if (type === "SALE" && salesTotal === 1) return { text: "다음: 추천 준비 상태 보기", href: "/recommendations" };
  return null;
}

// "숨기기" 기록. 이 브라우저에만 남는다 (화면 안내 투어와 같은 방식)
export const CHECKLIST_HIDDEN_KEY = "scm.setup-checklist.hidden.v1";
const hiddenKey = (companyId?: number) => companyId === undefined ? CHECKLIST_HIDDEN_KEY : `${CHECKLIST_HIDDEN_KEY}.${companyId}`; // 회사마다 따로 기록한다. 예) 회사 7 → scm.setup-checklist.hidden.v1.7
type ReadStore = Pick<Storage, "getItem">;
type WriteStore = Pick<Storage, "setItem">;
type RemoveStore = Pick<Storage, "removeItem">;

// 저장소가 없거나 읽다가 오류가 나면 숨김 기록이 없는 것으로 본다 (목록이 보이는 쪽이 안전)
export function isChecklistHidden(storage: ReadStore | null, companyId?: number): boolean {
  try { return storage?.getItem(hiddenKey(companyId)) === "1"; } catch { return false; }
}

// 저장에 실패해도 이번 화면에서는 숨겨진다 (다음 방문에 한 번 더 보일 뿐)
export function hideChecklist(storage: WriteStore | null, companyId?: number) {
  try { storage?.setItem(hiddenKey(companyId), "1"); } catch { /* 저장 실패는 무시 */ }
}

// "시작하기 다시 보기": 숨김 기록을 지운다
export function showChecklist(storage: RemoveStore | null, companyId?: number) {
  try { storage?.removeItem(hiddenKey(companyId)); } catch { /* 지우지 못해도 이번 화면에서는 보인다 */ }
}
