"""Revue de sécurité du 7 déc (soir) : cagnotte."""
import pytest

from tests.test_pot import PWD, VENDEUR, make_family, reg, topup_sandbox


@pytest.mark.django_db
def test_blocked_parent_cannot_accept_and_phone_stays_masked_for_other_members():
    papa, maman, kid = make_family()
    topup_sandbox(papa, 5000)
    assert papa.put("/api/family/", {"managers": ["maman@x.fr"], "approve_above": 1000}, format="json").status_code == 200
    big = kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 2000, "phone": VENDEUR}, format="json")
    assert big.data["status"] == "awaiting"
    # Le téléphone de maman est volé : papa la bloque. Elle ne peut plus accepter.
    assert papa.put("/api/family/", {"blocked": ["maman@x.fr"]}, format="json").status_code == 200
    r = maman.post(f"/api/family/pot/spend/{big.data['id']}/", {"action": "accept", "proof": PWD}, format="json")
    assert r.status_code == 403 and r.data["code"] == "blocked"

    # Un autre membre (pas parent, pas auteur) ne voit pas le numéro complet.
    papa.post("/api/family/members/", {"email": "tonton@x.fr"}, format="json")
    tonton = reg("tonton@x.fr")
    from tests.test_pot import FID
    assert tonton.post("/api/family/join/", {"id": FID}, format="json").status_code == 200
    seen = tonton.post(f"/api/family/pot/spend/{big.data['id']}/", {"action": "refresh"}, format="json")
    assert seen.status_code == 200 and "•••" in seen.data["phone"]
    assert kid.post(f"/api/family/pot/spend/{big.data['id']}/", {"action": "refresh"}, format="json").data["phone"] == "+2290197123456"
