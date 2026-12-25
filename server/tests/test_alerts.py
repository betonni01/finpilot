"""Alerte d'urgence du mode Sortie : accord du contact, un appui, canaux honnêtes, qui voit la position, ménage."""
import re
from datetime import timedelta

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APIClient

import sync.auth  # noqa: F401  (chargé en premier, comme dans urls.py)
from sync import alerts, whatsapp
from sync.models import EmergencyAlert, Notice, PushSubscription, TrustContact
from sync.platform_models import AuditLog, Ticket
from tests.test_desk import desk, staff
from tests.test_platform import _admin_bootstrap, auth, reg  # noqa: F401

POS = {"lat": 6.36536, "lon": 2.41833, "accuracy": 12}


@pytest.fixture
def mails(monkeypatch, settings):
    settings.FINPILOT_API_URL = "https://api.test"
    out = []
    monkeypatch.setattr(alerts, "_bg", lambda fn, *a: fn(*a))
    monkeypatch.setattr(alerts, "mail_enabled", lambda: True)
    monkeypatch.setattr(alerts, "deliver", lambda to, subject, body, name="": out.append((to, subject, body)))
    return out


def user(email):
    return get_user_model().objects.get(username=email)


def people():
    reg("admin@x.fr")
    return auth(reg("beto@x.fr")), auth(reg("awa@x.fr"))


def choose(c, **more):
    r = c.put("/api/trust/", {"my_name": "Beto", "name": "Awa", "phone": "0197123456", **more}, format="json")
    assert r.status_code == 200, r.data
    return r.data


def accept(owner, contact, **more):
    token = choose(owner)["contact"]["invite"]
    assert contact.get(f"/api/trust/invite/{token}/").data["from"] == "Beto"
    r = contact.post(f"/api/trust/invite/{token}/", more, format="json")
    assert r.status_code == 200, r.data
    return token


def press(c, key="cle-0001", **more):
    return c.post("/api/alerts/", {"key": key, **POS, **more}, format="json")


@pytest.mark.django_db
def test_one_press_reaches_contact_and_desk(mails):
    beto, awa = people()
    staff("agent@x.fr", "agent")
    stranger = auth(reg("inconnu@x.fr"))
    accept(beto, awa)
    r = press(beto)
    assert r.status_code == 201, r.data
    aid, ch = r.data["id"], r.data["channels"]
    assert ch["app"]["state"] == "sent" and ch["desk"]["state"] == "sent"
    assert ch["email"]["state"] == "off" and ch["whatsapp"] == {"state": "off", "why": "not_ready"}
    n = Notice.objects.get(user=user("awa@x.fr"), board_id="alert")
    assert n.path == f"/alerte/{aid}" and "6.3" not in n.body
    t = Ticket.objects.get(category="alerte")
    assert t.urgent and t.user == user("beto@x.fr") and "6.3" not in t.messages.get().body
    # Même clé (le téléphone réessaie) : pas de 2e alerte ni de 2e demande.
    assert press(beto).data["id"] == aid
    assert press(beto, "cle-0002").data["id"] == aid  # nouvel appui : la même alerte est relancée
    assert EmergencyAlert.objects.count() == Ticket.objects.count() == 1
    # Qui voit la position : la personne, son contact, l'équipe. Personne d'autre.
    seen = awa.get(f"/api/alerts/{aid}/").data
    assert seen["position"]["lat"] == POS["lat"] and seen["name"] == "Beto"
    assert beto.get(f"/api/alerts/{aid}/").data["seen_at"]
    assert stranger.get(f"/api/alerts/{aid}/").status_code == 404
    assert awa.post(f"/api/alerts/{aid}/close/", {"how": "safe"}, format="json").status_code == 404
    assert awa.post(f"/api/alerts/{aid}/position/", POS, format="json").status_code == 404
    agent = desk("agent@x.fr")
    row = agent.get("/api/desk/tickets/?urgent=1").data["tickets"][0]
    assert row["category"] == "alerte" and "alert" not in row
    d = agent.get(f"/api/desk/tickets/{t.id}/").data["alert"]
    assert d["position"]["lon"] == POS["lon"] and d["contact"]["phone"] == "+2290197123456" and d["presses"] == 2
    assert AuditLog.objects.filter(action="alert.view", actor=user("agent@x.fr")).count() == 1


