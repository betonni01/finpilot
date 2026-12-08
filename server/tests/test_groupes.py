"""Formule Groupes (Beto, 8 déc 2026) : plusieurs familles par compte, et un membre peut être dans plusieurs familles."""
import pytest

from tests.test_pot import FID, PWD, VENDEUR, make_family, reg, topup_sandbox

FID2 = "Famille2Parents0123456789"
FID3 = "Association-Quartier-0001"
SUB = {"cycle": "monthly", "country": "BJ", "phone": "+22901971234", "method": "sandbox"}


def subscribe(c, plan):
    r = c.post("/api/billing/subscribe/", {**SUB, "plan": plan}, format="json")
    assert r.status_code == 201, r.data
    c.post(f"/api/payments/{r.data['payment']['reference']}/simulate/")


@pytest.mark.django_db
def test_famille_allows_one_family_groupes_three():
    papa, maman, kid = make_family()
    r = papa.post("/api/family/", {"id": FID2, "name": "Chez papy", "payload": "QUJD", "currency": "XOF"}, format="json")
    assert r.status_code == 409 and "Groupes" in r.data["detail"]
    g = papa.get("/api/family/").data
    assert g["max_families"] == 1 and g["can_create"] is False and len(g["families"]) == 1

    subscribe(papa, "groupes")
    assert papa.post("/api/family/", {"id": FID2, "name": "Chez papy", "payload": "QUJD", "currency": "XOF"}, format="json").status_code == 201
    assert papa.get("/api/family/").data["family"]["id"] == FID2  # la nouvelle devient celle affichée
    assert papa.post("/api/family/", {"id": FID3, "name": "Association", "payload": "QUJD", "currency": "XOF"}, format="json").status_code == 201
    assert papa.post("/api/family/", {"id": "Une-quatrieme-famille-00", "name": "4e", "payload": "QUJD"}, format="json").status_code == 409
    g = papa.get("/api/family/").data
    assert [f["id"] for f in g["families"]] == [FID, FID2, FID3] and g["can_create"] is False

    # Changer de famille : la cagnotte et les membres suivent.
    assert papa.post("/api/family/switch/", {"id": FID}, format="json").status_code == 200
    assert papa.get("/api/family/").data["family"]["id"] == FID
    assert len(papa.get("/api/family/").data["family"]["members"]) == 3
    assert papa.post("/api/family/switch/", {"id": "Famille-dun-autre-0000000"}, format="json").status_code == 404


@pytest.mark.django_db
def test_member_can_join_a_second_family_and_pot_stays_separate():
    papa, maman, kid = make_family()
    topup_sandbox(papa, 5000)
    tonton = reg("tonton@x.fr")
    subscribe(tonton, "famille")
    assert tonton.post("/api/family/", {"id": FID2, "name": "Chez tonton", "payload": "QUJD", "currency": "XOF"}, format="json").status_code == 201
    # Tonton invite maman, déjà dans la famille de papa : c'est permis maintenant.
    assert tonton.post("/api/family/members/", {"email": "maman@x.fr"}, format="json").status_code == 201
    assert maman.post("/api/family/join/", {"id": FID2}, format="json").status_code == 200
    g = maman.get("/api/family/").data
    assert {f["id"] for f in g["families"]} == {FID, FID2} and g["family"]["id"] == FID2
    # La cagnotte affichée est celle de tonton (vide) : pas d'argent de papa ici.
    assert maman.get("/api/family/pot/").data["balance"] == 0
    assert maman.post("/api/family/pot/spend/", {"proof": PWD, "amount": 500, "phone": VENDEUR}, format="json").status_code == 409
    maman.post("/api/family/switch/", {"id": FID}, format="json")
    assert maman.get("/api/family/pot/").data["balance"] == 5000
    # Quitter la famille de tonton ne touche pas celle de papa.
    maman.post("/api/family/switch/", {"id": FID2}, format="json")
    assert maman.delete("/api/family/", {}, format="json").status_code == 204
    assert [f["id"] for f in maman.get("/api/family/").data["families"]] == [FID]
