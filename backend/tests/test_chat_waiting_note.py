# ruff: noqa: F811  (가져온 fixture on·ai 를 테스트 인자로 받는 pytest 방식)
"""챗봇이 추천 0개일 때 '필요 없음'과 '아직 계산 못 함'을 나눠 답하는지 테스트 (#474). LLM 은 가짜만 쓴다.

두 곳을 본다: 추천 조회 도구(/chat/tools)와 채팅 발주 제안(chat_order.propose, 웹·슬랙 공용).
"""

from datetime import timedelta  # 기대 날짜 계산

import pytest  # 테스트 도구

from app.services import chat_order as co  # 채팅 발주
from tests.helpers import login_as  # 로그인
from tests.test_chat_order import L, ai, link, propose  # noqa: F401  (fixture 포함)
from tests.test_chat_tools import ask, choice, data, fake, on  # noqa: F401  (fixture 포함)
from tests.test_recommendations import OLD, TODAY, add_move, add_product, stock_50_sold_300

ZERO = "지금 발주를 추천하는 품목은 0개예요."  # 조회 도구의 기존 문장
NO_RECORD = " 기록이 없는 품목은 첫 입출고를 기록하면 14일 뒤부터 계산할 수 있어요."  # 이력이 없는 품목 안내


def waiting(count, days=None):
    """기대 문장. days 는 오늘부터 가장 빠른 계산 가능일까지 남은 날."""
    text = f" 아직 계산할 수 없는 품목이 {count}개 있어요."
    return text if days is None else f"{text} 가장 빠른 계산 가능일은 {(TODAY + timedelta(days=days)).isoformat()}이에요."


def new_product(session, world, sku, days_ago, key="a"):
    """첫 입고가 days_ago 일 전인 품목 (14일 미만이면 데이터 부족)."""
    p = add_product(session, world, sku, key=key)
    add_move(session, world, p, "RECEIPT", "IN", 10, days_ago, key=key)


def two_waiting(session, world):
    new_product(session, world, "D10", 10)  # 4일 뒤 계산 가능
    new_product(session, world, "D12", 12)  # 2일 뒤 계산 가능 (더 빠름)


def no_record(session, world):
    add_product(session, world, "EMPTY")  # 입출고 기록 없음


def mixed(session, world):
    two_waiting(session, world)
    no_record(session, world)
    new_product(session, world, "NOSALE", OLD)  # 판매 없음(NO_SALES_30D): 기다려도 풀리지 않아 세지 않는다


def not_waiting(session, world):
    new_product(session, world, "NOSALE", OLD)  # 제외됐지만 계산 대기는 아니다


def other_company_only(session, world):
    new_product(session, world, "B-NEW", 13, key="b")  # 회사 B 만 대기 중


def both_companies(session, world):
    two_waiting(session, world)
    other_company_only(session, world)  # B 의 날짜(내일)가 더 빠르지만 A 답에 섞이면 안 된다


CASES = [
    (two_waiting, waiting(2, 2)),
    (no_record, waiting(1) + NO_RECORD),
    (mixed, waiting(3, 2) + NO_RECORD),
    (not_waiting, ""),
    (other_company_only, ""),
    (both_companies, waiting(2, 2)),
]


@pytest.mark.parametrize(("setup", "note"), CASES)
def test_query_tool_tells_waiting_from_not_needed(client, world, session, on, monkeypatch, setup, note):
    """조회 도구: 0개 문장 뒤에 대기 안내만 붙고, 표는 빈 채로, LLM 호출은 도구 고르기 1번뿐이다."""
    setup(session, world)
    session.commit()
    login_as(client)
    llm_client = fake(monkeypatch, choice("recommendations"))
    result = data(ask(client, "발주 추천해 줘"))["result"]
    assert result["summary"] == ZERO + note
    assert result["rows"] == [] and result["total"] == 0
    assert len(llm_client.calls) == 1


@pytest.mark.parametrize(("setup", "note"), CASES)
def test_chat_order_tells_waiting_from_not_needed(session, world, ai, setup, note):
    """채팅 발주: 0개면 LLM 을 부르지 않고 토큰도 없다. 결과 코드(NO_ITEMS)는 그대로다."""
    setup(session, world)
    link(session, world, "a_staff")
    reply = propose(session, world, ai, L(1))
    assert reply.text == co.MSG_NO_ITEMS + note
    assert reply.outcome == "NO_ITEMS" and reply.token is None and not ai.calls


def test_no_note_when_something_is_recommended(client, world, session, on, monkeypatch):
    """추천이 1개라도 있으면 대기 품목이 있어도 지금 문장 그대로다."""
    stock_50_sold_300(session, world, "BUY")
    two_waiting(session, world)
    session.commit()
    login_as(client)
    fake(monkeypatch, choice("recommendations"))
    assert data(ask(client, "발주 추천해 줘"))["result"]["summary"] == "지금 발주를 추천하는 품목은 1개예요."


def test_chat_order_with_recommendation_ignores_waiting(session, world, ai):
    """추천이 1개라도 있으면 채팅 발주도 기존 흐름 그대로이고, 대기 품목은 답에도 LLM 에 보내는 글에도 없다."""
    stock_50_sold_300(session, world, "BUY")
    two_waiting(session, world)
    link(session, world, "a_staff")
    reply = propose(session, world, ai, L(1))
    assert reply.outcome == "OK" and reply.token and "아직 계산할 수 없는" not in reply.text
    assert len(ai.calls) == 1 and "D10" not in ai.calls[0][1] and "D12" not in ai.calls[0][1]
