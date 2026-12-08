"""Service client MINIYI : demandes avec vocal et fichiers, site de l'équipe séparé de l'administration."""
import io

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from sync.models import Notice
from sync.platform_models import AdminMembership, AdminRole, Ticket, TicketFile
from sync.platform_ops import ensure_catalog, totp_now
from tests.test_platform import PWD, _admin_bootstrap, auth, portal, reg  # noqa: F401

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
WEBM = b"\x1a\x45\xdf\xa3" + b"\x00" * 200
EXE = b"MZ\x90\x00" + b"\x00" * 64


def staff(email, role):
    from django.contrib.auth import get_user_model
    assert reg(email).status_code == 201
    ensure_catalog()
    u = get_user_model().objects.get(username=email)
    AdminMembership.objects.create(user=u, role=AdminRole.objects.get(code=role), active=True)
    return u


def desk(email):
    c = APIClient()
    r = c.post("/api/desk/login/", {"username": email, "password": PWD, "enroll_key": "cle-test"}, format="json")
    assert r.status_code == 200, r.data
    assert r.data.get("enrollment")
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
    done = c.post("/api/pilotage/mfa/confirm/", {"code": totp_now(r.data["secret"])}, format="json")
    assert done.status_code == 200, done.data
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {done.data['access']}", HTTP_X_FINPILOT_MFA=done.data["token"])
    return c


def upload(name, data, ctype):
    return SimpleUploadedFile(name, data, content_type=ctype)


@pytest.mark.django_db
def test_request_with_voice_and_photo_then_agent_reply():
    assert reg("admin@x.fr").status_code == 201
    client = auth(reg("awa@x.fr"))
    staff("agent@x.fr", "agent")

    # Demande : un vocal (fon ou français) et une capture, sans texte.
    r = client.post("/api/support/tickets/", {"category": "paiement", "voice": upload("vocal.webm", WEBM, "audio/webm"), "voice_ms": "4200",
                                              "files": [upload("capture.png", PNG, "image/png")]}, format="multipart")
    assert r.status_code == 201, r.data
    tid = r.data["id"]
    assert r.data["subject"] == "Message vocal" and r.data["status"] == "open"
    kinds = sorted(f["kind"] for f in r.data["messages"][0]["files"])
    assert kinds == ["audio", "image"]
    voice = next(f for f in r.data["messages"][0]["files"] if f["kind"] == "audio")
    assert voice["duration_ms"] == 4200

    # Un faux fichier (programme renommé en image) est refusé.
    bad = client.post("/api/support/tickets/", {"body": "Voici le fichier", "files": [upload("photo.png", EXE, "image/png")]}, format="multipart")
    assert bad.status_code == 400

    agent = desk("agent@x.fr")
    box = agent.get("/api/desk/tickets/")
    assert box.status_code == 200 and box.data["counts"]["open"] == 1 and box.data["tickets"][0]["preview"] == "Message vocal"
    detail = agent.get(f"/api/desk/tickets/{tid}/")
    assert detail.data["customer"]["email"] == "awa@x.fr" and "vault" not in str(detail.data["customer"]).lower()

    # L'équipe écoute le vocal.
    f = agent.get(f"/api/support/files/{voice['id']}/")
    assert f.status_code == 200 and f["Content-Type"] == "audio/webm" and f.content == WEBM and f["X-Content-Type-Options"] == "nosniff"

    # Note interne : invisible du client. Réponse vocale : visible, la demande passe « en attente de réponse ».
    agent.post(f"/api/desk/tickets/{tid}/", {"body": "Vérifier chez MTN", "internal": "1"}, format="multipart")
    rep = agent.post(f"/api/desk/tickets/{tid}/", {"voice": upload("reponse.webm", WEBM, "audio/webm")}, format="multipart")
    assert rep.status_code == 200 and rep.data["status"] == "waiting" and rep.data["assignee"]["email"] == "agent@x.fr"
    assert rep.data["first_response_at"]

    mine = client.get("/api/support/tickets/")
    assert mine.data["unread"] == 1
    seen = client.get(f"/api/support/tickets/{tid}/")
    bodies = [m["body"] for m in seen.data["messages"]]
    assert "Vérifier chez MTN" not in bodies
    assert seen.data["messages"][-1]["from"] == "agent" and seen.data["messages"][-1]["kind"] == "voice"
    assert client.get("/api/support/tickets/").data["unread"] == 0
    assert Notice.objects.filter(user__username="awa@x.fr", path="/aide").exists()

    # Le client répond à une demande résolue : elle revient dans la boîte.
    agent.patch(f"/api/desk/tickets/{tid}/", {"status": "resolved"}, format="json")
    back = client.post(f"/api/support/tickets/{tid}/", {"body": "Toujours bloqué"}, format="multipart")
    assert back.data["status"] == "progress"
    assert Ticket.objects.get(pk=tid).resolved_at is None


