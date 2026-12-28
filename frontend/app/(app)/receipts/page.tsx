"use client"; // 폼 부품을 쓰는 화면

import Link from "next/link"; // 기존 발주 대기 목록으로 연결한다
import { useSearchParams } from "next/navigation"; // "시작하기"에서 보낸 ?opening=1 을 읽는다
import { Suspense } from "react"; // 주소를 읽는 부분만 브라우저에서 그린다
import { AdjustLink } from "../../lib/adjust-link"; // 실사 조정 안내 링크
import { MovementForm } from "../../lib/movement-form"; // 입출고 등록 폼
import { OPENING_STOCK_MEMO } from "../../lib/setup-checklist"; // 기초 재고 메모 글자
import { S } from "../../lib/styles"; // 공통 카드와 버튼 모양

const DIRECT_HINT = "창고에 이미 있던 재고나 반품처럼, 연결할 발주서가 없는 물건을 등록합니다."; // 카드와 모바일 안내가 같은 문장을 쓴다

const GUIDE = { marginBottom: "var(--space-sm)" } as const; // 안내 문장과 아래 입력칸 사이 간격

// 직접 입고 폼. ?opening=1 이면 창고에 이미 있던 재고(기초 재고)를 넣는 중이라 메모를 미리 채우고 날짜 뜻을 알려 준다 (#466)
function DirectReceiptForm() {
  const opening = useSearchParams().get("opening") === "1";
  return (
    <>
      {opening ? (
        <p style={GUIDE}>
          품목이 몇 개면 아래에서 하나씩 넣고, 많으면 <Link href="/receipt-import?opening=1">파일로 한 번에 넣기</Link>를 쓰세요.
          입고일은 창고에서 수량을 센 날로 적으세요. 품목의 첫 기록이면 그날부터 14일이 지나야 발주 추천을 계산합니다.
        </p>
      ) : (
        <p style={GUIDE}>
          창고에 이미 있던 재고를 처음 넣나요?{" "}
          <Link href="/receipts?opening=1#direct-receipt">화면에서 하나씩 넣기</Link> · <Link href="/receipt-import?opening=1">파일로 한 번에 넣기</Link>
        </p>
      )}
      <MovementForm key={String(opening)} types={["RECEIPT"]} initialMemo={opening ? OPENING_STOCK_MEMO : ""} />
    </>
  );
}

// 입고 종류를 먼저 구분해 발주 입고가 직접 입고 이력으로 남는 실수를 줄인다.
export default function Page() {
  return (
    <section>
      <h1>입고 등록</h1>
      <div style={S.kpiGrid}>
        <section className="receipt-choice" style={S.card}>
          <h2>발주 입고</h2>
          <p className="receipt-desc">발주서와 도착한 품목과 수량을 대조합니다.</p>
          <p style={{ marginTop: "var(--space-sm)" }}><Link href="/purchase-orders?status=ORDERED" style={S.linkButton}>입고 대기 발주 보기</Link> <Link href="/receipts/schedule" style={S.linkButtonGhost}>입고 예정 일정</Link></p>
        </section>
        <section className="receipt-choice receipt-direct-card" style={S.card}>
          <h2>직접 입고</h2>
          <p>{DIRECT_HINT}</p>
          <p style={{ marginTop: "var(--space-sm)" }}><Link href="/receipts#direct-receipt" style={S.linkButtonGhost}>직접 입고 입력</Link></p>
        </section>
      </div>
      <h2 id="direct-receipt" tabIndex={-1} style={S.sectionTitle}>직접 입고 입력</h2>
      <p className="receipt-direct-hint">{DIRECT_HINT}</p>
      {/* 모바일에서는 위의 직접 입고 카드가 숨겨지므로 설명을 여기에 한 줄로 둔다 */}
      <AdjustLink />
      <Suspense fallback={<p>불러오는 중…</p>}><DirectReceiptForm /></Suspense>
    </section>
  );
}