@pytest.mark.django_db
def test_nothing_leaves_without_consent(mails):
    beto, awa = people()
    token = choose(beto)["contact"]["invite"]
    ch = press(beto).data["channels"]
    assert ch["app"] == {"state": "off", "why": "not_accepted"} and ch["desk"]["state"] == "sent" and not mails
    assert beto.post(f"/api/trust/invite/{token}/").status_code == 400
    assert awa.post(f"/api/trust/invite/{token}/").status_code == 200
    third = auth(reg("tiers@x.fr"))
    assert third.post(f"/api/trust/invite/{token}/").status_code == 409
    # Le contact se retire : il ne voit plus rien et le lien ne sert plus.
    aid = EmergencyAlert.objects.get().pk
    beto.post(f"/api/alerts/{aid}/close/", {"how": "safe"}, format="json")
    b = press(beto, "cle-0009").data["id"]
    assert awa.get(f"/api/alerts/{b}/").status_code == 200
    cid = awa.get("/api/trust/").data["watching"][0]["id"]
    assert awa.post(f"/api/trust/{cid}/leave/").data["watching"] == []
    assert awa.get(f"/api/alerts/{b}/").status_code == 404
    assert awa.post(f"/api/trust/invite/{token}/").status_code == 404


@pytest.mark.django_db
def test_no_contact_still_reaches_desk(mails):
    beto, _ = people()
    r = beto.post("/api/alerts/", {"key": "cle-0001"}, format="json")  # ni contact ni position
    assert r.status_code == 201 and r.data["position"] is None and r.data["channels"]["app"]["why"] == "no_contact"
    assert Ticket.objects.get().urgent
    aid = r.data["id"]
    assert beto.post(f"/api/alerts/{aid}/position/", {"lat": "nan", "lon": 2}, format="json").data["position"] is None
    assert beto.post(f"/api/alerts/{aid}/position/", {**POS, "age": 30}, format="json").data["position"]["lat"] == POS["lat"]
    # Une position plus vieille n'écrase pas la plus récente.
    assert beto.post(f"/api/alerts/{aid}/position/", {"lat": 1, "lon": 1, "age": 600}, format="json").data["position"]["lat"] == POS["lat"]


@pytest.mark.django_db
def test_email_consent_then_link(mails):
    beto, _ = people()
    assert choose(beto, email="awa@mail.bj", my_name="Beto http://faux.site 24")["mail_sent"] is True
    assert "http://faux" not in mails[0][2] and "24" not in mails[0][2].split("\n\n")[1]
    link = re.search(r"/api/trust/mail/\S+", mails[0][2]).group()
    web = APIClient()
    assert "J'accepte" in web.get(link).content.decode()
    assert TrustContact.objects.get().email_at is None  # ouvrir le lien n'accepte pas
    web.post(link, {"choice": "yes"})
    c = TrustContact.objects.get()
    assert c.email_at and not c.whatsapp_at
    r = press(beto)
    assert r.data["channels"]["email"]["state"] in ("sending", "sent") and len(mails) == 2
    assert EmergencyAlert.objects.get().channels["email"]["state"] == "sent"
    body = mails[1][2]
    assert "6.3" not in body
    view = re.search(r"/api/alerts/v/\S+", body).group()
    page = web.get(view).content.decode()
    assert "6.365360,2.418330" in page and not EmergencyAlert.objects.get().seen_at
    web.post(view)
    assert EmergencyAlert.objects.get().seen_at
    web.post(link, {"choice": "no"})
    assert web.get(view).status_code == 404


@pytest.mark.django_db
def test_failed_mail_is_said_and_retried(mails, monkeypatch):
    beto, _ = people()
    choose(beto, email="awa@mail.bj")
    TrustContact.objects.update(email_at=timezone.now())

    def down(*a):
        raise OSError("panne")
    monkeypatch.setattr(alerts, "deliver", down)
    aid = press(beto).data["id"]
    assert beto.get(f"/api/alerts/{aid}/").data["channels"]["email"]["state"] == "failed"
    monkeypatch.setattr(alerts, "deliver", lambda *a: mails.append(a))
    alerts.cache.clear()
    EmergencyAlert.objects.update(notified_at=timezone.now() - timedelta(minutes=5))
    alerts.retry_and_purge()
    assert beto.get(f"/api/alerts/{aid}/").data["channels"]["email"]["state"] == "sent"
    n = len(mails)
    alerts.retry_and_purge()
    assert len(mails) == n


