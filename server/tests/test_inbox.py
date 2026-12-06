import json

import pytest
from rest_framework.test import APIClient

from sync.models import InboxItem, Notice

PWD = "Un mot de passe solide 42"
KEY = {"kty": "EC", "crv": "P-256", "x": "f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU", "y": "x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0"}


@pytest.fixture(autouse=True)
def _dev_codes(settings):
    settings.FINPILOT_DEV_CODES = True


def user(login):
    c = APIClient()
    r = c.post("/api/auth/register/", {"email": login, "password": PWD, "invite": ""}, format="json")
    assert r.status_code == 201, r.data
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
    return c


def verify(c, phone):
    assert c.patch("/api/auth/profile/", {"phone": phone}, format="json").status_code == 200
    r = c.post("/api/auth/verify-phone/", {}, format="json")
    assert r.status_code == 200 and r.data["sent"] is False  # pas de fournisseur en test : SMS simulé
    assert c.post("/api/auth/verify-phone/confirm/", {"code": r.data["dev_code"]}, format="json").status_code == 200


@pytest.mark.django_db
def test_invite_reaches_a_verified_account_and_never_tells_the_sender():
    orga, awa = user("orga@x.fr"), user("awa@x.fr")
    verify(awa, "01 97 12 34 56")
    assert awa.put("/api/keys/me/", {"public": json.dumps(KEY)}, format="json").status_code == 200
    real = orga.post("/api/directory/lookup/", {"phone": "+2290197123456"}, format="json")
    fake = orga.post("/api/directory/lookup/", {"phone": "+2290197000000"}, format="json")
    again = orga.post("/api/directory/lookup/", {"phone": "+2290197000000"}, format="json")
    assert real.data["public"] == KEY
    assert set(fake.data["public"]) == set(KEY) and fake.data["public"] == again.data["public"]  # leurre stable
    a = orga.post("/api/inbox/send/", {"phone": "0197123456", "sealed": "c2VhbGVk"}, format="json")
    b = orga.post("/api/inbox/send/", {"phone": "+2290197000000", "sealed": "c2VhbGVk"}, format="json")
    assert (a.status_code, a.data) == (b.status_code, b.data) == (202, {"ok": True})
    items = awa.get("/api/inbox/").data["items"]
    assert len(items) == 1 and items[0]["sealed"] == "c2VhbGVk" and InboxItem.objects.count() == 1
    assert Notice.objects.filter(board_id="inbox").count() == 1
    assert orga.get("/api/inbox/").data["items"] == []
    assert awa.delete(f"/api/inbox/{items[0]['id']}/").status_code == 204
    assert awa.get("/api/inbox/").data["items"] == []


@pytest.mark.django_db
def test_unverified_number_gets_nothing_and_codes_are_not_stored():
    from sync.platform_models import OutboundMessage
    orga, ben = user("orga2@x.fr"), user("ben@x.fr")
    ben.patch("/api/auth/profile/", {"phone": "+22997111111"}, format="json")
    ben.put("/api/keys/me/", {"public": json.dumps(KEY)}, format="json")
    # numéro enregistré mais pas vérifié : leurre, rien dans la boîte
    assert orga.post("/api/directory/lookup/", {"phone": "+22997111111"}, format="json").data["public"] != KEY
    orga.post("/api/inbox/send/", {"phone": "+22997111111", "sealed": "eA=="}, format="json")
    assert InboxItem.objects.count() == 0
    code = ben.post("/api/auth/verify-phone/", {}, format="json").data["dev_code"]
    assert code not in OutboundMessage.objects.filter(channel="sms").last().body
    assert ben.patch("/api/auth/profile/", {"phone": "pas un numéro"}, format="json").status_code == 400
    assert ben.put("/api/keys/me/", {"public": json.dumps({**KEY, "d": "secret"})}, format="json").status_code == 400


@pytest.mark.django_db
def test_a_verified_number_belongs_to_one_account():
    a, b = user("a@x.fr"), user("b@x.fr")
    verify(a, "+22997222222")
    verify(b, "+22997222222")
    assert a.get("/api/auth/profile/").data["phone_verified"] is False
    assert b.get("/api/auth/profile/").data["phone_verified"] is True
