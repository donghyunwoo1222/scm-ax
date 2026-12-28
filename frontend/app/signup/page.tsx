"use client"; // 입력·클릭을 다루는 화면이라 브라우저에서 실행

import Link from "next/link"; // 로그인 화면으로 가는 링크
import { useRouter } from "next/navigation"; // 화면 이동 도구
import { FormEvent, useEffect, useRef, useState } from "react"; // 폼 제출 이벤트, 처음 한 번 실행, 즉시 잠금, 화면 상태

import { api, ApiError } from "../lib/api"; // 공통 API 호출 함수
import { Field } from "../lib/field"; // 라벨이 붙은 입력 항목
import { Me } from "../lib/me"; // 로그인 성공 응답 모양
import { S } from "../lib/styles"; // 화면 공통 스타일
import { Challenge, OtpStep } from "../login/otp-step"; // 로그인 화면과 같은 메일 인증코드 단계

const EMPTY = { company_name: "", admin_name: "", email: "", password: "" }; // 서버로 보내는 입력칸 (이름은 서버 요청과 같다)

// 회사와 첫 관리자를 만드는 가입 화면 (주소 /signup, #171)
export default function SignupPage() {
  const router = useRouter(); // 로그인까지 끝나면 이동에 쓴다
  const [open, setOpen] = useState<boolean | null>(null); // 가입을 받는 중인지 (null = 아직 확인 전)
  const [form, setForm] = useState(EMPTY); // 입력값
  const [again, setAgain] = useState(""); // 비밀번호 확인 입력 (오타 방지, 서버로 보내지 않는다)
  const [agreed, setAgreed] = useState(false); // 가입 안내 동의
  const [error, setError] = useState(""); // 화면에 보일 오류 문장
  const [busy, setBusy] = useState(false); // 요청 중이면 버튼을 잠근다
  const [challenge, setChallenge] = useState<Challenge | null>(null); // 값이 있으면 가입은 끝났고 메일 인증코드 단계 중
  const [created, setCreated] = useState(false); // 가입은 됐지만 이어서 로그인하지 못했다 (다시 가입하지 않고 로그인 화면으로 안내)
  const busyRef = useRef(false); // 연달아 누른 제출을 막는 즉시 표시

  useEffect(() => {
    api("/me", { redirectOn401: false }).then(() => router.replace("/dashboard")).catch(() => {}); // 이미 로그인했으면 대시보드로
    api<{ open: boolean }>("/signup-status", { redirectOn401: false }) // 서버가 가입을 받는지 (메일을 보낼 수 없으면 닫혀 있다)
      .then((status) => setOpen(status.open))
      .catch(() => setError("가입할 수 있는지 확인하지 못했습니다. 잠시 후 새로고침해 주세요."));
  }, [router]);

  // 화면을 떠날 때(Next.js 는 화면을 숨기고 상태를 보관한다) 비밀번호와 지난 가입 결과가 남지 않게 비운다
  useEffect(() => () => {
    setForm((old) => ({ ...old, password: "" }));
    setAgain("");
    setCreated(false);
    setError("");
  }, []);

  const set = (key: keyof typeof EMPTY) => (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value }); // 한 칸만 바꾼다

  // 코드 단계를 이어 갈 수 없을 때: 계정은 이미 있으므로 로그인 화면으로 안내한다
  function toLogin(message: string) {
    setChallenge(null);
    setError(message);
    setCreated(true);
  }

  // 인증까지 끝났을 때. Next.js 가 화면 상태를 보관하므로 다시 열렸을 때 코드 단계가 남지 않게 비운다
  function finish() {
    setChallenge(null);
    router.replace("/dashboard"); // 뒤로 가기로 가입 화면에 돌아오지 않게 replace
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault(); // 새로고침 막기
    if (busyRef.current) return; // 이미 요청 중이면 무시
    setError("");
    if (form.password !== again) { // 두 입력이 다르면 서버에 보내지 않는다
      setError("비밀번호가 서로 일치하지 않습니다.");
      return;
    }
    busyRef.current = true; // 즉시 잠금
    setBusy(true);
    let signedUp = false; // 가입 요청이 성공했는지 (뒤이은 로그인 실패와 구분한다)
    try {
      await api("/companies", { method: "POST", body: { ...form, terms_agreed: agreed }, redirectOn401: false });
      signedUp = true;
      setForm(EMPTY); // 비밀번호가 화면 상태에 남지 않게 바로 비운다 (아래 로그인은 이미 읽어 둔 값을 쓴다)
      setAgain("");
      setAgreed(false);
      // 방금 만든 계정으로 로그인을 시작한다: 서버가 인증코드를 메일로 보낸다
      const result = await api<Me | Challenge>("/auth/login", { method: "POST", body: { email: form.email, password: form.password }, redirectOn401: false });
      if ("otp_required" in result) setChallenge(result);
      else finish();
    } catch (e) {
      const message = e instanceof ApiError ? e.message : "요청을 처리하지 못했습니다."; // 서버 문장을 그대로 보여 준다
      if (signedUp) toLogin(message);
      else setError(message);
    }
    busyRef.current = false;
    setBusy(false);
  }

  const alert = error && <p role="alert" style={S.loginAlert}>{error}</p>; // 오류 문장 (색 + 글자)

  return (
    <main className="login-shell" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
      {/* 소개 칸 없이 카드 하나만 가운데 둔다 */}
      <section className="login-card-pane">
        <div style={S.loginCard}>
          <h1>{challenge ? "이메일 확인" : created ? "가입 완료" : "회사 새로 만들기"}</h1>
          {!challenge && !(open && !created) && alert}
          {/* 입력 폼의 오류는 아래 제출 버튼 바로 위에 보인다 (폼이 길어 맨 위에 두면 화면 밖이다) */}
          {challenge ? (
            <>
              <p style={S.hint}>가입이 끝났습니다. 메일로 받은 코드를 넣으면 바로 시작합니다.</p>
              <OtpStep challenge={challenge} onSuccess={finish} onRestart={toLogin} />
            </>
          ) : created ? (
            <p role="status" style={{ marginTop: "var(--space-md)" }}>회사와 관리자 계정을 만들었습니다. <Link href="/login" ref={(link) => link?.focus()}>로그인 화면</Link>에서 가입한 이메일로 로그인해 주세요.</p>
          ) : open === null ? (
            !error && <p role="status" style={S.hint}>확인 중…</p>
          ) : !open ? (
            <p style={S.hint}>지금은 새 회사 가입을 받지 않습니다.</p>
          ) : (
            <>
              <p style={S.hint}>회사와 첫 관리자 계정을 만듭니다. 직원 계정은 가입한 뒤 관리자가 만들 수 있습니다.</p>
              <form className="field-form field-stack" onSubmit={onSubmit} style={S.formStack}>
                <Field label="회사명"><input value={form.company_name} onChange={set("company_name")} required maxLength={100} autoComplete="organization" style={S.blockFull} />
                </Field>
                <Field label="관리자 이름"><input value={form.admin_name} onChange={set("admin_name")} required maxLength={100} autoComplete="name" style={S.blockFull} />
                </Field>
                <Field label="이메일 (인증코드를 받을 주소)"><input type="email" value={form.email} onChange={set("email")} required autoComplete="username" style={S.blockFull} />
                </Field>
                <Field label="비밀번호 (8자 이상)"><input type="password" value={form.password} onChange={set("password")} required minLength={8} autoComplete="new-password" style={S.blockFull} />
                </Field>
                <Field label="비밀번호 확인"><input type="password" value={again} onChange={(e) => setAgain(e.target.value)} required autoComplete="new-password" style={S.blockFull} />
                </Field>
                <section aria-labelledby="signup-notice" style={{ ...S.hint, fontSize: "var(--text-sm)" }}>
                  <h2 id="signup-notice" style={{ fontSize: "var(--text-sm)" }}>개인정보 수집 안내</h2>
                  <ul style={{ paddingLeft: "var(--space-lg)" }}>
                    <li>항목: 회사명, 이름, 이메일, 비밀번호(암호화해 저장), 접속 주소(알아볼 수 없게 바꿔 저장)</li>
                    <li>목적: 로그인, 인증·업무 메일 발송, 가입 남용 방지</li>
                    <li>보관: 시험 서비스가 끝날 때까지. 그 전에도 데이터가 지워질 수 있습니다</li>
                    <li>동의하지 않을 수 있지만, 그러면 가입할 수 없습니다</li>
                  </ul>
                </section>
                <label><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} required /> 위 안내에 동의합니다 (필수)</label>
                {alert}
                <button type="submit" disabled={busy} style={S.loginSubmit}>{busy ? "만드는 중…" : "회사 만들기"}</button>
              </form>
            </>
          )}
          {!challenge && !created && <p style={{ ...S.hint, marginTop: "var(--space-md)" }}>이미 계정이 있나요? <Link href="/login">로그인</Link></p>}
        </div>
      </section>
    </main>
  );
}
