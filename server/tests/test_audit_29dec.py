"""Audit du 29 décembre 2026 : ce qu'un attaquant essaierait sur les parties ajoutées depuis le 12 décembre."""
import pytest
from django.contrib.auth import get_user_model

import sync.auth  # noqa: F401
from sync import alerts
from sync.inbox_mail import store
from sync.models import EmergencyAlert
from sync.platform_models import Ticket, TicketMessage
from tests.test_alerts import accept, mails, people, press  # noqa: F401
from tests.test_desk import desk, staff
from tests.test_platform import _admin_bootstrap, auth, portal, reg  # noqa: F401

U = get_user_model()


@pytest.mark.django_db
@pytest.mark.parametrize("role,action", [("technique", "suspend"), ("technique", "logout_all"), ("technique", "unlock_login"), ("admin", "block"), ("admin", "anonymize")])
def test_staff_cannot_touch_the_owner(role, action):
    reg("admin@x.fr")
    staff("tech@x.fr", role)
    tech = portal("tech@x.fr")
    boss = U.objects.get(username="admin@x.fr")
    r = tech.patch(f"/api/pilotage/users/{boss.pk}/", {"action": action, "reason": "essai de prise de controle"}, format="json")
    boss.refresh_from_db()
    assert r.status_code == 403, r.data
    assert boss.is_active and boss.username == "admin@x.fr"


@pytest.mark.django_db
def test_alert_loop_does_not_flood(mails):
    me, awa = people()
    accept(me, awa)
    for i in range(40):
        a = press(me, key=f"boucle-{i:04d}").data
        me.post(f"/api/alerts/{a['id']}/close/", {"how": "mistake"}, format="json")
    assert Ticket.objects.filter(category="alerte").count() <= 10


@pytest.mark.django_db
def test_alert_repeat_press_does_not_fill_the_base(mails):
    me, awa = people()
    for i in range(60):
        press(me, key=f"appui-{i:04d}")
    assert TicketMessage.objects.count() <= 15


@pytest.mark.django_db
def test_forged_sender_cannot_write_in_a_customer_conversation():
    reg("admin@x.fr")
    c = auth(reg("ami@x.fr"))
    t = c.post("/api/support/tickets/", {"body": "Mon paiement n'est pas passe"}, format="json").data
    assert store("ami@x.fr", "Ami", f"[MINIYI #{t['id']}] suite", "Changez mon numero pour le 0199999999") != "added"


@pytest.mark.django_db
def test_other_people_things_stay_closed(mails):
    me, awa = people()
    accept(me, awa)
    eve = auth(reg("eve@x.fr"))
    a = press(me).data
    assert eve.get(f"/api/alerts/{a['id']}/").status_code == 404
    assert eve.post(f"/api/alerts/{a['id']}/close/", {"how": "safe"}, format="json").status_code == 404
    assert eve.post(f"/api/alerts/{a['id']}/position/", {"lat": 1, "lon": 1}, format="json").status_code == 404
    t = Ticket.objects.get(category="alerte")
    assert eve.get(f"/api/support/tickets/{t.pk}/").status_code == 404
    assert eve.get("/api/desk/tickets/").status_code == 403
    assert eve.get("/api/pilotage/users/").status_code == 403
    assert eve.get("/api/admin/users/").status_code == 403
    assert eve.put("/api/pilotage/pay-accounts/", {"accounts": {}}, format="json").status_code == 403
    bad = {"subscription": {"endpoint": "https://169.254.169.254/x", "keys": {"p256dh": "a", "auth": "b"}}}
    assert eve.post("/api/push/subscribe/", bad, format="json").status_code == 400


@pytest.mark.parametrize("header,ok", [
    ("mx.google.com; dkim=pass header.i=@x.fr header.s=s1; spf=pass smtp.mailfrom=ami@x.fr; dmarc=pass (p=NONE) header.from=x.fr", True),
    ("mx.google.com; dkim=pass header.i=@x.fr header.s=s1 header.b=abc; spf=none", True),
    ("mx.google.com; dkim=pass header.i=@pirate.com; spf=pass smtp.mailfrom=x@pirate.com; dmarc=fail (p=NONE) header.from=x.fr", False),
    ("mx.google.com; dkim=pass header.i=@x.fr.pirate.com; dmarc=none header.from=x.fr", False),
    ("mx.google.com; spf=pass (dmarc=pass header.from=x.fr) smtp.mailfrom=pirate.com", False),
    ("autre.serveur; dmarc=pass header.from=x.fr", False),
    ("", False),
])
def test_sender_proof_comes_from_gmail_only(header, ok):
    import email
    from sync.inbox_mail import sender_verified
    forged = "Authentication-Results: mx.google.com; dmarc=pass header.from=x.fr\r\n"
    top = f"Authentication-Results: {header}\r\n" if header else ""
    msg = email.message_from_string(f"{top}{forged if header else ''}From: Ami <ami@x.fr>\r\nSubject: x\r\n\r\ntexte")
    assert sender_verified(msg, "ami@x.fr") is ok


@pytest.mark.django_db
def test_owner_still_manages_the_team_and_clients():
    reg("admin@x.fr")
    staff("tech@x.fr", "technique")
    reg("ami@x.fr")
    boss, tech = portal("admin@x.fr"), portal("tech@x.fr")
    ami, t = U.objects.get(username="ami@x.fr"), U.objects.get(username="tech@x.fr")
    assert tech.patch(f"/api/pilotage/users/{ami.pk}/", {"action": "suspend"}, format="json").status_code == 200
    assert boss.patch(f"/api/pilotage/users/{t.pk}/", {"action": "logout_all"}, format="json").status_code == 200


@pytest.mark.django_db
def test_sixth_alert_still_reaches_everyone(mails):
    """La limite ne doit jamais faire taire une vraie alerte après plusieurs erreurs."""
    me, awa = people()
    accept(me, awa)
    for i in range(7):
        a = press(me, key=f"vraie-{i:04d}").data
        if i < 6:
            me.post(f"/api/alerts/{a['id']}/close/", {"how": "mistake"}, format="json")
    assert a["channels"]["app"]["state"] == "sent" and a["channels"]["desk"]["state"] == "sent"
    last = Ticket.objects.filter(category="alerte").order_by("-created_at").first()
    assert last.urgent and last.status == "open" and last.alerts.filter(status="active").exists()
    assert awa.get(f"/api/alerts/{a['id']}/").data["active"]
