"""회사 가입·로그인·내 정보의 요청·응답 모양."""

import re  # 이메일 모양 검사
from typing import Annotated, Literal  # 타입에 검사를 덧붙이는 도구, 허용값을 정해 두는 타입

from pydantic import AfterValidator, BaseModel, Field  # 검사 도구, 모양 정의

# 새로 만드는 주소는 하나만 허용한다: 쉼표·공백·꺾쇠가 섞이면 메일 하나가 여러 사람에게 가서 인증코드를 엉뚱한 사람이 받을 수 있다 (#171)
EMAIL_SHAPE = re.compile(r"[a-z0-9.!#$%&'*+/^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)*")


def normalize_email(value: str) -> str:
    """앞뒤 공백 제거 + 소문자. Admin@A.com 과 admin@a.com 을 같은 이메일로 본다."""
    value = value.strip().lower()  # 정리
    if "@" not in value:  # 최소한의 형식 검사 (정식 검사 라이브러리는 넣지 않았다)
        raise ValueError("이메일 형식이 아닙니다.")
    return value


def check_new_email(value: str) -> str:
    """계정을 새로 만들 때만 거는 엄격한 검사. 로그인·재설정에 걸면 예전 규칙으로 만든 계정(예: a=b@example.com)이 막힌다."""
    if not EMAIL_SHAPE.fullmatch(value):  # 전체가 주소 하나의 모양이어야 한다
        raise ValueError("이메일 형식이 아닙니다.")
    return value


Email = Annotated[str, AfterValidator(normalize_email)]  # 이미 있는 계정을 찾는 이메일 칸 (로그인·재설정)
NewEmail = Annotated[Email, AfterValidator(check_new_email)]  # 새 계정의 이메일 칸 (회사 가입·직원 생성): 정리한 뒤 엄격한 검사
Text = Annotated[str, Field(min_length=1, max_length=100)]  # 이름류: 1~100자


class CompanySignup(BaseModel):
    company_name: Text  # 회사명
    admin_name: Text  # 첫 관리자 이름
    email: NewEmail  # 첫 관리자 로그인 이메일
    password: str  # 비밀번호 (길이 규칙은 auth/security.validate_password 한 곳에서 검사)
    terms_agreed: Literal[True]  # 가입 안내 동의(#171). true 가 아니면 422. 가입에 필수라 동의 시각 = 회사 생성 시각


class LoginRequest(BaseModel):
    email: Email  # 로그인 이메일
    password: str  # 비밀번호


class CompanyOut(BaseModel):
    id: int  # 회사 번호
    name: str  # 회사명


class MeOut(BaseModel):
    """내 정보. 비밀번호 해시는 칸 자체가 없어 응답에 들어갈 수 없다."""

    name: str  # 이름
    email: str  # 이메일
    role: str  # ADMIN / STAFF
    company: CompanyOut  # 소속 회사
    must_change_password: bool  # 참이면 화면이 비밀번호 변경 화면으로 보낸다
    otp_notice: str | None = None  # 유예 중 관리자에게 보여 줄 메일 인증코드 안내 (#179)


class PasswordChange(BaseModel):
    current_password: str  # 지금 쓰는(임시) 비밀번호
    new_password: str  # 새 비밀번호 (길이 규칙은 validate_password 한 곳에서 검사)


class ResetRequest(BaseModel):
    email: Email  # 재설정 메일을 받을 이메일


class ResetConfirm(BaseModel):
    token: str = Field(min_length=1, max_length=200)  # 메일 링크의 토큰
    new_password: str  # 새 비밀번호 (길이 규칙은 validate_password 한 곳에서 검사)


class OtpVerify(BaseModel):
    code: str = Field(pattern=r"^[0-9]{6}$")  # 메일로 받은 6자리 숫자 (#179)
