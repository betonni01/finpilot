import pytest
from rest_framework.test import APIClient

PWD = "Un mot de passe solide 42"
FID = "famille-test-0123456789"



@pytest.fixture(autouse=True)
def _admin_bootstrap(settings):
    settings.FINPILOT_BOOTSTRAP_ADMIN = "admin@x.fr"
    settings.FINPILOT_ADMIN_ENROLL_KEY = "cle-test"

def reg(email):
    r = APIClient().post("/api/auth/register/", {"email": email, "password": PWD}, format="json")
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
    return c


def subscribe_famille(c):
    sub = c.post("/api/billing/subscribe/", {"plan": "famille", "cycle": "monthly", "country": "BJ", "phone": "+22901971234", "method": "sandbox"}, format="json")
    assert sub.status_code == 201, sub.data
    c.post(f"/api/payments/{sub.data['payment']['reference']}/simulate/")


@pytest.mark.django_db
def test_family_flow():
    reg("admin@x.fr")
    owner = reg("papa@x.fr")
    kid = reg("enfant@x.fr")
    stranger = reg("autre@x.fr")
    assert owner.post("/api/family/", {"id": FID, "name": "Maison"}, format="json").status_code == 403
    subscribe_famille(owner)
    assert owner.get("/api/family/").data["can_create"] is True
    made = owner.post("/api/family/", {"id": FID, "name": "Maison", "payload": "QUJD"}, format="json")
    assert made.status_code == 201
    assert owner.post("/api/family/members/", {"email": "enfant@x.fr"}, format="json").status_code == 201
    assert kid.get("/api/family/").data["invites"][0]["id"] == FID
    assert "export" not in kid.get("/api/billing/me/").data["access"]["features"]
    assert stranger.post("/api/family/join/", {"id": FID}, format="json").status_code == 404
    joined = kid.post("/api/family/join/", {"id": FID}, format="json")
    assert joined.status_code == 200 and joined.data["name"] == "Maison"
    access = kid.get("/api/billing/me/").data["access"]
    assert access["plan"] == "famille" and access["features"]["export"] is True

    e = kid.post("/api/family/entries/", {"payload": "c2VjcmV0", "kind": "apport", "spend": 0}, format="json")
    assert e.status_code == 201
    listed = owner.get("/api/family/entries/").data["entries"]
    assert listed[0]["author"] == "enfant@x.fr" and listed[0]["payload"] == "c2VjcmV0"
    assert stranger.get("/api/family/entries/").status_code == 404
    assert kid.put("/api/family/", {"name": "X"}, format="json").status_code == 403

    for i in range(3):
        assert owner.post("/api/family/members/", {"email": f"m{i}@x.fr"}, format="json").status_code == 201
    assert owner.post("/api/family/members/", {"email": "trop@x.fr"}, format="json").status_code == 409

    assert kid.delete("/api/family/").status_code == 204
    assert kid.get("/api/billing/me/").data["access"]["plan"] == "decouverte"


@pytest.mark.django_db
def test_admin_sees_families_and_grants_by_email():
    from tests.test_platform import portal, reg as reg_raw
    reg_raw("admin@x.fr")
    admin = portal("admin@x.fr")
    owner = reg("mere@x.fr")
    granted = admin.post("/api/pilotage/subscriptions/", {"email": "MERE@x.fr", "plan": "famille", "days": 30, "reason": "geste commercial"}, format="json")
    assert granted.status_code in (200, 201), granted.data
    assert owner.post("/api/family/", {"id": FID, "name": "Les Adjovi"}, format="json").status_code == 201
    owner.post("/api/family/members/", {"email": "fils@x.fr"}, format="json")
    fams = admin.get("/api/pilotage/families/?q=fils").data["families"]
    assert fams[0]["name"] == "Les Adjovi" and len(fams[0]["members"]) == 2 and fams[0]["active"] is True
    assert "payload" not in str(fams)


