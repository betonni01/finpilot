import hashlib
import hmac
import json
from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from sync.platform_models import MoneyTx, PaymentProvider, PlatformConfig, Subscription
from sync.platform_ops import totp_now

PWD = "Un mot de passe solide 42"



@pytest.fixture(autouse=True)
def _admin_bootstrap(settings):
    settings.FINPILOT_BOOTSTRAP_ADMIN = "admin@x.fr"
    settings.FINPILOT_ADMIN_ENROLL_KEY = "cle-test"

def reg(email):
    return APIClient().post("/api/auth/register/", {"email": email, "password": PWD}, format="json")


def auth(r):
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
    return c


def portal(email):
    c = APIClient()
    r = c.post("/api/pilotage/login/", {"username": email, "password": PWD, "enroll_key": "cle-test"}, format="json")
    assert r.status_code == 200, r.data
    if r.data.get("enrollment"):
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
        done = c.post("/api/pilotage/mfa/confirm/", {"code": totp_now(r.data["secret"])}, format="json")
        assert done.status_code == 200, done.data
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {done.data['access']}", HTTP_X_FINPILOT_MFA=done.data["token"])
        c.access = done.data["access"]
        return c
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}", HTTP_X_FINPILOT_MFA=r.data.get("mfa", ""))
    c.access = r.data["access"]
    return c


@pytest.mark.django_db
def test_subscribe_activate_and_separate_funds():
    reg("admin@x.fr")
    admin = portal("admin@x.fr")
    user = auth(reg("ami@x.fr"))
    cat = user.get("/api/billing/catalog/?country=CI").data
    assert any(p["code"] == "essentiel" for p in cat["plans"])
    assert any(m["code"] == "sandbox" for m in cat["methods"])
    sub = user.post("/api/billing/subscribe/", {"plan": "essentiel", "cycle": "monthly", "country": "CI", "phone": "+2250707070707", "method": "sandbox"}, format="json")
    assert sub.status_code == 201, sub.data
    ref = sub.data["payment"]["reference"]
    assert sub.data["payment"]["fund"] == "platform"
    sim = user.post(f"/api/payments/{ref}/simulate/")
    assert sim.status_code == 200 and sim.data["status"] == "succeeded"
    me = user.get("/api/billing/me/").data
    assert me["subscription"]["plan"] == "essentiel" and me["subscription"]["status"] == "active"
    assert me["access"]["features"]["mobile_money"] is True
    receipt = user.get(f"/api/payments/{ref}/receipt/")
    assert receipt.status_code == 200 and receipt.data["number"].startswith("RC")
    again = user.post("/api/billing/subscribe/", {"plan": "essentiel", "cycle": "monthly", "country": "CI", "phone": "+2250707070707", "method": "sandbox"}, format="json")
    assert again.status_code == 409

    pay = user.post("/api/payments/", {"kind": "tontine", "amount": 5000, "expected": 10000, "allow_partial": True, "currency": "XOF", "country": "CI", "method": "sandbox", "phone": "+2250707070707", "label": "Tour 3", "group_ref": "local-1"}, format="json")
    assert pay.status_code == 201 and pay.data["payment"]["fund"] == "group"
    user.post(f"/api/payments/{pay.data['payment']['reference']}/simulate/")
    refused = user.post("/api/payments/", {"kind": "tontine", "amount": 4000, "expected": 10000, "allow_partial": False, "currency": "XOF", "country": "CI", "method": "sandbox", "phone": "+2250707070707", "group_ref": "local-2"}, format="json")
    assert refused.status_code == 400

    board = admin.get("/api/pilotage/dashboard/").data
    assert board["revenue"][0]["gross"] == 500
    assert board["group_funds"][0]["gross"] == 5000
    assert "payload" not in str(board)
    listed = admin.get("/api/pilotage/payments/").data
    assert any(p["fund"] == "group" for p in listed["payments"])
    assert "0707070707" not in str(listed)


