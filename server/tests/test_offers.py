"""Contacter les clients depuis MINIYI : offres seulement avec accord, plafonds, désabonnement, message direct."""
import time

import pytest
from rest_framework.test import APIClient

from sync.models import Notice
from sync.platform_models import Campaign, OutboundMessage, Profile, Ticket
from tests.test_desk import desk, staff
from tests.test_platform import PWD, _admin_bootstrap, auth, reg  # noqa: F401


def wait_campaign(cid):
    for _ in range(50):
        c = Campaign.objects.get(pk=cid)
        if c.status != "sending":
            return c
        time.sleep(0.1)
    return Campaign.objects.get(pk=cid)


@pytest.mark.django_db(transaction=True)
def test_campaign_respects_consent_cap_and_rights():
    a = auth(reg("awa@x.fr"))
    reg("koffi@x.fr")
    reg("sena@x.fr")
    # Awa accepte les offres par e-mail ; Koffi coupe les offres dans l'application ; Sena ne touche à rien.
    assert a.patch("/api/auth/profile/", {"offers_email": True}, format="json").data["offers_email"] is True
    assert Profile.objects.get(user__username="awa@x.fr").offers_at is not None
    Profile.objects.filter(user__username="koffi@x.fr").update(offers_app=False)
    staff("agent@x.fr", "agent")
    agent = desk("agent@x.fr")
    assert agent.get("/api/desk/campaigns/").status_code == 403  # un agent n'envoie pas de campagne
    staff("chef@x.fr", "desk_lead")
    chef = desk("chef@x.fr")
    info = chef.get("/api/desk/campaigns/")
    assert info.status_code == 200 and info.data["links"]
    dry = chef.post("/api/desk/campaigns/", {"segment": "all", "channels": ["app", "email"], "dry_run": True}, format="json")
    assert dry.data["reach"] == {"app": 2, "email": 1, "sms": 0} and dry.data["count"] == 2
    r = chef.post("/api/desk/campaigns/", {"segment": "all", "channels": ["app", "email"], "title": "-50 % sur Famille", "body": "Cette semaine seulement.", "link": "/abonnement"}, format="json")
    assert r.status_code == 201, r.data
    c = wait_campaign(r.data["id"])
    assert c.status == "sent" and c.counts["sent"]["app"] == 2
    assert Notice.objects.filter(user__username="sena@x.fr", title="-50 % sur Famille", path="/abonnement").exists()
    assert not Notice.objects.filter(user__username="koffi@x.fr", title="-50 % sur Famille").exists()
    assert not OutboundMessage.objects.filter(kind="promo", user__username="sena@x.fr", channel="email").exists()
    mail = OutboundMessage.objects.get(kind="promo", user__username="awa@x.fr", channel="email")
    assert "/api/offers/stop/" in mail.body or "Offres et nouveautés" in mail.body
    # Plafond : pas une deuxième offre le même jour
    again = chef.post("/api/desk/campaigns/", {"segment": "all", "channels": ["app"], "title": "Encore", "body": "x"}, format="json")
    assert again.status_code == 400
    # Le personnel ne reçoit pas les offres
    assert not OutboundMessage.objects.filter(kind="promo", user__username="chef@x.fr").exists()


@pytest.mark.django_db
def test_unsubscribe_link_needs_a_click():
    from django.contrib.auth import get_user_model
    reg("awa@x.fr")  # charge d'abord l'API (ordre d'import de DRF)
    from sync.offers import stop_token
    u = get_user_model().objects.get(username="awa@x.fr")
    Profile.objects.filter(user=u).update(offers_email=True)
    tok = stop_token(u, "email")
    c = APIClient()
    assert c.get(f"/api/offers/stop/{tok}/").status_code == 200
    assert Profile.objects.get(user=u).offers_email is True  # un antivirus qui ouvre le lien ne désabonne pas
    assert c.post(f"/api/offers/stop/{tok}/").status_code == 200
    assert Profile.objects.get(user=u).offers_email is False
    assert c.get("/api/offers/stop/faux/").status_code == 400


@pytest.mark.django_db
def test_team_writes_first_to_a_customer():
    app = auth(reg("awa@x.fr"))
    staff("agent@x.fr", "agent")
    agent = desk("agent@x.fr")
    found = agent.get("/api/desk/customers/?q=awa@x.fr").data["customers"]
    assert [c["email"] for c in found] == ["awa@x.fr"]
    assert agent.get("/api/desk/customers/?q=agent@x.fr").data["customers"] == []  # pas l'équipe
    r = agent.post("/api/desk/tickets/new/", {"customer": found[0]["id"], "subject": "Ton paiement", "body": "Bonjour, ton paiement est bien arrivé."}, format="multipart")
    assert r.status_code == 201, r.data
    assert [m["from"] for m in r.data["messages"] if m["kind"] != "event"] == ["agent"]
    mine = app.get("/api/support/tickets/").data
    assert mine["tickets"][0]["subject"] == "Ton paiement" and mine["unread"] == 1
    assert Notice.objects.filter(user__username="awa@x.fr", path="/aide").exists()
    assert Ticket.objects.get(pk=r.data["id"]).channel == "agent"
    # Le client répond dans la même conversation
    rep = app.post(f"/api/support/tickets/{r.data['id']}/", {"body": "Merci !"}, format="multipart")
    assert rep.status_code == 200 and [m["from"] for m in rep.data["messages"]] == ["agent", "user"]