@pytest.mark.django_db
def test_files_are_private():
    assert reg("admin@x.fr").status_code == 201
    a = auth(reg("a@x.fr"))
    b = auth(reg("b@x.fr"))
    r = a.post("/api/support/tickets/", {"body": "Mon reçu", "files": [upload("recu.png", PNG, "image/png")]}, format="multipart")
    fid = r.data["messages"][0]["files"][0]["id"]
    assert a.get(f"/api/support/files/{fid}/").status_code == 200
    assert b.get(f"/api/support/files/{fid}/").status_code == 404
    assert b.get(f"/api/support/tickets/{r.data['id']}/").status_code == 404


@pytest.mark.django_db
def test_three_separate_spaces():
    assert reg("admin@x.fr").status_code == 201
    staff("agent@x.fr", "agent")
    customer = auth(reg("client@x.fr"))
    admin = portal("admin@x.fr")

    # Un agent n'entre pas dans l'administration.
    r = APIClient().post("/api/pilotage/login/", {"username": "agent@x.fr", "password": PWD, "enroll_key": "cle-test"}, format="json")
    assert r.status_code == 401
    # Le jeton de l'application et celui de l'administration n'ouvrent pas le service client.
    assert customer.get("/api/desk/tickets/").status_code == 403
    assert admin.get("/api/desk/tickets/").status_code == 403
    # Le jeton du service client n'ouvre pas l'administration.
    agent = desk("agent@x.fr")
    assert agent.get("/api/pilotage/dashboard/").status_code == 403
    # Un administrateur (hors super) n'a pas les conversations.
    ensure_catalog()
    assert not any(p.startswith("desk.") for p in AdminRole.objects.get(code="admin").permissions)
    # Mais il voit les chiffres du service client.
    s = admin.get("/api/pilotage/desk-stats/")
    assert s.status_code == 200 and "first_response_minutes" in s.data


@pytest.mark.django_db
def test_only_the_lead_assigns_to_someone_else():
    assert reg("admin@x.fr").status_code == 201
    staff("agent@x.fr", "agent")
    other = staff("other@x.fr", "agent")
    staff("lead@x.fr", "desk_lead")
    c = auth(reg("c@x.fr"))
    tid = c.post("/api/support/tickets/", {"body": "Aidez-moi svp"}, format="multipart").data["id"]
    agent, lead = desk("agent@x.fr"), desk("lead@x.fr")
    assert agent.patch(f"/api/desk/tickets/{tid}/", {"assignee": other.pk}, format="json").status_code == 403
    me = agent.get("/api/desk/me/").data["id"]
    ok = agent.patch(f"/api/desk/tickets/{tid}/", {"assignee": me, "urgent": True}, format="json")
    assert ok.status_code == 200 and ok.data["urgent"] and ok.data["status"] == "progress"
    assert lead.patch(f"/api/desk/tickets/{tid}/", {"assignee": other.pk}, format="json").status_code == 200
    events = [m["body"] for m in lead.get(f"/api/desk/tickets/{tid}/").data["messages"] if m["kind"] == "event"]
    assert "Marquée urgente" in events and "Confiée à other@x.fr" in events
    # Réponses rapides : le responsable les écrit, l'agent les lit.
    assert agent.post("/api/desk/quick/", {"title": "Bonjour", "body": "Bonjour, merci pour ton message."}, format="json").status_code == 403
    assert lead.post("/api/desk/quick/", {"title": "Bonjour", "body": "Bonjour, merci pour ton message."}, format="json").status_code == 200
    assert agent.get("/api/desk/quick/").data["replies"][0]["title"] == "Bonjour"
    assert TicketFile.objects.count() == 0
    _ = io


