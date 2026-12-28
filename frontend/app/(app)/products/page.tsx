"use client"; // 목록·폼을 다루는 화면이라 브라우저에서 실행

import Link from "next/link"; // 공급업체와 첫 입고로 이동한다.
import { useSearchParams } from "next/navigation"; // 주소의 ?sort= 읽기 (#456)
import { FormEvent, Suspense, useEffect, useEffectEvent, useRef, useState } from "react"; // 폼 제출, 주소 읽는 부품 감싸기, 처음 한 번 실행, 상태

import { api, apiListAll } from "../../lib/api"; // 공통 API 호출 함수
import { Field } from "../../lib/field"; // 모바일에서 라벨이 테두리에 걸치는 입력 항목
import { ExportButton } from "../../lib/export-button"; // 내보내기 (#191)
import { ErrorText, ListControls, Pager, useList } from "../../lib/list"; // 목록 공통 부품
import { optionSummary } from "../../lib/options"; // 옵션 요약 ("검정 / M")
import { type Product, ProductDetail } from "../../lib/product-detail"; // 품목 한 행 타입과 상세 모달 (#225)
import { unitConversion } from "../../lib/po"; // 발주단위 환산 미리보기
import { StatusBadge } from "../../lib/status-badge"; // 색 + 글자 + 아이콘 상태 배지
import { useToast } from "../../lib/toast"; // 성공 알림 토스트
import { useSubmitLock } from "../../lib/submit-lock"; // 중복 클릭 잠금
import { openNewForm } from "../../lib/new-form"; // 주소가 #new 면 등록 폼을 펼친다 (#465)
import { NEW_FORM_HASH } from "../../lib/setup-checklist"; // 등록 폼을 펼친 채로 여는 주소 표시 (#465)
import { S, bodyRow } from "../../lib/styles"; // 화면 공통 스타일
import { SortHeader } from "../../lib/sort-header"; // 누르면 정렬되는 머리 칸 (지시서 6장 C)
import { parseSort, sortParam, type Sort } from "../../lib/table-sort"; // 정렬 규칙
import { replaceQuery } from "../../lib/url-query"; // 정렬을 주소에 담는다 (#452 와 같은 방식)

type SupplierOption = { id: number; name: string; lead_time_days: number; is_active: boolean }; // 활성·비활성 공급업체 선택지

// 폼 입력값 (모두 글자로 다루고 보낼 때 바꾼다)
const EMPTY = { sku: "", name: "", unit: "", color: "", size: "", spec: "", group_code: "", unit_cost: "", safety_stock: "0", default_supplier_id: "", boxed: false, units_per_box: "", box_unit_cost: "", order_unit: "", min_order_units: "" }; // boxed: "박스 단위로 사나요?"의 답 (서버에는 보내지 않는다)
type Form = typeof EMPTY;

// 이미 쓰인 값을 제안하는 옵션 칸 (#271)
const OPTION_FIELDS = ["color", "size", "spec", "group_code"] as const;
type OptionValues = Record<(typeof OPTION_FIELDS)[number], string[]>;

// 오류 details 의 칸 이름 → 화면 이름
const LABELS = { sku: "SKU", name: "품목명", unit: "재고 단위", color: "색상", size: "사이즈", spec: "규격", group_code: "그룹 코드", unit_cost: "재고 단위 단가", safety_stock: "안전재고", default_supplier_id: "기본 공급업체", units_per_box: "한 박스에 몇 개", box_unit_cost: "한 박스 가격", order_unit: "발주단위 이름", min_order_units: "최소 주문량" };

