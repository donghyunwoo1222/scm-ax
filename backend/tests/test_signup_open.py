"""회사 가입 열림 조건과 첫 로그인 이메일 확인(#171) 테스트."""

from datetime import timedelta  # 시각 이동

import pytest  # 테스트 도구

from app.config import settings  # 스위치·메일 설정
from app.models import Company, User  # 저장 결과 확인
from tests.test_auth import SIGNUP
from tests.test_login_otp import T0, at, code_of, login, verify

EMAIL = "admin@gana.com"  # SIGNUP 이메일이 소문자로 저장된 값
STATUS = "/api/v1/signup-status"


@pytest.fixture
def mails(monkeypatch):
    """가입을 열고 보낸 메일을 모은다. 시각은 12:00 고정."""
    sent = []
    monkeypatch.setattr(settings, "signup_enabled", True)
    monkeypatch.setattr(settings, "admin_otp_enabled", True)
    monkeypatch.setattr(settings, "smtp_host", "smtp.test")
    monkeypatch.setattr(settings, "smtp_from", "noreply@test")
    monkeypatch.setattr("app.services.po_mail.deliver", sent.append)  # 실제 발송 대신 목록에 담는다
    at(monkeypatch, T0)
    return sent


def sign_up(client, **override):
    return client.post("/api/v1/companies", json={**SIGNUP, **override})


def sign_in(client):
    return login(client, EMAIL, SIGNUP["password"])


def test_signup_is_closed_by_default():
    assert type(settings).model_fields["signup_enabled"].default is False


@pytest.mark.parametrize("name,value", [("signup_enabled", False), ("admin_otp_enabled", False), ("smtp_host", "")])
def test_any_missing_condition_closes_signup(client, session, mails, monkeypatch, name, value):
    """스위치·인증코드·메일 설정 중 하나만 빠져도 상태는 닫힘, 가입은 503 이고 아무것도 저장되지 않는다."""
    opened = client.get(STATUS)
    assert opened.json() == {"data": {"open": True}} and opened.headers["cache-control"] == "no-store"
    monkeypatch.setattr(settings, name, value)
    assert client.get(STATUS).json() == {"data": {"open": False}}  # 이유는 알려 주지 않는다
    r = sign_up(client)
    assert r.status_code == 503 and r.json()["error"]["code"] == "SIGNUP_CLOSED"
    assert session.query(User).filter_by(email=EMAIL).count() == 0


@pytest.mark.parametrize("value", [False, None, "true"])
def test_terms_must_be_true(client, session, mails, value):
    assert sign_up(client, terms_agreed=value).status_code == 422
    body = {k: v for k, v in SIGNUP.items() if k != "terms_agreed"}  # 칸 자체가 없을 때
    assert client.post("/api/v1/companies", json=body).status_code == 422
    assert session.query(Company).filter_by(name=SIGNUP["company_name"]).count() == 0


@pytest.mark.parametrize("email", [
    "victim@a.test,attacker@b.test", "victim@a.test;attacker@b.test", "attacker@b.test victim@a.test",
    "victim@a.test <attacker@b.test>", "=?utf-8?q?victim=40a.test=2c?=x@b.test", "a@b@c.test", "@a.test", "a@",
])
def test_only_one_plain_address(client, mails, email):
    """주소가 둘 이상이거나 메일 머리글로 해석될 글자가 있으면 거절한다 (인증코드가 다른 사람에게도 가는 것 방지)."""
    assert sign_up(client, email=email).status_code == 422
    assert client.post("/api/v1/auth/login", json={"email": email, "password": "x"}).status_code == 422
    assert mails == []


def test_signup_first_login_needs_mail_code(client, session, mails):
    """가입만으로는 로그인되지 않는다. 메일 코드를 맞히면 들어가고, 확인 표시가 꺼진다."""
    r = sign_up(client)
    assert r.status_code == 201 and "set-cookie" not in r.headers  # 가입이 곧 로그인은 아니다
    assert client.get("/api/v1/me").status_code == 401
    assert sign_in(client).json()["data"]["otp_required"] is True
    assert mails[0]["To"] == EMAIL
    assert verify(client, code_of(mails[0])).status_code == 200
    assert client.get("/api/v1/me").json()["data"]["company"]["name"] == SIGNUP["company_name"]
    user = session.query(User).filter_by(email=EMAIL).one()
    session.refresh(user)
    assert user.must_verify_email is False


def test_kill_switch_does_not_let_unverified_in(client, mails, monkeypatch):
    """비상 스위치로 인증코드를 꺼도 확인 안 된 계정은 코드가 필요하다. 한 번 확인한 뒤에는 스위치를 따른다."""
    sign_up(client)
    monkeypatch.setattr(settings, "admin_otp_enabled", False)
    r = sign_in(client)
    assert r.json()["data"]["otp_required"] is True and "access_token" not in r.cookies
    assert verify(client, code_of(mails[0])).status_code == 200
    client.post("/api/v1/auth/logout")
    assert "access_token" in sign_in(client).cookies  # 확인을 마친 관리자는 비상 로그인 가능


def test_unverified_mail_cap(client, mails, monkeypatch):
    """확인 안 된 주소로는 로그인·재발송을 합쳐 1시간에 5통까지. 1시간이 지나면 다시 보낼 수 있다."""
    sign_up(client)
    sign_in(client)
    for i in range(1, 3):  # 재발송 2번 (누적 3통)
        at(monkeypatch, T0 + timedelta(minutes=i))
        assert client.post("/api/v1/auth/otp/resend").status_code == 200
    for i in range(3, 5):  # 새 로그인 2번 (누적 5통)
        at(monkeypatch, T0 + timedelta(minutes=i))
        assert sign_in(client).status_code == 200
    at(monkeypatch, T0 + timedelta(minutes=5))
    for blocked in (client.post("/api/v1/auth/otp/resend"), sign_in(client)):
        assert blocked.status_code == 429 and blocked.json()["error"]["code"] == "OTP_MAIL_LIMIT"
    at(monkeypatch, T0 + timedelta(minutes=59, seconds=59))  # 첫 메일에서 1시간이 되기 직전
    assert sign_in(client).status_code == 429 and len(mails) == 5
    at(monkeypatch, T0 + timedelta(minutes=60))  # 첫 메일이 1시간 창에서 빠진다
    assert sign_in(client).status_code == 200 and len(mails) == 6


def test_last_code_works_after_mail_cap(client, mails, monkeypatch):
    """한도에 걸려도 마지막으로 받은 코드는 쓸 수 있고, 확인을 마치면 이 한도는 적용되지 않는다."""
    sign_up(client)
    for i in range(5):
        at(monkeypatch, T0 + timedelta(minutes=i))
        sign_in(client)
    at(monkeypatch, T0 + timedelta(minutes=5))
    assert client.post("/api/v1/auth/otp/resend").json()["error"]["code"] == "OTP_MAIL_LIMIT"
    assert verify(client, code_of(mails[-1])).status_code == 200
    client.post("/api/v1/auth/logout")
    at(monkeypatch, T0 + timedelta(minutes=6))
    assert sign_in(client).status_code == 200 and len(mails) == 6


def test_two_signups_are_separate_companies(client, session, mails):
    """가입마다 회사가 따로 생기고, 두 번째 관리자는 첫 회사의 직원을 볼 수 없다."""
    sign_up(client)
    sign_up(client, company_name="다라상사", email="owner@dara.test")
    login(client, "owner@dara.test", SIGNUP["password"])
    verify(client, code_of(mails[-1]))
    assert [u["email"] for u in client.get("/api/v1/users").json()["data"]] == ["owner@dara.test"]