@pytest.mark.django_db
def test_family_invite_by_phone():
    from sync.identity import auth_secret
    from sync.platform_ops import ensure_catalog, grant_subscription
    from sync.platform_models import Plan
    from django.contrib.auth import get_user_model
    ensure_catalog()
    APIClient().post("/api/auth/register/", {"email": "admin@x.fr", "password": "Un mot de passe solide 42"}, format="json")
    def reg(login, pwd="Cotonou2026"):
        c = APIClient()
        r = c.post("/api/auth/register/", {"email": login, "password": auth_secret(pwd, login)}, format="json")
        assert r.status_code == 201, r.data
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
        return c
    owner = reg("+2290197000001")
    grant_subscription(get_user_model().objects.get(username="+2290197000001"), Plan.objects.get(code="famille"), "monthly", 30, None, "test")
    fam_id = "famphone_0123456789"
    assert owner.post("/api/family/", {"id": fam_id, "name": "Maison"}, format="json").status_code == 201
    r = owner.post("/api/family/members/", {"email": "01 97 00 00 02"}, format="json")
    assert r.status_code == 201, r.data
    member = reg("+2290197000002")
    assert member.get("/api/family/").data["invites"][0]["owner_email"] == "+2290197000001"
    r = member.post("/api/family/join/", {"id": fam_id}, format="json")
    assert r.status_code == 200, r.data
    assert member.get("/api/billing/me/").data["access"]["plan"] == "famille"


@pytest.mark.django_db
def test_daily_limit_enforced_by_server():
    reg("admin@x.fr")
    owner = reg("papa@x.fr")
    kid = reg("enfant@x.fr")
    subscribe_famille(owner)
    owner.post("/api/family/", {"id": FID, "name": "Maison"}, format="json")
    owner.post("/api/family/members/", {"email": "enfant@x.fr"}, format="json")
    kid.post("/api/family/join/", {"id": FID}, format="json")
    # seul le créateur fixe les plafonds, et seulement pour ses membres
    assert kid.put("/api/family/", {"limits": {"enfant@x.fr": 1}}, format="json").status_code == 403
    assert owner.put("/api/family/", {"limits": {"inconnu@x.fr": 5000}}, format="json").status_code == 400
    assert owner.put("/api/family/", {"limits": {"enfant@x.fr": -1}}, format="json").status_code == 400
    r = owner.put("/api/family/", {"limits": {"enfant@x.fr": 10000, "papa@x.fr": 0}}, format="json")
    assert r.status_code == 200 and r.data["limits"] == {"enfant@x.fr": 10000}
    line = lambda kind, spend: {"payload": "QUJD", "kind": kind, "spend": spend}
    # ligne sans type ni montant cohérent : refusée
    old = kid.post("/api/family/entries/", {"payload": "QUJD"}, format="json")  # ancienne version de l'app
    assert old.status_code == 426 and "nouvelle version" in old.data["detail"]
    assert kid.post("/api/family/entries/", line("depense", 0), format="json").status_code == 400
    assert kid.post("/api/family/entries/", line("apport", 500), format="json").status_code == 400
    assert kid.post("/api/family/entries/", line("depense", 7000), format="json").status_code == 201
    over = kid.post("/api/family/entries/", line("depense", 5000), format="json")
    assert over.status_code == 409 and over.data["code"] == "daily_limit" and over.data["left"] == 3000
    assert kid.post("/api/family/entries/", line("depense", 3000), format="json").status_code == 201
    assert kid.post("/api/family/entries/", line("depense", 1), format="json").status_code == 409
    assert kid.post("/api/family/entries/", line("apport", 0), format="json").status_code == 201
    # le créateur n'a pas de plafond
    assert owner.post("/api/family/entries/", line("depense", 900000), format="json").status_code == 201
    got = kid.get("/api/family/entries/").data
    assert got["spent_today"] == 10000 and got["entries"][0]["kind"] == "depense"


@pytest.mark.django_db
def test_famille_not_replaced_by_smaller_plan():
    reg("admin@x.fr")
    owner = reg("maman@x.fr")
    subscribe_famille(owner)
    for code in ("pro", "essentiel"):
        r = owner.post("/api/billing/subscribe/", {"plan": code, "cycle": "monthly", "country": "BJ", "phone": "+22901971234", "method": "sandbox"}, format="json")
        assert r.status_code == 409, r.data
        assert "Famille" in str(r.data)
    assert owner.get("/api/billing/me/").data["access"]["plan"] == "famille"
    assert owner.post("/api/billing/subscribe/", {"plan": "famille", "cycle": "yearly", "country": "BJ", "phone": "+22901971234", "method": "sandbox"}, format="json").status_code == 201
