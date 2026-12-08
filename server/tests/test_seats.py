"""Formule Famille au-delà de 5 personnes : 50 F par mois par personne ajoutée (Beto, 8 déc 2026)."""
import pytest

from sync.platform_models import Subscription
from tests.test_pot import FID, make_family, reg

BASE = {"plan": "famille", "cycle": "monthly", "country": "BJ", "phone": "+22901971234", "method": "sandbox"}


def pay(c, r):
    assert r.status_code == 201, r.data
    assert c.post(f"/api/payments/{r.data['payment']['reference']}/simulate/").status_code == 200


@pytest.mark.django_db
def test_subscribe_for_eight_people_costs_1350():
    reg("admin@x.fr")
    papa = reg("papa@x.fr")
    r = papa.post("/api/billing/subscribe/", {**BASE, "people": 8}, format="json")
    assert r.data["payment"]["amount"] == 1200 + 3 * 50
    pay(papa, r)
    assert papa.get("/api/billing/me/").data["subscription"]["people"] == 8
    for bad in (4, 31, "x"):
        assert papa.post("/api/billing/subscribe/", {**BASE, "people": bad}, format="json").status_code == 400
    # renouvellement sans rien préciser : les places restent
    from django.contrib.auth import get_user_model
    from sync.platform_ops import quote_subscription
    _, _, (amount, _, extra), _ = quote_subscription(get_user_model().objects.get(username="papa@x.fr"), "famille", "monthly", "BJ", "")
    assert (amount, extra) == (1350, 3)


@pytest.mark.django_db
def test_family_full_then_add_seats_mid_period():
    papa, maman, kid = make_family()
    for i in range(2):
        assert papa.post("/api/family/members/", {"email": f"m{i}@x.fr"}, format="json").status_code in (200, 201)
    full = papa.post("/api/family/members/", {"email": "tonton@x.fr"}, format="json")
    assert full.status_code == 409 and full.data["code"] == "full"
    assert papa.get("/api/family/").data["family"]["max"] == 5

    # Un enfant ne peut pas acheter de places pour la famille.
    assert kid.post("/api/billing/seats/", {"people": 7, "phone": "+22901971234", "method": "sandbox"}, format="json").status_code == 400
    r = papa.post("/api/billing/seats/", {"people": 7, "phone": "+22901971234", "method": "sandbox"}, format="json")
    assert r.data["payment"]["amount"] == 2 * 50
    pay(papa, r)
    sub = Subscription.objects.get(user__username="papa@x.fr")
    assert sub.extra_seats == 2 and sub.price_amount == 1300
    assert papa.get("/api/family/").data["family"]["max"] == 7
    assert papa.post("/api/family/members/", {"email": "tonton@x.fr"}, format="json").status_code in (200, 201)

    # Retirer des places : pas en dessous du nombre de personnes déjà là.
    assert papa.post("/api/billing/seats/", {"people": 5}, format="json").status_code == 400
    papa.delete("/api/family/members/", {"email": "tonton@x.fr"}, format="json")
    r = papa.post("/api/billing/seats/", {"people": 6}, format="json")
    assert r.status_code == 200 and r.data["subscription"]["people"] == 6
    sub.refresh_from_db()
    assert sub.price_amount == 1250


@pytest.mark.django_db
def test_yearly_seat_is_500_and_mid_period_covers_remaining_months():
    reg("admin@x.fr")
    papa = reg("papa@x.fr")
    pay(papa, papa.post("/api/billing/subscribe/", {**BASE, "cycle": "yearly", "people": 6}, format="json"))
    sub = Subscription.objects.get(user__username="papa@x.fr")
    assert sub.price_amount == 12000 + 500
    r = papa.post("/api/billing/seats/", {"people": 7, "phone": "+22901971234", "method": "sandbox"}, format="json")
    # environ 12 mois restants × 50 F
    assert 550 <= r.data["payment"]["amount"] <= 650