@pytest.mark.django_db
def test_mistake_tells_everyone_and_keeps_ticket(mails):
    beto, awa = people()
    accept(beto, awa)
    aid = press(beto).data["id"]
    for _ in range(2):
        assert beto.post(f"/api/alerts/{aid}/close/", {"how": "mistake"}, format="json").data["status"] == "mistake"
    assert Notice.objects.filter(user=user("awa@x.fr"), title="Alerte : une erreur ?").count() == 1
    t = Ticket.objects.get()
    assert t.urgent and t.status == "open" and t.messages.count() == 2
    assert press(beto, "cle-0003").data["id"] != aid  # une vraie urgence ensuite ouvre une nouvelle alerte


@pytest.mark.django_db
def test_push_result_and_quiet_reply(mails, monkeypatch, settings):
    settings.VAPID_PRIVATE_KEY = "x"
    beto, awa = people()
    staff("agent@x.fr", "agent")
    accept(beto, awa)
    sent = []
    monkeypatch.setattr(alerts, "_push", lambda u, *a: sent.append(u.username) or "sent")
    monkeypatch.setattr("sync.desk._push", lambda u, *a: sent.append("reponse"))
    PushSubscription.objects.create(user=user("awa@x.fr"), endpoint="https://fcm.googleapis.com/x", p256dh="k", auth="a")
    aid = press(beto).data["id"]
    assert beto.get(f"/api/alerts/{aid}/").data["channels"]["app"]["push"] == "sent" and sent == ["awa@x.fr", "agent@x.fr"]
    agent = desk("agent@x.fr")
    t = Ticket.objects.get()
    agent.post(f"/api/desk/tickets/{t.id}/", {"body": "Nous appelons."}, format="json")
    assert "reponse" not in sent  # le téléphone ne sonne pas pendant l'alerte
    beto.post(f"/api/alerts/{aid}/close/", {"how": "safe"}, format="json")
    agent.post(f"/api/desk/tickets/{t.id}/", {"body": "Tout va bien ?"}, format="json")
    assert "reponse" in sent


@pytest.mark.django_db
def test_whatsapp_off_then_on(mails, monkeypatch):
    with pytest.raises(OSError):
        whatsapp.send("+2290197123456", False, ["Beto"], "x")
    beto, awa = people()
    accept(beto, awa, whatsapp=True)
    out = []
    monkeypatch.setattr(whatsapp, "enabled", lambda: True)
    monkeypatch.setattr(whatsapp, "send", lambda *a: out.append(a) or "id")
    aid = press(beto).data["id"]
    assert out[0][0] == "+2290197123456" and beto.get(f"/api/alerts/{aid}/").data["channels"]["whatsapp"]["state"] == "sent"


@pytest.mark.django_db
def test_position_is_erased(mails):
    beto, awa = people()
    accept(beto, awa)
    aid = press(beto).data["id"]
    EmergencyAlert.objects.update(created_at=timezone.now() - timedelta(days=8))
    alerts.retry_and_purge()
    assert awa.get(f"/api/alerts/{aid}/").data["position"] is None
    EmergencyAlert.objects.update(created_at=timezone.now() - timedelta(days=91))
    alerts.retry_and_purge()
    assert not EmergencyAlert.objects.exists() and Ticket.objects.count() == 1


@pytest.mark.django_db
def test_cancel_an_alert_whose_answer_was_lost(mails):
    """Le téléphone n'a jamais eu de réponse : l'appui est annulé, qu'il soit arrivé au serveur ou non."""
    beto, awa = people()
    accept(beto, awa)
    cancel = lambda c, k: c.post("/api/alerts/cancel/", {"key": k, "how": "mistake"}, format="json")
    assert cancel(beto, "cle-0001").data == {"status": "none"} and not mails
    press(beto)
    assert cancel(awa, "cle-0001").data == {"status": "none"}
    assert cancel(beto, "cle-0001").data["status"] == "mistake"
