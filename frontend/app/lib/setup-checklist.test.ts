// 시작하기 체크리스트 시험. 실행: npm test (node --test)
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { OPENING_STOCK_MEMO, SETUP_STEPS, checklistView, hideChecklist, isChecklistHidden, nextStepAfter, showChecklist } from "./setup-checklist.ts";

const here = dirname(fileURLToPath(import.meta.url));
const none = { suppliers: 0, products: 0, receipts: 0, sales: 0 };

// 메모리 저장소: 시험용 localStorage
function memoryStore() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
}

test("단계 순서는 공급업체 → 품목 → 첫 입고 → 첫 판매", () => {
  assert.deepEqual(SETUP_STEPS.map((s) => s.key), ["supplier", "product", "receipt", "sale"]);
});

test("개수가 0이면 모두 미완료, 1 이상이면 그 단계만 완료", () => {
  assert.deepEqual(checklistView(none).steps.map((s) => s.done), [false, false, false, false]);
  const view = checklistView({ ...none, suppliers: 1, products: 3 });
  assert.deepEqual(view.steps.map((s) => s.done), [true, true, false, false]);
  assert.equal(view.doneCount, 2);
  assert.equal(view.allDone, false);
});

test("순서와 상관없이 데이터대로 체크한다 (공급업체 없이 판매만 있어도 판매 단계는 완료)", () => {
  assert.deepEqual(checklistView({ ...none, sales: 2 }).steps.map((s) => s.done), [false, false, false, true]);
});

test("네 단계를 모두 끝내면 allDone", () => {
  const view = checklistView({ suppliers: 1, products: 1, receipts: 1, sales: 1 });
  assert.equal(view.allDone, true);
  assert.equal(view.doneCount, 4);
});

test("링크는 실제 화면 폴더로 간다", () => {
  for (const s of SETUP_STEPS) assert.ok(existsSync(join(here, "../(app)", s.href.slice(1))), s.href);
});

test("숨기기는 저장소에 기억하고, 저장소를 못 쓰면 숨기지 않는다", () => {
  const store = memoryStore();
  assert.equal(isChecklistHidden(store), false);
  hideChecklist(store);
  assert.equal(isChecklistHidden(store), true);
  assert.equal(isChecklistHidden(null), false); // 저장소 없음: 숨김 기록 없음
  assert.doesNotThrow(() => hideChecklist(null));
  const broken = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); } };
  assert.equal(isChecklistHidden(broken), false);
  assert.doesNotThrow(() => hideChecklist(broken));
});

test("회사 A에서 숨겨도 회사 B는 보이고, 다시 보기로 A도 되살린다 (#465)", () => {
  const store = memoryStore();
  hideChecklist(store, 1);
  assert.equal(isChecklistHidden(store, 1), true);
  assert.equal(isChecklistHidden(store, 2), false);
  hideChecklist(store, 2);
  showChecklist(store, 1);
  assert.equal(isChecklistHidden(store, 1), false);
  assert.equal(isChecklistHidden(store, 2), true); // 다른 회사의 숨김은 그대로
  assert.doesNotThrow(() => showChecklist(null, 1));
  assert.doesNotThrow(() => showChecklist({ removeItem: () => { throw new Error("x"); } }, 1));
});

test("체크리스트 버튼의 # 자리를 그 화면이 실제로 처리한다 (#465)", () => {
  const page = (href: string) => readFileSync(join(here, "../(app)", href.slice(1), "page.tsx"), "utf8");
  for (const s of SETUP_STEPS.filter((x) => x.hash === "#new")) assert.match(page(s.href), /openNewForm\(registration\.current, clearEdit\)/, s.href);
  assert.deepEqual(SETUP_STEPS.filter((x) => x.hash === "#new").map((x) => x.key), ["supplier", "product"]);
  assert.ok(page("/receipts").includes('id="direct-receipt"')); // 입고 버튼은 직접 입고 입력 자리로 간다
});

test("지금 있는 재고 단계는 메모가 채워진 입고 폼으로 가고, 입고 화면이 두 길을 안내한다 (#466)", () => {
  const step = SETUP_STEPS.find((s) => s.key === "receipt")!;
  assert.equal(step.label, "지금 있는 재고 입력");
  assert.equal(step.href + step.hash, "/receipts?opening=1#direct-receipt");
  const page = readFileSync(join(here, "../(app)/receipts/page.tsx"), "utf8");
  assert.match(page, /get\("opening"\) === "1"/); // 주소를 읽어
  assert.match(page, /initialMemo=\{opening \? OPENING_STOCK_MEMO : ""\}/); // 메모를 채우고
  assert.match(page, /href="\/receipt-import\?opening=1"/); // 파일로 넣는 길도 잇는다
  const server = readFileSync(join(here, "../../../backend/app/services/receipt_import.py"), "utf8");
  assert.ok(server.includes(`OPENING_STOCK_MEMO = "${OPENING_STOCK_MEMO}"`)); // 파일로 넣어도 같은 메모
});

test("입고 뒤에는 판매가 0건일 때만, 판매 뒤에는 그 판매가 첫 건일 때만 다음 단계를 안내한다 (#465)", () => {
  assert.equal(nextStepAfter("RECEIPT", 0)?.href, "/shipments");
  assert.equal(nextStepAfter("RECEIPT", 1), null); // 판매가 있으면 안내할 필요가 없다
  assert.equal(nextStepAfter("SALE", 1)?.href, "/recommendations");
  assert.equal(nextStepAfter("SALE", 2), null);
  for (const type of ["DISPOSAL", "OTHER_OUT", "ADJUSTMENT"]) assert.equal(nextStepAfter(type, 0), null, type);
});
