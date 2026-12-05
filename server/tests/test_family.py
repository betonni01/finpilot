import pytest
from rest_framework.test import APIClient

PWD = "Un mot de passe solide 42"
FID = "famille-test-0123456789"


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

    e = kid.post("/api/family/entries/", {"payload": "c2VjcmV0"}, format="json")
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