// 폼 값 → 서버로 보낼 본문 (숫자 칸은 숫자로, 비우면 null → 서버가 422. 0 이상 정수 검사는 서버가 한다)
function toBody(form: Form) {
  const num = (v: string) => (v === "" ? null : Number(v)); // "5000" → 5000
  return {
    sku: form.sku, // 공백 제거·대문자는 서버가 한다 (ts-bk-m → TS-BK-M). 새 등록에서 비우면 서버가 P-0001 처럼 만든다
    name: form.name,
    unit: form.unit,
    color: form.color, // 공백 제거·빈 글자 → null 은 서버가 한다
    size: form.size,
    spec: form.spec,
    group_code: form.group_code, // 대문자 변환도 서버가 한다
    unit_cost: num(form.unit_cost),
    safety_stock: num(form.safety_stock),
    default_supplier_id: num(form.default_supplier_id),
    units_per_box: form.boxed ? num(form.units_per_box) : null, // "아니요"면 박스 설정 3칸을 모두 비운다 (서버는 함께 있거나 함께 없어야 받는다)
    box_unit_cost: form.boxed ? num(form.box_unit_cost) : null,
    order_unit: form.boxed ? form.order_unit.trim() || null : null, // 이름을 비우면 서버가 "박스"
    min_order_units: num(form.min_order_units), // 비우면 null = 제한 없음
  };
}

// 수정 때는 바뀐 칸만 보낸다. 기본 공급업체가 나중에 비활성이 된 품목도 단가 등 다른 칸은 고칠 수 있게
// (기본 공급업체 칸을 보내면 서버가 그 업체를 다시 검사해 비활성이면 409 를 준다)
function changedFields(next: ReturnType<typeof toBody>, before: ReturnType<typeof toBody>) {
  return Object.fromEntries(
    Object.entries(next).filter(([key, value]) => before[key as keyof typeof before] !== value), // 값이 다른 칸만
  );
}

// 품목 화면 (주소 /products): 목록 + 등록·수정 폼 + 비활성·다시 활성
const PRODUCT_SORT_KEYS = ["unit_cost", "safety_stock", "lead_time"] as const; // 서버가 정렬하는 숫자 열 (그 밖은 서버가 422)

// 주소(?sort=)를 읽으려면 Suspense 로 감싸야 한다 (Next.js 규칙)
export default function Page() {
  return <Suspense fallback={<section><h1>품목</h1><p>불러오는 중…</p></section>}><ProductsPage /></Suspense>;
}

