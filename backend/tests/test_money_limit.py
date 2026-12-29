"""발주서 합계 금액 상한 9,007,199,254,740,991원 (#282 B4, #481): 품목 원화 합계·원가·부가세 포함 합계 중 하나라도 넘으면 422.

규칙 문서: docs/06-system-design/money-rules.md 의 "B4. 금액 상한".
"""

import pytest  # 테스트 도구
from sqlalchemy import func, select  # 개수 세기

from app.models import Product, PurchaseOrder, PurchaseOrderItem  # 표
from app.schemas.common import MAX_TOTAL_WON  # 상한
from tests.helpers import login_as  # 공통 로그인
from tests.test_po_cost import URL, create, fx, fx_on, krw  # noqa: F401 (fx_on 은 자동 픽스처: 외화 입력을 켠다)
from tests.test_recommendations import stock_50_sold_300  # 추천 160개가 나오는 품목

MAX_PRICE = 100_000_000  # 원화 단가 입력 상한
MAX_QTY = 1_000_000  # 수량 입력 상한
MAX_FX = {"currency": "USD", "exchange_rate": "9999.99"}  # 환율 입력 상한


@pytest.fixture
def many(world, session):
    """회사 A 품목 91개, 지금 단가는 모두 1억 원(재발주가 이 단가를 쓴다)."""
    out = [Product(company_id=world["a_company"].id, sku=f"M{n}", name=f"품목{n}", unit="개", unit_cost=MAX_PRICE,
                   default_supplier_id=world["a_supplier"].id) for n in range(91)]
    session.add_all(out)
    session.commit()
    return out


def krw_lines(products, last):
    """품목 합 = 81줄 × 100조 + 88,362,900,000,000 + last. last 58,855,447 이면 부가세를 더해 정확히 상한이다."""
    return [*(krw(p, MAX_QTY, MAX_PRICE) for p in products[:81]), krw(products[81], 883_629, MAX_PRICE), krw(products[82], 1, last)]


def assert_over(session, r, name):
    session.rollback()  # 실제 앱은 요청이 끝나면 세션을 닫아 되돌린다. 테스트는 한 세션을 계속 써서 직접 되돌린다
    assert r.status_code == 422, r.json()
    error = r.json()["error"]
    assert (error["code"], error["message"]) == ("VALIDATION_ERROR", f"{name}은 최대 9,007,199,254,740,991원까지 가능합니다.")


def test_krw_document_total_boundary(client, world, many, session):
    login_as(client, "admin@a.test")
    body = {"supplier_id": world["a_supplier"].id}
    assert_over(session, client.post(URL, json={**body, "items": krw_lines(many, 58_855_448)}), "부가세 포함 총액")  # 1원 초과
    order = create(client, world, *krw_lines(many, 58_855_447))
    assert order["cost"]["goods_krw"] == 8_188_362_958_855_447
    assert_over(session, client.patch(f"{URL}/{order['id']}", json={"items": krw_lines(many, 58_855_448)}), "부가세 포함 총액")  # 수정도 같다
    assert client.post(f"{URL}/{order['id']}/approve").status_code == 200
    assert client.get(f"{URL}/{order['id']}/document").json()["data"]["total"] == MAX_TOTAL_WON


def test_fx_cost_boundary(client, world, many, session):
    """품목 9,007,199,254,740,000원 + 운송비 991원 = 정확히 상한. 외화는 부가세가 없어 원가까지만 본다."""
    login_as(client, "admin@a.test")
    lines = [fx(many[0], MAX_QTY, "9007199.25"), fx(many[1], 1, "4740")]
    order = create(client, world, *lines, currency="USD", exchange_rate="1000", freight_amount=991)
    assert order["cost"]["total"] == MAX_TOTAL_WON
    assert_over(session, client.patch(f"{URL}/{order['id']}", json={"freight_amount": 992}), "원가 총액")
    assert_over(session, client.patch(f"{URL}/{order['id']}", json={"extra_costs": [{"name": "보험료", "amount": 1}]}), "원가 총액")
    assert client.post(f"{URL}/{order['id']}/approve").json()["data"]["krw_goods_total"] == 9_007_199_254_740_000


def test_max_fx_lines_are_rejected_before_db_overflow(client, world, many, session):
    """입력 상한까지 채운 외화 10줄: 전에는 작성되고 승인 때 DB 숫자 범위 오류가 났다."""
    login_as(client, "admin@a.test")
    lines = [fx(p, MAX_QTY, "99999999.99") for p in many[:10]]
    assert_over(session, client.post(URL, json={"supplier_id": world["a_supplier"].id, "items": lines, **MAX_FX}), "품목 원화 총액")
    order = create(client, world, *lines, currency="USD")  # 환율이 비면 원화 금액을 몰라 작성은 된다
    assert_over(session, client.patch(f"{URL}/{order['id']}", json={"exchange_rate": "9999.99"}), "품목 원화 총액")
    row = session.get(PurchaseOrder, order["id"])
    row.exchange_rate = 9999.99  # 상한이 생기기 전에 저장된 초안을 흉내 낸다
    session.commit()
    assert_over(session, client.post(f"{URL}/{order['id']}/approve"), "품목 원화 총액")
    assert (row.status, row.krw_goods_total) == ("DRAFT", None)


def test_reorder_uses_the_same_limit(client, world, many, session):
    """원본은 단가 0원이지만 재발주는 지금 단가(1억 원)를 쓴다: 91줄 × 100조 = 9,100조 원."""
    login_as(client, "admin@a.test")
    source = create(client, world, *(krw(p, MAX_QTY, 0) for p in many))
    assert client.post(f"{URL}/{source['id']}/cancel").status_code == 200  # 업체당 DRAFT 는 한 장
    assert_over(session, client.post(f"{URL}/{source['id']}/reorder"), "품목 원화 총액")


def test_recommendation_draft_counts_existing_lines(client, world, many, session):
    """추천 초안(자동 초안·슬랙·챗봇도 같은 create_drafts): 상한에 닿은 기존 초안에 줄을 더하면 422, 줄은 늘지 않는다."""
    product = stock_50_sold_300(session, world, "REC")
    session.commit()
    login_as(client, "admin@a.test")
    order = create(client, world, *krw_lines(many, 58_855_447))
    r = client.post("/api/v1/recommendations/drafts", json={"items": [{"product_id": product.id, "quantity": 160}]})
    assert_over(session, r, "부가세 포함 총액")
    assert session.scalar(select(func.count()).select_from(PurchaseOrderItem).where(
        PurchaseOrderItem.purchase_order_id == order["id"])) == 83
