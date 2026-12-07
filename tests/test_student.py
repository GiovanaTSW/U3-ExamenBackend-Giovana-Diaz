"""Pruebas propias: cada una comprueba una condición que no cubren las visibles."""

from datetime import date
from decimal import Decimal

from fastapi.testclient import TestClient

from app.models import Transaction
from app.store import store

from .conftest import graphql


SERIES = """
query Series($accountId: ID!, $fromDate: Date!, $toDate: Date!) {
  accountFinancialSeries(accountId: $accountId, fromDate: $fromDate, toDate: $toDate) {
    openingBalance
    closingBalance
    points { date totalIncome totalExpense net balance }
  }
}
"""

CREATE = """
mutation Create($input: CreateTransactionInput!) {
  createTransaction(input: $input) { id amount }
}
"""


def test_same_day_cents_add_exactly_and_inactive_prior_rows_are_ignored(
    client: TestClient,
) -> None:
    day = date(2026, 12, 10)
    before = date(2026, 12, 9)
    store.transactions += [
        Transaction("s-1", "account-a-savings", before, "INCOME", Decimal("500.00"), is_active=False),
        Transaction("s-2", "account-a-savings", day, "INCOME", Decimal("0.10")),
        Transaction("s-3", "account-a-savings", day, "INCOME", Decimal("0.20")),
        Transaction("s-4", "account-a-savings", day, "EXPENSE", Decimal("0.30")),
        Transaction("s-5", "account-a-savings", date(2026, 12, 11), "INCOME", Decimal("7.00")),
    ]

    payload = graphql(
        client,
        "admin-empresa-a",
        SERIES,
        {"accountId": "account-a-savings", "fromDate": "2026-12-10", "toDate": "2026-12-10"},
    )

    assert "errors" not in payload
    assert payload["data"]["accountFinancialSeries"] == {
        "openingBalance": "0.00",
        "closingBalance": "0.00",
        "points": [
            {"date": "2026-12-10", "totalIncome": "0.30", "totalExpense": "0.30", "net": "0.00", "balance": "0.00"}
        ],
    }


def test_writer_cannot_create_a_transaction_in_another_company(client: TestClient) -> None:
    rows_before = list(store.transactions)

    payload = graphql(
        client,
        "admin-empresa-a",
        CREATE,
        {
            "input": {
                "accountId": "account-b-private",
                "transactionDate": "2026-11-07",
                "transactionType": "EXPENSE",
                "amount": "1.00",
                "idempotencyKey": "cross-tenant-attempt",
            }
        },
    )

    assert payload["data"] is None
    assert payload["errors"][0]["message"] == "Cuenta no disponible"
    assert store.transactions == rows_before


def test_equivalent_amount_text_with_the_same_key_is_one_transaction(
    client: TestClient,
) -> None:
    base = {
        "accountId": "account-a-cash",
        "transactionDate": "2026-11-05",
        "transactionType": "EXPENSE",
        "idempotencyKey": "normalized-amount",
    }
    rows_before = len(store.transactions)

    first = graphql(client, "admin-empresa-a", CREATE, {"input": {**base, "amount": "10.0"}})
    retry = graphql(client, "admin-empresa-a", CREATE, {"input": {**base, "amount": "10.00"}})
    other_key = graphql(
        client,
        "admin-empresa-a",
        CREATE,
        {"input": {**base, "amount": "10.00", "idempotencyKey": "another-operation"}},
    )

    first_id = first["data"]["createTransaction"]["id"]
    assert retry["data"]["createTransaction"]["id"] == first_id
    assert other_key["data"]["createTransaction"]["id"] != first_id
    assert len(store.transactions) == rows_before + 2