function ProductsPage() {
  const [supplierId, setSupplierId] = useState(""); // 품목 목록에서 선택한 기본 공급업체, 빈 값이면 전체
  const sort = parseSort(useSearchParams().get("sort"), PRODUCT_SORT_KEYS); // 주소가 원본: 즐겨찾기로 열어도 같은 정렬
  const onSort = (next: Sort) => replaceQuery({ sort: sortParam(next) }); // 주소만 고친다
  // 정렬은 서버가 쪽을 나누기 전에 한다(지금 쪽 안이 아니라 전체 기준). 예) 단가 큰 순 2쪽 = 전체 21~40번째
  const list = useList<Product>("/products", { default_supplier_id: supplierId, sort: sortParam(sort) }); // 검색·활성·업체·정렬 조건을 서버 쪽 나누기에 함께 보낸다
  const { setPage: setListPage } = list;
  useEffect(() => setListPage(1), [sort?.key, sort?.desc, setListPage]); // 정렬을 바꾸면 1쪽부터
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]); // 목록 필터에 쓸 활성·비활성 공급업체
  const [form, setForm] = useState<Form>(EMPTY); // 폼 입력값
  const [editing, setEditing] = useState<Product | null>(null); // 수정 중인 품목 (null 이면 새 등록)
  const registration = useRef<HTMLDetailsElement>(null); // 목록에서 수정할 때 같은 폼을 연다.
  const [createdSku, setCreatedSku] = useState(""); // 방금 등록한 SKU. 첫 입고로 이어가는 안내에 보인다 (자동으로 만든 코드를 알 수 있게)
  const [error, setError] = useState<unknown>(null); // 저장·버튼 오류
  const [detailId, setDetailId] = useState<number | null>(null); // 상세 모달로 연 품목 번호 (객체 대신 번호만: 목록이 새로고침되면 새 값을 보인다)
  const detail = list.rows.find((p) => p.id === detailId); // 지금 목록에서 찾는다. 쪽 이동·검색으로 사라지면 undefined 라 모달이 닫힌다
  if (detailId !== null && !detail) setDetailId(null); // 사라진 품목 번호는 지워 둔다(나중에 그 쪽으로 돌아와도 모달이 저절로 다시 열리지 않게)

  useEffect(() => {
    let active = true; // 화면을 닫으면 더 불러오거나 상태를 갱신하지 않는다
    async function loadSuppliers() { // 비활성 업체에 연결된 기존 품목도 찾을 수 있게 전체 업체를 모은다
      const options = await apiListAll<SupplierOption>("/suppliers?include_inactive=true"); // 100개씩 끝까지 읽는 공통 함수 (비활성 포함)
      if (active) setSuppliers(options); // 화면이 열려 있을 때만 선택지를 바꾼다
    } // 공급업체 목록 불러오기를 정의한다
    loadSuppliers().catch((e) => { if (active) setError(e); }); // 공급업체를 못 불러오면 기존 오류 영역에 표시한다
    return () => { active = false; }; // 화면을 닫으면 남은 요청 결과를 무시한다
  }, []);

  const [optionValues, setOptionValues] = useState<OptionValues | null>(null); // 옵션 칸에 제안할, 우리 회사가 이미 쓴 값
  // 폼을 펼칠 때 한 번만 받고 글자를 치는 동안은 브라우저가 거른다(요청 0번). 등록하면 폼이 접히므로 다시 펼칠 때 새 값도 들어온다
  function loadOptionValues() {
    api<OptionValues>("/products/option-values").then(setOptionValues).catch(() => {}); // 제안은 도움말이라 못 받아도 직접 입력하면 된다
  }

  const clearEdit = useEffectEvent(() => { if (editing) reset(); }); // 새로 적던 내용은 두고, 수정 중이었을 때만 비운다
  useEffect(() => openNewForm(registration.current, clearEdit), []); // "시작하기"에서 왔으면 등록 폼을 펼친 채로 연다

  function set(field: keyof Form, value: string) {
    setForm({ ...form, [field]: value }); // 한 칸만 바꾼다
  }

  // 박스 답을 바꾸면 최소 주문량을 비운다. 예) "20개부터"가 그대로 "20박스부터"가 되면 100개들이는 2,000개가 된다
  function chooseBoxed(boxed: boolean) {
    const original = editing !== null && boxed === (editing.units_per_box != null); // 수정 중에 저장된 답으로 되돌렸는지
    setForm({ ...form, boxed, min_order_units: original ? String(editing.min_order_units ?? "") : "" }); // 되돌렸으면 저장된 최소 주문량도 되살린다(모르는 새 지워지지 않게)
  }

  function formOf(p: Product): Form {
    return {
      sku: p.sku, name: p.name, unit: p.unit, unit_cost: String(p.unit_cost),
      color: p.color ?? "", size: p.size ?? "", spec: p.spec ?? "", group_code: p.group_code ?? "", // 옵션이 없으면 빈 칸
      safety_stock: String(p.safety_stock), default_supplier_id: String(p.default_supplier.id),
      boxed: p.units_per_box != null, // 박스 설정이 있는 품목은 "예"로 연다
      units_per_box: p.units_per_box == null ? "" : String(p.units_per_box),
      box_unit_cost: p.box_unit_cost == null ? "" : String(p.box_unit_cost),
      order_unit: p.units_per_box == null ? "" : p.order_unit, // 설정이 없으면 서버가 재고 단위를 주므로 빈 칸으로
      min_order_units: p.min_order_units == null ? "" : String(p.min_order_units),
    }; // 품목 → 폼 값
  }

  function startEdit(p: Product) {
    const form = registration.current;
    if (form) {
      form.open = true; // 펼침은 CSS 가 부드럽게 움직인다(.smooth-details)
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches; // 움직임 줄이기를 켠 사람에게는 바로 이동
      form.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" }); // 폼이 있는 위쪽으로 부드럽게 올라간다
      // 펼치는 동안에는 내용이 아직 숨겨져 있어 바로 포커스가 안 먹으므로 다음 화면 갱신 때 준다(스크롤은 다시 튀지 않게 막는다)
      requestAnimationFrame(() => form.querySelector("input")?.focus({ preventScroll: true }));
    }
    setEditing(p); // 수정 모드
    setForm(formOf(p)); // 그 품목 값으로 폼 채우기
    setError(null);
  }

  // 같은 상품의 새 옵션(SKU) 추가: 이 품목 값을 복사해 새 등록 폼을 연다. SKU·색상·사이즈·규격만 비운다
  function startAddOption(p: Product) {
    startEdit(p); // 폼 열기·스크롤·포커스는 수정과 같다
    setEditing(null); // 하지만 새 등록이다
    setForm({ ...formOf(p), sku: "", color: "", size: "", spec: "", group_code: p.group_code ?? p.sku }); // 그룹이 없으면 원래 SKU 를 그룹 코드로 제안
  }

  function reset() {
    setEditing(null); // 새 등록 모드로
    setForm(EMPTY); // 폼 비우기
  }

  const toast = useToast(); // 성공 알림 토스트
  const { run, busy } = useSubmitLock(); // 요청이 끝나기 전 두 번째 클릭은 무시한다

  async function save(event: FormEvent) {
    event.preventDefault(); // 새로고침 막기
    try {
      let sku = ""; // 새로 등록한 SKU (수정이면 빈 글자)
      if (editing === null) sku = (await api<Product>("/products", { method: "POST", body: toBody(form) })).sku; // 등록
      else {
        const body = changedFields(toBody(form), toBody(formOf(editing))); // 바뀐 칸만
        await api(`/products/${editing.id}`, { method: "PATCH", body }); // 수정
      }
      setCreatedSku(sku);
      if (editing !== null) toast("품목을 수정했어요"); // 등록은 아래 링크 문구가 알린다
      reset(); // 성공하면 폼 비우기
      if (registration.current) registration.current.open = false;
      setError(null);
      await list.reload(); // 목록 다시 불러오기
    } catch (e) {
      setError(e); // 서버 message 그대로 (예: SKU 중복, 비활성 업체 선택)
    }
  }

  async function setActive(p: Product, active: boolean) {
    if (!active && !window.confirm(`${p.name}을 비활성화할까요? 새 발주와 추천에서는 제외되며 기존 이력은 남습니다.`)) return;
    try {
      await api(`/products/${p.id}`, { method: "PATCH", body: { is_active: active } }); // 비활성·다시 활성 (삭제는 없다)
      toast(active ? "품목을 다시 활성화했어요" : "품목을 비활성화했어요");
      setError(null);
      reset(); // 수정 폼 안에서 바꾸므로 폼을 닫는다
      if (registration.current) registration.current.open = false;
      await list.reload();
    } catch (e) {
      setError(e);
    }
  }

  // 수정 중인 품목의 기본 공급업체가 비활성이라 선택지에 없으면, 지금 값으로 한 줄 보여준다 (새로 고를 수는 없음)
  const activeSuppliers = suppliers.filter((s) => s.is_active); // 등록·수정 폼에서 새로 고를 수 있는 업체만 남긴다
  const currentMissing = editing && !activeSuppliers.some((s) => s.id === editing.default_supplier.id) ? editing.default_supplier : null; // 기존 연결은 수정 폼에 보여준다

  const factor = Number(form.units_per_box); // 미리보기용 한 박스 수량
  const moq = Number(form.min_order_units); // 미리보기용 최소 주문량
  const boxName = form.order_unit.trim() || "박스"; // 라벨에 쓸 발주단위 이름. 예) PACK → "한 PACK에 몇 개"
  const unitName = form.unit.trim() || "개"; // 라벨에 쓸 재고 단위. 예) 병 → "한 박스에 몇 병"
  const boxPreview = form.boxed && Number.isInteger(factor) && factor >= 1 ? unitConversion(1, boxName, factor, unitName, "=") : null; // 예: "1BOX = 100EA"
  const moqPreview = Number.isInteger(moq) && moq >= 1 && (!form.boxed || boxPreview) ? `최소 ${unitConversion(moq, form.boxed ? boxName : unitName, form.boxed ? factor : 1, unitName, "=")}` : null; // 예: "최소 5BOX = 500EA", 낱개로 사면 "최소 20EA"
  const previews = [boxPreview, moqPreview].filter(Boolean); // 입력한 것만 " · " 로 이어 보인다
  const moqCleared = editing?.min_order_units != null && form.min_order_units === "" && form.boxed !== (editing.units_per_box != null); // 박스 답을 바꿔 원래 있던 값이 비었는지
  const emptyText = list.q || supplierId ? "조건에 맞는 품목이 없습니다." // 검색어나 공급업체 필터를 쓴 결과가 0개
    : list.includeInactive ? "아직 등록한 품목이 없습니다."
    : "아직 등록한 품목이 없습니다. 비활성 품목은 \"비활성 포함\"을 켜면 보입니다."; // 비활성만 있는 회사도 있어 보는 법을 함께 알린다
  return (
    <section>
      <div style={S.detailHeader}>
        <h1>품목</h1>
        <ExportButton path="/products/export" query={list.exportQuery} summary={list.meta ? `품목 ${list.meta.total}건` : null}
          note="내보낸 품목 파일은 가져오기 화면에 다시 올릴 수 있어요. 가져오기는 한 번에 5,000행까지예요" />
      </div>

      {createdSku && <p role="status" style={S.ok}>품목을 등록했습니다. (SKU {createdSku}) <Link href="/receipts#direct-receipt">입고 등록으로 이동</Link></p>}
      <details ref={registration} className="smooth-details" style={S.sectionCard} onToggle={(e) => { if (e.currentTarget.open) loadOptionValues(); }}>
      <summary>{editing ? `${editing.name} 수정` : "품목 등록"}</summary>
      {!editing && activeSuppliers.length === 0 && <p>기본 공급업체가 필요합니다. <Link href={`/suppliers${NEW_FORM_HASH}`}>공급업체 등록</Link></p>}
      <form className="form-compact field-form" onSubmit={(e) => { e.preventDefault(); run(() => save(e)); }} style={S.formGrid}>
        {/* 등록·수정 폼. 모바일에서는 짧은 항목을 두 칸씩 묶고, 설명이 든 긴 라벨은 잘리지 않게 한 줄을 다 쓴다 */}
        <Field label={editing ? "SKU (품목 코드)*" : "SKU (품목 코드, 비우면 자동)"} className="fld-sku"><input value={form.sku} onChange={(e) => set("sku", e.target.value)} /></Field>
        <Field label="품목명*" className="fld-name"><input value={form.name} onChange={(e) => set("name", e.target.value)} /></Field>
        <Field label="색상" className="field-half fld-opt"><input value={form.color} onChange={(e) => set("color", e.target.value)} maxLength={50} placeholder="검정" list="product-color-values" /></Field>
        <Field label="사이즈" className="field-half fld-opt"><input value={form.size} onChange={(e) => set("size", e.target.value)} maxLength={50} placeholder="M" list="product-size-values" /></Field>
        <Field label="규격" className="field-half fld-opt"><input value={form.spec} onChange={(e) => set("spec", e.target.value)} maxLength={50} placeholder="2L, 30롤" list="product-spec-values" /></Field>
        <Field label="그룹 코드" className="field-half fld-opt"><input value={form.group_code} onChange={(e) => set("group_code", e.target.value)} maxLength={50} placeholder="TS-BASIC" list="product-group_code-values" /></Field>
        {/* 이미 쓴 값을 칸 아래에 제안한다. 목록에 없는 새 값도 그대로 입력된다 */}
        {OPTION_FIELDS.map((field) => (
          <datalist key={field} id={`product-${field}-values`}>
            {optionValues?.[field].map((value) => <option key={value} value={value} />)}
          </datalist>
        ))}
        {/* 옵션 4칸은 모두 선택. 같은 상품의 색·사이즈·규격마다 SKU 를 따로 만들고 그룹 코드로 묶는다 */}
        <Field label="재고 단위*" className="field-half fld-unit"><input value={form.unit} onChange={(e) => set("unit", e.target.value)} placeholder="개, 병" /></Field>
        <Field label="재고 단위 단가(원)*" short="단가(원)*" className="field-half fld-cost"><input type="number" inputMode="numeric" value={form.unit_cost} onChange={(e) => set("unit_cost", e.target.value)} /></Field>
        <Field label="안전재고 (여유로 남겨 둘 수량, 모르면 0)" className="fld-safety"><input type="number" inputMode="numeric" value={form.safety_stock} onChange={(e) => set("safety_stock", e.target.value)} /></Field>
        <Field label="기본 공급업체*" className="fld-supplier"><select value={form.default_supplier_id} onChange={(e) => set("default_supplier_id", e.target.value)} style={S.block}>
            <option value="">선택하세요</option>
            {currentMissing && <option value={currentMissing.id}>{currentMissing.name} (비활성, 현재 값)</option>}
            {activeSuppliers.map((s) => ( // 새 연결은 활성 공급업체만 가능하다
              <option key={s.id} value={s.id}>
                {s.name} (입고 소요일 {s.lead_time_days}일)
              </option>
            ))}
          </select></Field>
        {/* 박스로 사는지 먼저 묻고, "예"일 때만 박스 칸을 보인다 (#467) */}
        <fieldset className="box-question">
          <legend>박스 단위로 사나요?</legend>
          {([[false, "아니요, 낱개로 사요"], [true, "예"]] as const).map(([value, text]) => (
            <label key={text}><input type="radio" name="boxed" checked={form.boxed === value} onChange={() => chooseBoxed(value)} /> {text}</label>
          ))}
        </fieldset>
        {form.boxed && <>
          <Field label="발주단위 이름 (비우면 박스)" className="box-field"><input value={form.order_unit} onChange={(e) => set("order_unit", e.target.value)} maxLength={20} placeholder="박스, BOX, PACK" /></Field>
          <Field label={`한 ${boxName}에 몇 ${unitName}*`} className="field-half box-field"><input type="number" inputMode="numeric" min={1} max={1_000_000} step={1} required
            value={form.units_per_box} onChange={(e) => set("units_per_box", e.target.value)} aria-describedby="product-box-hint" /></Field>
          <Field label={`한 ${boxName} 가격(원)*`} className="field-half box-field"><input type="number" inputMode="numeric" min={0} max={100_000_000} step={1} required
            value={form.box_unit_cost} onChange={(e) => set("box_unit_cost", e.target.value)} /></Field>
        </>}
        {/* 최소 주문량은 낱개로 사는 품목에도 있을 수 있어 늘 보인다. 세는 단위만 바뀐다 */}
        <Field label={`최소 주문량 (최소 몇 ${form.boxed ? boxName : unitName}부터)`} className="box-field"><input type="number" inputMode="numeric" min={1} max={1_000_000} step={1}
          value={form.min_order_units} onChange={(e) => set("min_order_units", e.target.value)} placeholder="비우면 제한 없음" aria-describedby="product-box-hint" /></Field>
        <p id="product-box-hint" className="box-hint" style={{ ...S.hint, flexBasis: "100%", margin: 0 }}>
          {previews.length > 0 && <strong>{previews.join(" · ")}</strong>}
          {moqCleared && "세는 단위가 바뀌어 최소 주문량을 비웠어요. 필요하면 새 단위로 다시 적어 주세요."}
        </p>
        <div className="form-actions" style={S.buttons}>
          <button type="submit" disabled={busy || (!editing && activeSuppliers.length === 0)}>{editing === null ? "등록" : "수정 저장"}</button>
          {editing !== null && <button type="button" onClick={reset}>취소</button>}
          {/* 비활성·다시 활성은 목록 표가 아니라 수정 폼 안에서만 한다 (잘못 누르기 어렵게) */}
          {editing !== null && <button type="button" disabled={busy} onClick={() => run(() => setActive(editing, !editing.is_active))}>{editing.is_active ? "비활성" : "다시 활성"}</button>}
        </div>
      </form>
      </details>
      <ErrorText error={error} labels={LABELS} />

      {/* 검색·기본 공급업체·비활성 포함을 표 위 한 줄에 묶는다. */}
      <ListControls placeholder="품목명·SKU·옵션 검색" includeInactive={list.includeInactive} onSearch={list.search} onToggleInactive={list.toggleInactive}
        tableFilter={(
          // 업체를 바꾸면 첫 쪽으로 이동해 새 조건의 결과를 표시한다.
          <select aria-label="기본 공급업체 필터" style={{ maxWidth: "100%" }} value={supplierId} onChange={(event) => { setSupplierId(event.target.value); list.setPage(1); }}>
            <option value="">전체 공급업체</option>{/* 기본값은 업체를 제한하지 않는다. */}
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.is_active ? "" : " (비활성)"}</option>)}{/* 기존 품목을 찾을 수 있도록 비활성 업체도 보여준다. */}
          </select>
        )}
      />
      <ErrorText error={list.error} />
      <div className="table-box">
      <table style={{ ...S.table, marginTop: 0 }}>
        <thead>
          <tr style={S.headRow}>
            <th>SKU</th><th>품목명</th><th>옵션</th><th>단위</th><SortHeader label="단가" col="unit_cost" sort={sort} onSort={onSort} style={S.num} /><SortHeader label="안전재고" col="safety_stock" sort={sort} onSort={onSort} style={S.num} /><th>기본 공급업체</th><SortHeader label="입고 소요일" col="lead_time" sort={sort} onSort={onSort} style={S.num} /><th>상태</th>
          </tr>
        </thead>
        <tbody>
          {list.rows.map((p) => (
            <tr key={p.id} style={bodyRow(p.is_active)}>
              {/* 비활성 행은 흐리게 */}
              <td style={S.nowrap}>{p.sku}</td>
              <td><button type="button" className="text-button" aria-label={`${p.name} 상세 보기`} aria-haspopup="dialog" onClick={() => setDetailId(p.id)}>{p.name}</button></td>
              {/* 품목 이름을 누르면 상세 모달이 열리고, 수정은 모달의 "수정" 버튼으로 위 폼을 연다(#225) */}
              <td>{optionSummary(p)}{p.group_code && <span style={S.sub}><Link href={`/inventory?group=${encodeURIComponent(p.group_code)}`} aria-label={`그룹 ${p.group_code} 재고 모아 보기`}>그룹 {p.group_code}</Link></span>}</td>
              {/* 옵션이 없으면 빈 칸 */}
              <td>{p.unit}</td>
              <td style={S.num}>
                {p.unit_cost.toLocaleString("ko-KR")}원
                {p.units_per_box != null && p.box_unit_cost != null && (
                  <span style={S.sub}>{p.units_per_box.toLocaleString("ko-KR")}{p.unit}/{p.order_unit} · {p.box_unit_cost.toLocaleString("ko-KR")}원/{p.order_unit}</span>
                )}
              </td>
              {/* 5000 → 5,000원 */}
              <td style={S.num}>{p.safety_stock}</td>
              <td>{p.default_supplier.name}</td>
              <td style={S.num}>{p.default_supplier.lead_time_days}일</td>
              <td style={S.nowrap}>{p.is_active ? <StatusBadge kind="ok">활성</StatusBadge> : <StatusBadge kind="unknown">비활성</StatusBadge>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      {list.isCurrent && list.meta?.total === 0 && <p style={S.empty}>{emptyText}</p>}{/* 지금 조건의 응답이 온 뒤에만 보인다(이전 결과로 잘못 안내하지 않게) */}
      <Pager meta={list.meta} onPage={list.setPage} />
      {detail && <ProductDetail key={detail.id} product={detail} onClose={() => setDetailId(null)} onEdit={startEdit} onAddOption={startAddOption} />}
    </section>
  );
}