@pytest.mark.django_db
def test_mobile_money_requires_plan_and_webhook_is_signed():
    reg("admin@x.fr")
    admin = portal("admin@x.fr")
    user = auth(reg("a@x.fr"))
    denied = user.post("/api/payments/", {"kind": "contribution", "amount": 1000, "currency": "XOF", "country": "CI", "method": "sandbox", "phone": "+2250101010101"}, format="json")
    assert denied.status_code == 400
    assert user.get("/api/pilotage/users/").status_code == 403

    provider = PaymentProvider.objects.get(code="sandbox")
    saved = admin.patch(f"/api/pilotage/providers/{provider.id}/", {"webhook_secret": "whsec-demo-1234", "secret": "api-secret-9999"}, format="json")
    assert saved.status_code == 200
    assert saved.data["webhook_hint"].endswith("1234")
    assert "whsec-demo" not in str(saved.data) and "api-secret" not in str(saved.data)

    sub = user.post("/api/billing/subscribe/", {"plan": "famille", "cycle": "yearly", "country": "CI", "phone": "+2250101010101", "method": "sandbox"}, format="json")
    ref = sub.data["payment"]["reference"]
    raw = json.dumps({"reference": ref, "status": "succeeded", "provider_ref": "OP-1"}).encode()
    bad = APIClient().post("/api/payments/hooks/sandbox/", data=raw, content_type="application/json", HTTP_X_FINPILOT_SIGNATURE="non")
    assert bad.status_code == 403
    sig = hmac.new(b"whsec-demo-1234", raw, hashlib.sha256).hexdigest()
    ok = APIClient().post("/api/payments/hooks/sandbox/", data=raw, content_type="application/json", HTTP_X_FINPILOT_SIGNATURE=sig)
    assert ok.status_code == 200 and ok.data["status"] == "succeeded"
    replay = json.dumps({"reference": ref, "status": "succeeded", "provider_ref": "OP-2"}).encode()
    sig2 = hmac.new(b"whsec-demo-1234", replay, hashlib.sha256).hexdigest()
    again = APIClient().post("/api/payments/hooks/sandbox/", data=replay, content_type="application/json", HTTP_X_FINPILOT_SIGNATURE=sig2)
    assert again.status_code == 200
    assert MoneyTx.objects.get(reference=ref).status == "succeeded"


@pytest.mark.django_db
def test_grace_declare_lockout_and_mfa():
    reg("admin@x.fr")
    admin = portal("admin@x.fr")
    plain = APIClient()
    plain.credentials(HTTP_AUTHORIZATION="Bearer " + APIClient().post("/api/auth/token/", {"username": "admin@x.fr", "password": PWD}, format="json").data["access"])
    assert plain.get("/api/pilotage/dashboard/").status_code == 403
    user_token = reg("b@x.fr")
    user = auth(user_token)
    sub = Subscription.objects.filter(payer_email="b@x.fr").first()
    sub.status = "active"
    sub.current_period_end = timezone.now() - timedelta(hours=1)
    sub.save()
    state = user.get("/api/billing/me/").data["subscription"]["status"]
    assert state == "grace"

    declared = user.post("/api/payments/declare/", {"kind": "contribution", "amount": 1500, "currency": "XOF", "country": "CI", "phone": "+2250101010101", "provider_ref": "RECU-9"}, format="json")
    assert declared.status_code == 201 and declared.data["status"] == "declared"
    checked = admin.post(f"/api/pilotage/payments/{declared.data['reference']}/", {"action": "verify", "accept": True, "reason": "reçu conforme"}, format="json")
    assert checked.status_code == 200 and checked.data["status"] == "succeeded"

    cfg = PlatformConfig.objects.get(pk=1)
    cfg.max_login_attempts = 2
    cfg.lockout_minutes = 15
    cfg.save()
    for _ in range(2):
        assert APIClient().post("/api/auth/token/", {"username": "b@x.fr", "password": "mauvais-mot-de-passe"}, format="json").status_code == 401
    locked = APIClient().post("/api/auth/token/", {"username": "b@x.fr", "password": PWD}, format="json")
    assert locked.status_code == 429

    setup = admin.post("/api/pilotage/mfa/setup/")
    assert setup.status_code == 200 and "secret" in setup.data
    assert setup.data["need_current"] is True
    code = totp_now(setup.data["secret"])
    # Remplacer l'appareil sans un code de l'ancien : refusé (un jeton volé ne suffit pas).
    alone = admin.post("/api/pilotage/mfa/confirm/", {"code": code}, format="json")
    assert alone.status_code == 400 and alone.data["code"] == "current"
    from sync.platform_models import AdminMembership
    from sync.secrets import open_secret
    current = totp_now(open_secret(AdminMembership.objects.get(user__username="admin@x.fr").totp_enc))
    confirmed = admin.post("/api/pilotage/mfa/confirm/", {"code": code, "current": current}, format="json")
    assert confirmed.status_code == 200
    admin.credentials(HTTP_AUTHORIZATION=f"Bearer {admin.access}")
    blocked = admin.get("/api/pilotage/roles/")
    assert blocked.status_code == 403
    admin.credentials(HTTP_AUTHORIZATION=f"Bearer {admin.access}", HTTP_X_FINPILOT_MFA=confirmed.data["token"])
    assert admin.get("/api/pilotage/roles/").status_code == 200


