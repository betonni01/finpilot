"""Audit anti-fraude du 12 déc 2026 : quelqu'un essaie d'obtenir une formule ou de l'argent sans payer.

Chaque test décrit une ruse ; il passe si la ruse échoue.
"""
import hashlib
import hmac
import json
from unittest import mock

import pytest
from django.core.cache import cache
from rest_framework.test import APIClient

from sync.platform_models import MoneyTx, PaymentProvider, PromoCode, PotSpend
from tests.test_platform import auth, portal, reg

SUB = {"plan": "essentiel", "cycle": "monthly", "country": "CI", "phone": "+2250707070707", "method": "sandbox"}


@pytest.fixture(autouse=True)
def _admin_bootstrap(settings):
    settings.FINPILOT_BOOTSTRAP_ADMIN = "admin@x.fr"
    settings.FINPILOT_ADMIN_ENROLL_KEY = "cle-test"
    cache.clear()


def paid(user, body=SUB):
    r = user.post("/api/billing/subscribe/", body, format="json")
    assert r.status_code == 201, r.data
    ref = r.data["payment"]["reference"]
    assert user.post(f"/api/payments/{ref}/simulate/").data["status"] == "succeeded"
    return ref


@pytest.mark.django_db
def test_refund_takes_the_plan_back():
    """Payer, se faire rembourser, garder la formule."""
    reg("admin@x.fr")
    admin = portal("admin@x.fr")
    user = auth(reg("malin@x.fr"))
    ref = paid(user)
    assert user.get("/api/billing/me/").data["subscription"]["status"] == "active"
    r = admin.post(f"/api/pilotage/payments/{ref}/", {"action": "refund", "reason": "demande client"}, format="json")
    assert r.status_code == 200, r.data
    me = user.get("/api/billing/me/").data
    assert me["access"]["plan"] == "decouverte"
    assert me["access"]["features"].get("mobile_money") is not True
    assert MoneyTx.objects.get(reference=ref).status == "refunded"


@pytest.mark.django_db
def test_refund_of_one_renewal_keeps_the_other_month():
    reg("admin@x.fr")
    admin = portal("admin@x.fr")
    user = auth(reg("fidele@x.fr"))
    paid(user)
    from sync.platform_models import Subscription
    sub = Subscription.objects.get(payer_email="fidele@x.fr")
    end_one = sub.current_period_end
    # Deuxième mois, payé un peu plus tard (pas un doublon), puis remboursé : il reste le premier mois.
    MoneyTx.objects.update(created_at=sub.started_at.replace(year=2020))
    second = paid(user)
    sub.refresh_from_db()
    assert sub.current_period_end > end_one
    admin.post(f"/api/pilotage/payments/{second}/", {"action": "refund"}, format="json")
    sub.refresh_from_db()
    assert sub.status == "active" and abs((sub.current_period_end - end_one).total_seconds()) < 5


@pytest.mark.django_db
def test_webhook_with_smaller_amount_activates_nothing():
    """Payer 5 F chez le prestataire pour une formule à 500 F."""
    reg("admin@x.fr")
    admin = portal("admin@x.fr")
    user = auth(reg("radin@x.fr"))
    provider = PaymentProvider.objects.get(code="sandbox")
    admin.patch(f"/api/pilotage/providers/{provider.id}/", {"webhook_secret": "whsec-demo-1234"}, format="json")
    ref = user.post("/api/billing/subscribe/", SUB, format="json").data["payment"]["reference"]
    raw = json.dumps({"reference": ref, "status": "succeeded", "provider_ref": "OP-9", "amount": 5, "currency": "XOF"}).encode()
    sig = hmac.new(b"whsec-demo-1234", raw, hashlib.sha256).hexdigest()
    r = APIClient().post("/api/payments/hooks/sandbox/", data=raw, content_type="application/json", HTTP_X_FINPILOT_SIGNATURE=sig)
    assert r.status_code == 200 and r.data.get("disputed")
    tx = MoneyTx.objects.get(reference=ref)
    assert tx.status == "pending" and tx.disputed
    assert user.get("/api/billing/me/").data["access"]["plan"] == "decouverte"


@pytest.mark.django_db
def test_guessing_promo_codes_is_stopped():
    PromoCode.objects.create(code="NOEL2026", percent=100, active=True)
    user = auth(reg("devin@x.fr"))
    for guess in ["PROMO", "PROMO50", "FREE", "GRATUIT", "NOEL", "NOEL2025", "BONUS", "VIP", "TEST", "FINPILOT"]:
        r = user.post("/api/billing/subscribe/", {**SUB, "promo": guess}, format="json")
        assert r.status_code == 400
    r = user.post("/api/billing/subscribe/", {**SUB, "promo": "NOEL2026"}, format="json")
    assert r.status_code == 400 and "Trop de codes" in str(r.data)
    assert PromoCode.objects.get(code="NOEL2026").uses == 0


@pytest.mark.django_db
def test_declared_payment_currency_is_cleaned():
    user = auth(reg("decl@x.fr"))
    r = user.post("/api/payments/declare/", {"kind": "contribution", "amount": 1500, "currency": "<b>xof</b>", "country": "CIV-long"}, format="json")
    assert r.status_code == 201
    tx = MoneyTx.objects.get(reference=r.data["reference"])
    assert tx.currency in ("BXO", "XOF") and len(tx.currency) == 3 and len(tx.country) <= 2


@pytest.mark.django_db
def test_payout_error_after_creation_does_not_free_the_money():
    """Un envoi déjà créé chez FedaPay puis une erreur réseau : l'argent ne redevient pas dépensable deux fois."""
    from sync import pot
    from sync.card import CardError
    s = mock.MagicMock(spec=PotSpend)
    s.provider.code = "fedapay"
    s.amount, s.label, s.phone, s.id, s.status, s.provider_ref = 1000, "x", "+22990000000", 1, "sending", ""
    calls = []

    def call(provider, method, path, body=None):
        calls.append(path)
        if path == "/payouts":
            return {"v1/payout": {"id": 77}}
        raise CardError("délai dépassé")

    with mock.patch.object(pot.card, "_call", side_effect=call), mock.patch.object(pot.card, "_unwrap", side_effect=lambda d: d.get("v1/payout", d)):
        pot._payout(s)
    assert s.provider_ref == "77" and s.status == "sending"


@pytest.mark.django_db
def test_second_free_trial_after_recreating_the_account_is_refused():
    """Supprimer son compte puis le recréer (ou ajouter « +2 » / des points à son Gmail) pour un nouvel essai gratuit."""
    from django.contrib.auth import get_user_model
    from sync.platform_models import Plan
    from sync.platform_ops import anonymize_user
    Plan.objects.filter(code="essentiel").update(trial_days=14)
    first = auth(reg("aicha.k@gmail.com"))
    r = first.post("/api/billing/subscribe/", {**SUB, "trial": True}, format="json")
    assert r.status_code in (200, 201) and r.data.get("trial"), r.data
    anonymize_user(get_user_model().objects.get(username="aicha.k@gmail.com"), "demande")
    for again in ("aicha.k@gmail.com", "aichak+2@gmail.com"):
        u = auth(reg(again))
        r = u.post("/api/billing/subscribe/", {**SUB, "trial": True}, format="json")
        assert not r.data.get("trial"), again
        assert "payment" in r.data
