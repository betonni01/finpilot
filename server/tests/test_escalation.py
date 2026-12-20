"""Circuit service client → équipe technique → service client, outils de dépannage et clé d'envoi chiffrée."""
import pytest
from django.contrib.auth import get_user_model

from sync.platform_models import Escalation, LoginAttempt, Ticket
from tests.test_desk import desk, staff
from tests.test_platform import PWD, _admin_bootstrap, auth, portal, reg  # noqa: F401


@pytest.mark.django_db
def test_agent_escalates_admin_reports_back_to_desk():
    assert reg("admin@x.fr").status_code == 201
    client = auth(reg("awa@x.fr"))
    staff("agent@x.fr", "agent")
    agent = desk("agent@x.fr")
    tid = client.post("/api/support/tickets/", {"category": "autre", "body": "Je ne peux plus me connecter"}, format="multipart").data["id"]

    assert agent.post(f"/api/desk/tickets/{tid}/escalate/", {"kind": "compte", "summary": "court"}, format="json").status_code == 400
    r = agent.post(f"/api/desk/tickets/{tid}/escalate/", {"kind": "compte", "summary": "Bloquée par trop de tentatives, merci de débloquer."}, format="json")
    assert r.status_code == 201 and r.data["escalated"] and r.data["escalations"][0]["status"] == "open"
    assert agent.post(f"/api/desk/tickets/{tid}/escalate/", {"kind": "compte", "summary": "Encore une fois la même chose ici."}, format="json").status_code == 400
    assert [t["id"] for t in agent.get("/api/desk/tickets/?escalated=1").data["tickets"]] == [tid]
    # Un agent n'a pas accès à la liste de l'administration, ni le client.
    assert agent.get("/api/pilotage/escalations/").status_code in (401, 403)

    admin = portal("admin@x.fr")
    rows = admin.get("/api/pilotage/escalations/").data
    assert rows["counts"]["open"] == 1
    eid = rows["escalations"][0]["id"]
    assert "Je ne peux plus" not in str(rows)  # l'équipe admin ne lit pas la conversation, seulement le résumé
    assert admin.patch(f"/api/pilotage/escalations/{eid}/", {"action": "take"}, format="json").data["status"] == "doing"
    assert admin.patch(f"/api/pilotage/escalations/{eid}/", {"action": "done", "resolution": "ok"}, format="json").status_code == 400
    done = admin.patch(f"/api/pilotage/escalations/{eid}/", {"action": "done", "resolution": "Connexion débloquée, elle peut réessayer."}, format="json")
    assert done.status_code == 200 and done.data["status"] == "done"

    t = agent.get(f"/api/desk/tickets/{tid}/").data
    assert not t["escalated"] and t["last_from"] == "user"
    assert any("Compte rendu de l'équipe technique" in m.get("body", "") for m in t["messages"])
    # Le client ne voit rien de l'équipe : ni notes, ni transmission, ni compte rendu, ni aperçu dans sa liste.
    mine = client.get(f"/api/support/tickets/{tid}/").data
    leaked = ("Compte rendu", "Résumé transmis", "équipe technique", "débloquer", "Connexion débloquée", "agent@x.fr", "admin@x.fr")
    assert not any(w in str(mine) for w in leaked), mine
    listing = client.get("/api/support/tickets/").data
    assert not any(w in str(listing) for w in leaked), listing
    # La réponse de l'agent, elle, arrive bien au client.
    agent.post(f"/api/desk/tickets/{tid}/", {"body": "C'est réglé, tu peux te reconnecter."}, format="multipart")
    mine = client.get(f"/api/support/tickets/{tid}/").data
    assert [m["body"] for m in mine["messages"]][-1] == "C'est réglé, tu peux te reconnecter."
    assert not any(w in str(mine) for w in leaked)


@pytest.mark.django_db
def test_quick_tools_unlock_and_logout_all():
    assert reg("admin@x.fr").status_code == 201
    r = reg("awa@x.fr")
    admin = portal("admin@x.fr")
    u = get_user_model().objects.get(username="awa@x.fr")
    for _ in range(6):
        LoginAttempt.objects.create(email="awa@x.fr", ok=False, ip="1.2.3.4")
    res = admin.patch(f"/api/pilotage/users/{u.pk}/", {"action": "unlock_login"}, format="json")
    assert res.status_code == 200 and res.data["cleared"] == 6
    old = auth(r)
    assert old.get("/api/auth/sessions/").status_code == 200
    import time
    time.sleep(1.1)  # le contrôle se fait à la seconde près (iat du jeton)
    assert admin.patch(f"/api/pilotage/users/{u.pk}/", {"action": "logout_all"}, format="json").status_code == 200
    assert old.get("/api/auth/sessions/").status_code == 401


@pytest.mark.django_db
def test_mail_key_is_sealed_and_never_returned():
    from sync.models import Mailbox
    from sync.mailer import brevo_key
    assert reg("admin@x.fr").status_code == 201
    admin = portal("admin@x.fr")
    r = admin.put("/api/admin/mail/", {"from_email": "FINPILOT <finpilot.app@gmail.com>", "api_key": "xkeysib-secret123"}, format="json")
    assert r.status_code == 200 and "xkeysib" not in str(r.data) and r.data["key_set"]
    stored = Mailbox.objects.get(pk=1).brevo_key
    assert stored.startswith("enc:") and "secret123" not in stored
    assert brevo_key() == "xkeysib-secret123"


@pytest.mark.django_db
def test_existing_roles_get_escalation_right():
    from importlib import import_module
    from django.apps import apps
    from sync.platform_models import AdminRole
    from sync.platform_ops import ensure_catalog
    ensure_catalog()
    for code in ("admin", "technique"):
        r = AdminRole.objects.get(code=code)
        r.permissions = [p for p in r.permissions if p != "escalations.manage"]
        r.save()
    import_module("sync.migrations.0037_escalation_perms").grant(apps, None)
    assert "escalations.manage" in AdminRole.objects.get(code="admin").permissions
    tech = AdminRole.objects.get(code="technique").permissions
    assert {"escalations.manage", "users.view", "users.suspend"} <= set(tech)