@pytest.mark.django_db
def test_account_security_and_admin_cannot_see_vault(settings):
    settings.FINPILOT_DEV_CODES = True
    reg("admin@x.fr")
    admin = portal("admin@x.fr")
    token = reg("c@x.fr")
    user = auth(token)
    sent = user.post("/api/auth/verify-email/")
    assert user.post("/api/auth/verify-email/confirm/", {"code": sent.data["dev_code"]}, format="json").data["email_verified"] is True
    user.patch("/api/auth/profile/", {"phone": "+2250505050505", "country": "CI", "notify_app": True}, format="json")
    phone = user.post("/api/auth/verify-phone/")
    assert user.post("/api/auth/verify-phone/confirm/", {"code": phone.data["dev_code"]}, format="json").data["phone_verified"] is True
    pin = user.post("/api/auth/pin-reset/", {"channel": "email"}, format="json")
    opened = user.post("/api/auth/pin-reset/confirm/", {"code": pin.data["dev_code"]}, format="json")
    assert opened.data["pin_reset_until"]
    assert user.post("/api/support/tickets/", {"subject": "Paiement", "body": "Le reçu ne s'affiche pas.", "category": "paiement"}, format="json").status_code == 201
    assert user.post("/api/account/requests/", {"kind": "closure", "password": PWD, "note": "pause"}, format="json").status_code == 201

    detail = admin.get("/api/pilotage/users/?q=c@x.fr").data["users"][0]
    full = admin.get(f"/api/pilotage/users/{detail['id']}/").data
    blob = str(full)
    assert "password" not in blob and "wrapped" not in blob and "pin_hash" not in blob
    assert full["phone"].endswith("0505")
    assert "0505050505" not in blob
    note = admin.post(f"/api/pilotage/users/{detail['id']}/notes/", {"body": "A demandé une pause."}, format="json")
    assert note.status_code == 201
    report = admin.get("/api/pilotage/reports/payments/?export=csv")
    assert report.status_code == 200 and "reference" in report.content.decode()


