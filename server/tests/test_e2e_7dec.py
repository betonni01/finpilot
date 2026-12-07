"""Test fonctionnel du 7 déc : ce qu'il a fallu corriger."""
import pytest
from rest_framework.test import APIClient


@pytest.fixture(autouse=True)
def _admin_bootstrap(settings):
    settings.FINPILOT_BOOTSTRAP_ADMIN = "admin@x.fr"
    settings.FINPILOT_ADMIN_ENROLL_KEY = "cle-test"


@pytest.mark.django_db
def test_admin_grants_a_plan_to_an_account_created_with_a_phone_number():
    from sync.identity import auth_secret
    from tests.test_platform import portal, reg as reg_raw
    reg_raw("admin@x.fr")
    admin = portal("admin@x.fr")
    c = APIClient()
    r = c.post("/api/auth/register/", {"email": "+2290197000005", "password": auth_secret("Cotonou2026", "+2290197000005")}, format="json")
    assert r.status_code == 201, r.data
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
    # Le numéro tel qu'un agent le tape, avec des espaces et sans indicatif.
    granted = admin.post("/api/pilotage/subscriptions/", {"email": "01 97 00 00 05", "plan": "famille", "days": 30, "reason": "geste commercial"}, format="json")
    assert granted.status_code in (200, 201), granted.data
    assert c.get("/api/billing/me/").data["access"]["plan"] == "famille"
    # Un numéro inconnu reste refusé.
    assert admin.post("/api/pilotage/subscriptions/", {"email": "01 97 00 00 09", "plan": "famille", "days": 30, "reason": "x"}, format="json").status_code == 400


@pytest.mark.django_db
def test_staff_role_given_to_an_app_account_by_its_phone_number():
    from sync.identity import auth_secret
    from django.contrib.auth import get_user_model
    from tests.test_platform import portal, reg as reg_raw
    reg_raw("admin@x.fr")
    admin = portal("admin@x.fr")
    APIClient().post("/api/auth/register/", {"email": "+2290197000006", "password": auth_secret("Cotonou2026", "+2290197000006")}, format="json")
    r = admin.post("/api/pilotage/staff/", {"email": "01 97 00 00 06", "role": "support"}, format="json")
    assert r.status_code == 201, r.data
    users = get_user_model().objects.filter(username__contains="97000006")
    assert users.count() == 1 and users.first().username == "+2290197000006" and users.first().is_staff
    assert any(s["email"] == "+2290197000006" for s in admin.get("/api/pilotage/roles/").data["staff"])
    assert admin.post("/api/pilotage/staff/", {"email": "pas un identifiant", "role": "support"}, format="json").status_code == 400


@pytest.mark.django_db
def test_support_role_sees_no_money_and_only_its_pages():
    from tests.test_platform import PWD, portal, reg as reg_raw
    reg_raw("admin@x.fr")
    admin = portal("admin@x.fr")
    assert admin.post("/api/pilotage/staff/", {"email": "aide@x.fr", "password": PWD, "role": "support"}, format="json").status_code == 201
    support = portal("aide@x.fr")
    dash = support.get("/api/pilotage/dashboard/").data
    assert dash["money_hidden"] is True
    assert not {"revenue", "group_funds", "mrr", "arr", "payments"} & set(dash)
    assert all(set(d) == {"date", "inscriptions"} for d in dash["curves"]["days"])
    me = support.get("/api/pilotage/me/").data
    assert me["role"] == "support" and "users.view" in me["perms"] and "payments.view" not in me["perms"]
    # Le super administrateur garde tout.
    full = admin.get("/api/pilotage/dashboard/").data
    assert "revenue" in full and "money_hidden" not in full
    assert "roles.manage" in admin.get("/api/pilotage/me/").data["perms"]
