"""금액 규칙의 경계값 (#282): 부가세 버림 위치, 서버가 프런트 합계를 받지 않는지, 문서와 원가가 같은 금액인지.

규칙 문서: docs/06-system-design/money-rules.md. 외화 환산·입고 기준의 버림은 test_po_money.py 에 있다.
"""

import pytest  # 테스트 도구

from app.services.po_document import vat_of  # 부가세 한 곳
from tests.helpers import login_as  # 공통 로그인
from tests.test_po_cost import URL, create, items, krw  # noqa: F401 (items 는 pytest 픽스처로 쓴다)
from tests.test_po_transitions import make_po, product  # noqa: F401 (product 는 pytest 픽스처로 쓴다)


@pytest.mark.parametrize(("supply", "vat"), [
    (0, 0), (1, 0), (9, 0), (10, 1), (11, 1),
    (15, 1),  # 1.5 → 1. round(1.5) 도 사사오입도 2 라서, 반올림으로 바뀌면 실패한다
    (25, 2),  # 2.5 → 2. round(2.5) 는 짝수 쪽 2 라 우연히 맞지만 사사오입은 3
    (3_015, 301),  # 1,005원 3줄의 합
    (199_999_999_999_999_999, 19_999_999_999_999_999),  # 지금 입력 한도 근처. float 로 나누면 20,000,000,000,000,000 이 된다
])
def test_vat_floor_boundaries(supply, vat):
    assert vat_of(supply) == vat


def test_vat_is_floored_once_on_the_total_and_document_equals_cost(client, world, items):  # noqa: F811
    """1,005원 3줄 → 부가세 301원(줄마다 버리면 300원). 문서 공급가액 = 원가 카드 품목 금액 = 승인 때 고정한 금액."""
    lines = [krw(items[k], 1, 1_005) for k in ("P1", "P2", "P3")]
    login_as(client, "admin@a.test")
    order = create(client, world, *lines)
    approved = client.post(f"{URL}/{order['id']}/approve").json()["data"]
    doc = client.get(f"{URL}/{order['id']}/document").json()["data"]
    assert (doc["supply_total"], doc["vat"], doc["total"]) == (3_015, 301, 3_316)
    assert sum(vat_of(line["amount"]) for line in doc["lines"]) == 300  # 줄마다 버렸다면 1원 적다
    assert doc["supply_total"] == approved["cost"]["goods_krw"] == approved["krw_goods_total"]


def test_document_equals_cost_with_box_line(client, world, items):  # noqa: F811
    """박스 줄이 섞여도 두 계산 경로가 같다: 낱개 3 × 1,005 + 박스 2 × 1,000 = 5,015원."""
    login_as(client, "admin@a.test")
    order = create(client, world, krw(items["P1"], 3, 1_005), {"product_id": items["BOX"].id, "box_quantity": 2})
    approved = client.post(f"{URL}/{order['id']}/approve").json()["data"]
    doc = client.get(f"{URL}/{order['id']}/document").json()["data"]
    assert doc["supply_total"] == approved["cost"]["goods_krw"] == approved["krw_goods_total"] == 5_015


@pytest.mark.parametrize("field", ["supply_total", "vat", "total", "krw_goods_total", "cost"])
def test_client_totals_are_rejected(client, world, items, field):  # noqa: F811
    """화면이 계산한 합계·세금을 보내면 422 이고, 저장된 금액은 그대로다."""
    login_as(client)
    line = krw(items["P1"], 3, 1_005)
    body = {"supplier_id": world["a_supplier"].id, "items": [line]}
    assert client.post(URL, json={**body, field: 1}).status_code == 422
    order = create(client, world, line)
    assert client.patch(f"{URL}/{order['id']}", json={field: 1}).status_code == 422
    assert client.get(f"{URL}/{order['id']}").json()["data"]["cost"]["goods_krw"] == 3_015


def test_client_line_total_is_rejected(client, world, items):  # noqa: F811
    login_as(client)
    line = {**krw(items["P1"], 3, 1_005), "line_total": 3_000}
    assert client.post(URL, json={"supplier_id": world["a_supplier"].id, "items": [line]}).status_code == 422


def test_split_invoices_are_checked_one_by_one(client, world, product):  # noqa: F811
    """1,005원 계산서 2장 → 장마다 예상 세액 100원(합 200원). 2,010원을 한 번에 버린 201원과는 비교하지 않는다(결정 B3)."""
    po = make_po(client, world, product, "ORDERED", received=60)
    for number in ("INV-1", "INV-2"):
        r = client.post(f"{URL}/{po['id']}/tax-invoices", json={
            "invoice_number": number, "issue_date": po["created_at"][:10], "supply_amount": 1_005, "tax_amount": 100})
        assert r.status_code == 201, r.json()
    data = r.json()["data"]
    assert [i["tax_expected"] for i in data["items"]] == [100, 100] and data["summary"]["tax_total"] == 200
    assert vat_of(2_010) == 201