@pytest.mark.django_db
def test_admin_login_requires_authenticator():
    reg("admin@x.fr")
    # Mot de passe juste mais pas de clé d'activation : pas d'enrôlement (un mot de passe volé ne suffit pas).
    nokey = APIClient().post("/api/pilotage/login/", {"username": "admin@x.fr", "password": PWD}, format="json")
    assert nokey.status_code == 401 and nokey.data["need_enroll_key"] is True and "secret" not in nokey.data
    bad = APIClient().post("/api/pilotage/login/", {"username": "admin@x.fr", "password": PWD, "enroll_key": "faux"}, format="json")
    assert bad.status_code == 401 and "secret" not in bad.data
    first = APIClient().post("/api/pilotage/login/", {"username": "admin@x.fr", "password": PWD, "enroll_key": "cle-test"}, format="json")
    assert first.status_code == 200 and first.data["enrollment"] is True and "refresh" not in first.data
    assert first.data["otpauth"].startswith("otpauth://totp/")
    bare = APIClient()
    bare.credentials(HTTP_AUTHORIZATION=f"Bearer {first.data['access']}")
    assert bare.get("/api/pilotage/dashboard/").status_code == 403
    assert bare.post("/api/pilotage/mfa/confirm/", {"code": "000000"}, format="json").status_code == 400
    ok = bare.post("/api/pilotage/mfa/confirm/", {"code": totp_now(first.data["secret"])}, format="json")
    assert ok.status_code == 200 and ok.data["access"] and ok.data["token"]
    session = APIClient()
    session.credentials(HTTP_AUTHORIZATION=f"Bearer {ok.data['access']}", HTTP_X_FINPILOT_MFA=ok.data["token"])
    assert session.get("/api/pilotage/dashboard/").status_code == 200
    missing = APIClient().post("/api/pilotage/login/", {"username": "admin@x.fr", "password": PWD}, format="json")
    assert missing.status_code == 401
    again = APIClient().post("/api/pilotage/login/", {"username": "admin@x.fr", "password": PWD, "code": totp_now(first.data["secret"], 1)}, format="json")
    assert again.status_code == 200 and again.data.get("mfa") and not again.data.get("enrollment")


@pytest.mark.django_db
def test_benin_plans_and_tontine_cap():
    from sync.platform_models import PayMethod
    user = auth(reg("bj@x.fr"))
    cat = user.get("/api/billing/catalog/?country=BJ").data
    prices = {p["code"]: {x["cycle"]: x["amount"] for x in p["prices"]} for p in cat["plans"]}
    assert prices["essentiel"] == {"monthly": 500, "yearly": 5000}
    assert prices["pro"] == {"monthly": 800, "yearly": 8000}
    assert prices["famille"] == {"monthly": 1200, "yearly": 12000}
    assert [p["code"] for p in cat["plans"]] == ["decouverte", "essentiel", "pro", "famille", "groupes"]
    assert prices["groupes"] == {"monthly": 1500, "yearly": 15000}
    assert PayMethod.objects.filter(country_id="BJ", code="celtiis").exists()
    me = user.get("/api/billing/me/").data
    assert me["access"]["plan_name"] == "Free" and me["access"]["limits"]["history_months"] == 3 and me["access"]["limits"]["participants"] == 3
    assert "debts" not in me["access"]["features"]

    sub = user.post("/api/billing/subscribe/", {"plan": "essentiel", "cycle": "monthly", "country": "BJ", "phone": "+22901971234", "method": "sandbox"}, format="json")
    user.post(f"/api/payments/{sub.data['payment']['reference']}/simulate/")
    for i in range(5):
        ok = user.post("/api/payments/", {"kind": "tontine", "amount": 1000 + i, "currency": "XOF", "country": "BJ", "method": "sandbox", "phone": "+22901971234", "group_ref": f"t-{i}"}, format="json")
        assert ok.status_code == 201, ok.data
    sixth = user.post("/api/payments/", {"kind": "tontine", "amount": 2000, "currency": "XOF", "country": "BJ", "method": "sandbox", "phone": "+22901971234", "group_ref": "t-6"}, format="json")
    assert sixth.status_code == 400
    same = user.post("/api/payments/", {"kind": "tontine", "amount": 3000, "currency": "XOF", "country": "BJ", "method": "sandbox", "phone": "+22901971234", "group_ref": "t-1"}, format="json")
    assert same.status_code == 201


