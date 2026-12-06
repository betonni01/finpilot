import pytest
from rest_framework.test import APIClient

from sync import card
from sync.platform_models import MoneyTx, PaymentProvider
from sync.platform_ops import ensure_catalog
from sync.secrets import seal

PWD = "Un mot de passe solide 42"


def reg(email):
    r = APIClient().post("/api/auth/register/", {"email": email, "password": PWD}, format="json")
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
    return c


@pytest.fixture
def fedapay(monkeypatch):
    ensure_catalog()
    p = PaymentProvider.objects.get(code="fedapay")
    p.active, p.secret_enc = True, seal("sk_sandbox_test")
    p.save()
    state = {"status": "pending", "calls": []}

    def fake(provider, method, path, body=None):
        state["calls"].append((method, path, body))
        if method == "POST" and path == "/transactions":
            state.setdefault("amount", body["amount"])
            return {"v1/transaction": {"id": 4242, "status": "pending"}}
        if path.endswith("/token"):
            return {"token": "tok", "url": "https://sandbox-process.fedapay.com/tok"}
        return {"v1/transaction": {"id": 4242, "status": state["status"], "amount": state.get("amount"), "currency": {"iso": "XOF"}}}
    monkeypatch.setattr(card, "_call", fake)
    return state


@pytest.mark.django_db
def test_card_subscription(fedapay):
    reg("admin@x.fr")
    user = reg("carte@x.fr")
    methods = user.get("/api/billing/catalog/?country=BJ").data["methods"]
    assert any(m["code"] == "card" for m in methods)
    r = user.post("/api/billing/subscribe/", {"plan": "pro", "cycle": "monthly", "country": "BJ", "method": "card", "return_to": "http://localhost:4173/"}, format="json")
    assert r.status_code == 201, r.data
    assert r.data["instructions"]["redirect_url"].startswith("https://sandbox-process.fedapay.com/")
    ref = r.data["payment"]["reference"]
    created = fedapay["calls"][0][2]
    assert created["amount"] == 800 and created["currency"] == {"iso": "XOF"} and "/return/" in created["callback_url"]

    # Notification : son contenu n'est pas cru, le statut est redemandé à FedaPay.
    fedapay["status"] = "declined"
    APIClient().post("/api/payments/hooks/fedapay/", {"name": "transaction.approved", "entity": {"id": 4242, "status": "approved"}}, format="json")
    assert MoneyTx.objects.get(reference=ref).status == "failed"


@pytest.mark.django_db
def test_card_return_activates(fedapay, settings):
    settings.CORS_ALLOWED_ORIGINS = ["http://localhost:4173"]
    reg("admin@x.fr")
    user = reg("carte2@x.fr")
    r = user.post("/api/billing/subscribe/", {"plan": "essentiel", "cycle": "yearly", "country": "BJ", "method": "card", "return_to": "http://localhost:4173/"}, format="json")
    ref = r.data["payment"]["reference"]
    fedapay["status"] = "approved"
    back = APIClient().get(f"/api/payments/{ref}/return/?to=http://localhost:4173/")
    assert back.status_code == 302 and back["Location"].endswith(f"#/abonnement?paiement={ref}")
    assert user.get("/api/billing/me/").data["subscription"]["plan"] == "essentiel"
    evil = APIClient().get(f"/api/payments/{ref}/return/?to=https://pirate.example/")
    assert evil.status_code == 200


@pytest.mark.django_db
def test_card_wrong_amount_is_not_activated(fedapay):
    reg("admin@x.fr")
    user = reg("triche@x.fr")
    fedapay["amount"] = 1
    r = user.post("/api/billing/subscribe/", {"plan": "pro", "cycle": "monthly", "country": "BJ", "method": "card"}, format="json")
    ref = r.data["payment"]["reference"]
    fedapay["status"] = "approved"
    assert user.get(f"/api/payments/{ref}/").data["status"] == "pending"
    assert user.get("/api/billing/me/").data["access"]["plan"] == "decouverte"


@pytest.mark.django_db
def test_test_payments_closed_to_public(settings):
    settings.FINPILOT_TEST_PAYMENTS = False
    ensure_catalog()
    reg("admin@x.fr")
    user = reg("public@x.fr")
    methods = user.get("/api/billing/catalog/?country=BJ").data["methods"]
    assert not any(m["code"] == "sandbox" for m in methods)
    r = user.post("/api/billing/subscribe/", {"plan": "famille", "cycle": "monthly", "country": "BJ", "method": "sandbox", "phone": "+22901971234"}, format="json")
    assert r.status_code == 400
