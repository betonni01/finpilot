"""Suspendre la famille (demande de Beto, 8 déc 2026) : pause temporaire en cas d'incident."""
import pytest

from sync.platform_models import PotSpend
from tests.test_pot import PWD, VENDEUR, make_family, topup_sandbox

SPEND = "/api/family/pot/spend/"


@pytest.mark.django_db
def test_suspended_family_freezes_money_until_a_parent_resumes_with_password():
    papa, maman, kid = make_family()
    topup_sandbox(papa, 5000)
    papa.put("/api/family/", {"managers": ["maman@x.fr"], "approve_above": 1000}, format="json")
    big = kid.post(SPEND, {"proof": PWD, "amount": 2000, "phone": VENDEUR}, format="json").data

    # Un enfant ne peut ni suspendre ni relancer.
    assert kid.post("/api/family/suspend/", {"on": True}, format="json").status_code == 403
    # Maman (parent) suspend tout de suite, sans mot de passe.
    r = maman.post("/api/family/suspend/", {"on": True}, format="json")
    assert r.status_code == 200 and r.data["suspended"]["by"] == "maman@x.fr"
    assert papa.get("/api/family/").data["family"]["suspended"]
    assert papa.get("/api/family/pot/").data["suspended"] is True

    # Plus rien ne bouge.
    assert kid.post(SPEND, {"proof": PWD, "amount": 500, "phone": VENDEUR}, format="json").status_code == 423
    assert papa.post(SPEND, {"proof": PWD, "amount": 500, "phone": VENDEUR}, format="json").status_code == 423
    assert papa.post(f"{SPEND}{big['id']}/", {"action": "accept", "proof": PWD}, format="json").status_code == 423
    assert papa.post("/api/family/pot/topup/", {"amount": 1000}, format="json").status_code == 423
    assert kid.post("/api/family/entries/", {"payload": "QUJD", "kind": "depense", "spend": 100}, format="json").status_code == 423
    assert PotSpend.objects.get(pk=big["id"]).status == "awaiting"
    # Refuser ou annuler une demande reste possible.
    assert kid.post(f"{SPEND}{big['id']}/", {"action": "cancel"}, format="json").status_code == 200

    # Relancer demande le mot de passe d'un parent.
    assert kid.post("/api/family/suspend/", {"on": False, "proof": PWD}, format="json").status_code == 403
    assert papa.post("/api/family/suspend/", {"on": False, "proof": "faux"}, format="json").status_code == 403
    assert papa.post("/api/family/suspend/", {"on": False}, format="json").status_code == 403
    r = papa.post("/api/family/suspend/", {"on": False, "proof": PWD}, format="json")
    assert r.status_code == 200 and r.data["suspended"] is None
    assert kid.post(SPEND, {"proof": PWD, "amount": 500, "phone": VENDEUR}, format="json").status_code == 201


@pytest.mark.django_db
def test_blocked_parent_can_pause_but_not_resume():
    papa, maman, kid = make_family()
    papa.put("/api/family/", {"managers": ["maman@x.fr"]}, format="json")
    papa.put("/api/family/", {"blocked": ["maman@x.fr"]}, format="json")
    assert maman.post("/api/family/suspend/", {"on": True}, format="json").status_code == 200
    assert maman.post("/api/family/suspend/", {"on": False, "proof": PWD}, format="json").status_code == 403