@pytest.mark.django_db
def test_welcome_month_for_existing_users():
    import importlib
    from django.apps import apps as django_apps
    from sync.platform_ops import access_for
    from sync.platform_ops import ensure_catalog
    gift = importlib.import_module("sync.migrations.0012_welcome_month")
    ensure_catalog()
    from django.contrib.auth import get_user_model
    User = get_user_model()
    old = User.objects.create_user(username="ancien@x.fr", email="ancien@x.fr", password="x")
    boss = User.objects.create_user(username="chef@x.fr", email="chef@x.fr", password="x", is_staff=True)
    gift.forward(django_apps, None)
    gift.forward(django_apps, None)  # sans effet la deuxième fois
    assert access_for(old)["plan"] == "essentiel"
    assert access_for(boss)["plan"] == "decouverte"
    assert old.subscriptions.count() == 1 and old.notices.count() == 1


@pytest.mark.django_db
def test_portal_accepts_password_from_app(settings):
    from sync.identity import auth_secret
    settings.FINPILOT_BOOTSTRAP_ADMIN = "chef@x.fr"
    c = APIClient()
    c.post("/api/auth/register/", {"email": "chef@x.fr", "password": auth_secret("Cotonou2026", "chef@x.fr")}, format="json")
    r = c.post("/api/pilotage/login/", {"username": "chef@x.fr", "password": "Cotonou2026", "enroll_key": "cle-test"}, format="json")
    assert r.status_code == 200 and r.data.get("enrollment"), r.data
    assert c.post("/api/pilotage/login/", {"username": "chef@x.fr", "password": "mauvais"}, format="json").status_code == 401


@pytest.mark.django_db
def test_first_account_is_not_admin_unless_named(settings):
    settings.FINPILOT_BOOTSTRAP_ADMIN = ""
    r = reg("premier@x.fr")
    assert r.status_code == 201 and r.data["is_staff"] is False
    assert APIClient().get("/api/health/").data["first_user"] is False


@pytest.mark.django_db
def test_someone_else_registering_first_gets_no_admin_rights(settings):
    settings.FINPILOT_BOOTSTRAP_ADMIN = "admin@x.fr"
    assert reg("intrus@x.fr").data["is_staff"] is False
    # la base n'est plus vide : plus aucun compte ne devient admin tout seul
    assert reg("admin@x.fr").data["is_staff"] is False


@pytest.mark.django_db
def test_enrollment_refused_when_server_has_no_key(settings):
    settings.FINPILOT_ADMIN_ENROLL_KEY = ""
    reg("admin@x.fr")
    r = APIClient().post("/api/pilotage/login/", {"username": "admin@x.fr", "password": PWD, "enroll_key": "x"}, format="json")
    assert r.status_code == 401 and "secret" not in r.data
    # Ni clé sur le serveur ni code du compte : une chaîne vide ne passe pas non plus.
    r = APIClient().post("/api/pilotage/login/", {"username": "admin@x.fr", "password": PWD, "enroll_key": " "}, format="json")
    assert r.status_code == 401 and "secret" not in r.data


@pytest.mark.django_db
def test_higher_plan_includes_lower_ones():
    """Famille donne tout Pro et Essentiel, même si l'admin a retiré une fonction de la liste Famille."""
    from django.contrib.auth import get_user_model
    from sync.platform_models import FeatureFlag, Plan
    from sync.platform_ops import access_for
    from tests.conftest import give_plan
    get_user_model().objects.create_user(username="fam@x.fr", email="fam@x.fr", password="x")
    user = give_plan("fam@x.fr", "famille")
    Plan.objects.filter(code="famille").update(features=["family"])
    feats = access_for(user)["features"]
    for f in ("debts", "history_full", "sharing", "reminders", "export", "stats_advanced", "budget_advanced", "family"):
        assert feats.get(f) is True, f
    # Une fonction coupée par l'admin reste coupée pour tout le monde.
    FeatureFlag.objects.update_or_create(code="export", defaults={"enabled": False, "name": "Export"})
    assert access_for(user)["features"]["export"] is False