@pytest.mark.django_db
def test_session_refusals_tell_the_interface_what_to_do():
    """Un jeton valable mais d'un autre espace (application, service client) ne doit pas laisser un écran « connecté »
    vide : le serveur répond code « session » et l'interface revient à la connexion. Le code manquant : code « mfa »."""
    reg("admin@x.fr")
    admin = portal("admin@x.fr")
    assert admin.get("/api/pilotage/me/").status_code == 200
    # Jeton de l'application sur l'administration
    app = auth(reg("ami@x.fr"))
    r = app.get("/api/pilotage/dashboard/")
    assert r.status_code == 403 and r.data["code"] == "session"
    r = app.get("/api/admin/invites/")
    assert r.status_code == 403 and r.data["code"] == "session"
    # Jeton du service client sur l'administration, et l'inverse
    staff("chef@x.fr", "desk_lead")
    agent = desk("chef@x.fr")
    r = agent.get("/api/pilotage/dashboard/")
    assert r.status_code == 403 and r.data["code"] == "session"
    r = admin.get("/api/desk/me/")
    assert r.status_code == 403 and r.data["code"] == "session"
    # Code de double vérification absent : on le redemande, la session reste
    bare = APIClient()
    bare.credentials(HTTP_AUTHORIZATION=f"Bearer {admin.access}")
    r = bare.get("/api/pilotage/me/")
    assert r.status_code == 403 and r.data["code"] == "mfa"
    # Mauvais code à la connexion : simple refus, sans ouvrir de session
    login = APIClient().post("/api/pilotage/login/", {"username": "admin@x.fr", "password": PWD, "code": "000000"}, format="json")
    assert login.status_code == 401 and "access" not in login.data


@pytest.mark.django_db
def test_team_member_testing_with_own_account_keeps_sides():
    """Un membre de l'équipe qui écrit depuis son propre compte FinPilot puis répond depuis MINIYI : sa réponse est
    bien du côté équipe (à droite dans MINIYI, à gauche dans l'application)."""
    from django.contrib.auth import get_user_model
    r = reg("chef@x.fr")
    app = auth(r)
    ensure_catalog()
    u = get_user_model().objects.get(username="chef@x.fr")
    AdminMembership.objects.create(user=u, role=AdminRole.objects.get(code="desk_lead"), active=True)
    t = app.post("/api/support/tickets/", {"category": "payment", "body": "Mon paiement ne passe pas."}, format="multipart")
    assert t.status_code == 201, t.data
    tid = t.data["id"]
    team = desk("chef@x.fr")
    rep = team.post(f"/api/desk/tickets/{tid}/", {"body": "Bien reçu, on regarde."}, format="multipart")
    assert rep.status_code == 200, rep.data
    sides = [(m["from"], m["body"]) for m in rep.data["messages"] if m["kind"] != "event"]
    assert sides == [("user", "Mon paiement ne passe pas."), ("agent", "Bien reçu, on regarde.")]
    mine = app.get(f"/api/support/tickets/{tid}/").data["messages"]
    assert [m["from"] for m in mine] == ["user", "agent"]
    assert rep.data["customer"]["name"] == "chef@x.fr"
