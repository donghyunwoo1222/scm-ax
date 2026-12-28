"use client"; // 개수를 불러와 상태로 그리고, 숨김 기록을 브라우저 저장소에 남긴다

import Link from "next/link"; // 각 단계 화면으로 가는 링크
import { useEffect, useState } from "react";

import { apiList } from "../../lib/api"; // 목록 API (meta.total 만 쓴다)
import { useMe } from "../../lib/me"; // 회사 번호 (숨김 기록을 회사마다 따로 둔다)
import { SETUP_DONE_EVENT } from "../../lib/screen-tour"; // 시작하기가 끝난 회사에서만 화면 안내를 자동으로 열게 알린다
import { checklistView, hideChecklist, isChecklistHidden, showChecklist, type SetupCounts } from "../../lib/setup-checklist"; // 단계·완료 판단·숨기기·다시 보기
import { S } from "../../lib/styles"; // 화면 공통 스타일
import styles from "./setup-checklist-card.module.css";

// 한 줄만 받아 전체 개수(meta.total)만 본다. 새 표·새 API 없이 이미 있는 목록으로 판단한다
const total = (path: string) => apiList(path).then((r) => r.meta.total);

// 저장소를 못 쓰면(비공개 창 등) null
function storage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

// 대시보드 맨 위 "시작하기". 다 끝났거나 개수를 못 불러오면 아무것도 그리지 않고, 숨겼으면 "다시 보기" 버튼만 남긴다
export function SetupChecklistCard() {
  const companyId = useMe()?.company.id; // 로그인 확인 전에는 undefined
  const [counts, setCounts] = useState<SetupCounts | null>(null); // 불러오기 전·실패는 null
  const [hidden, setHidden] = useState(false); // 이 회사의 목록을 숨겼는지

  useEffect(() => {
    let live = true; // 화면을 떠난 뒤 늦게 온 응답은 버린다
    if (companyId === undefined) return; // 어느 회사인지 알아야 숨김 기록을 읽을 수 있다
    Promise.all([
      total("/suppliers?page_size=1"),
      total("/products?page_size=1"),
      total("/inventory-movements?movement_type=RECEIPT&page_size=1"),
      total("/inventory-movements?movement_type=SALE&page_size=1"),
    ]).then(([suppliers, products, receipts, sales]) => {
      if (!live) return;
      const next = { suppliers, products, receipts, sales };
      setHidden(isChecklistHidden(storage(), companyId)); // 이 회사에서 이전에 숨겼는지
      setCounts(next);
      if (checklistView(next).allDone) window.dispatchEvent(new Event(SETUP_DONE_EVENT)); // 끝난 회사: 화면 안내(투어)가 처음 방문이면 열린다
    })
      .catch(() => { /* 하나라도 못 불러오면 틀린 체크를 보이지 않도록 그리지 않는다 */ });
    return () => { live = false; };
  }, [companyId]);

  if (!counts) return null;
  const view = checklistView(counts);
  if (view.allDone) return null; // 모두 끝나면 자동으로 사라진다
  const next = view.steps.find((s) => !s.done); // 다음에 할 한 가지만 주 버튼으로 강조한다

  function toggle() {
    if (hidden) showChecklist(storage(), companyId); // 다시 보기
    else hideChecklist(storage(), companyId); // 숨기기
    setHidden(!hidden);
  }

  return (
    <section style={hidden ? undefined : S.sectionCard} aria-label="시작하기">
      <div className={styles.head}>
        {!hidden && <h2>시작하기 <span style={S.hint}>{view.doneCount} / {view.steps.length}단계 완료</span></h2>}
        <button type="button" className={styles.hide} onClick={toggle}>{hidden ? "시작하기 다시 보기" : "숨기기"}</button>
        {/* 같은 버튼의 글자만 바꿔서 누른 뒤에도 키보드 포커스가 사라지지 않는다 */}
      </div>
      {!hidden && <>
      <div className={styles.bar} role="progressbar" aria-label="시작하기 진행" aria-valuemin={0} aria-valuemax={view.steps.length} aria-valuenow={view.doneCount}>
        <span style={{ width: `${view.doneCount / view.steps.length * 100}%` }} />
      </div>
      <ol className={styles.list}>
        {view.steps.map((s) => (
          <li key={s.key}>
            <span className={`${styles.mark} ${s.done ? styles.markDone : ""}`} aria-hidden="true">{s.done ? "✓" : ""}</span>
            <span className={styles.text}>
              <strong>{s.label}{s.done && <span className={styles.state}> (완료)</span>}</strong>
              {!s.done && <span style={S.hint}>{s.hint}</span>}
            </span>
            {!s.done && <Link href={s.href + s.hash} style={s === next ? S.linkButton : S.linkButtonGhost}>{s.action}</Link>}
          </li>
        ))}
      </ol>
      </>}
    </section>
  );
}
