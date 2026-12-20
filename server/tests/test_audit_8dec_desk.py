"""Audit du 8 décembre (service client MINIYI, campagnes, comptes de l'équipe) : chaque attaque essayée sur une copie locale."""
from datetime import timedelta

import pytest
from django.core import signing
from django.utils import timezone
from rest_framework.test import APIClient

from sync.platform_models import AdminMembership, Ticket
from sync.platform_ops import totp_now
from tests.test_desk import EXE, PNG, desk, staff, upload
from tests.test_platform import PWD, _admin_bootstrap, auth, portal, reg  # noqa: F401


@pytest.mark.django_db
def test_oversized_request_refused_before_reading():
    a = auth(reg("a@x.fr"))
    r = a.generic("POST", "/api/support/tickets/", b"x", content_type="multipart/form-data; boundary=zz", CONTENT_LENGTH=str(500 * 1024 * 1024))
    assert r.status_code == 413
    bad = a.generic("POST", "/api/support/tickets/", b"x", content_type="application/json", CONTENT_LENGTH="beaucoup")
    assert bad.status_code == 400


@pytest.mark.django_db
def test_customer_search_cannot_list_customers():
    assert reg("admin@x.fr").status_code == 201
    reg("awa@x.fr")
    reg("01 97 11 22 33")
    staff("agent@x.fr", "agent")
    agent = desk("agent@x.fr")
    for q in ("awa", "awa@", "@x.fr", "x.fr", "a", "1122", "97 11"):
        assert agent.get(f"/api/desk/customers/?q={q}").data["customers"] == [], q
    assert [c["email"] for c in agent.get("/api/desk/customers/?q=AWA@x.fr").data["customers"]] == ["awa@x.fr"]
    phone = agent.get("/api/desk/customers/?q=97112233").data["customers"]
    assert len(phone) == 1 and phone[0]["phone"].startswith("••••")
    # Chaque recherche est notée au journal.
    from sync.platform_models import AuditLog
    assert AuditLog.objects.filter(action="desk.search").count() == 2
    # Un client (jeton de l'application) ne cherche pas dans les clients.
    assert auth(reg("b@x.fr")).get("/api/desk/customers/?q=awa@x.fr").status_code == 403


@pytest.mark.django_db
def test_agent_cannot_spam_customers(monkeypatch):
    import sync.offers as offers
    monkeypatch.setattr(offers, "NEW_PER_AGENT_DAY", 2)
    assert reg("admin@x.fr").status_code == 201
    staff("agent@x.fr", "agent")
    agent = desk("agent@x.fr")
    from django.contrib.auth import get_user_model
    ids = []
    for i in range(3):
        reg(f"c{i}@x.fr")
        ids.append(get_user_model().objects.get(username=f"c{i}@x.fr").pk)
    for cid in ids[:2]:
        assert agent.post("/api/desk/tickets/new/", {"customer": cid, "subject": "Bonjour", "body": "Message"}, format="multipart").status_code == 201
    r = agent.post("/api/desk/tickets/new/", {"customer": ids[2], "subject": "Bonjour", "body": "Message"}, format="multipart")
    assert r.status_code == 429
    # Un agent n'envoie pas de campagne, et n'écrit pas à un membre de l'équipe.
    assert agent.post("/api/desk/campaigns/", {"title": "Promo", "body": "x", "channels": ["app"]}, format="json").status_code == 403
    admin_id = get_user_model().objects.get(username="admin@x.fr").pk
    monkeypatch.setattr(offers, "NEW_PER_AGENT_DAY", 10)
    assert agent.post("/api/desk/tickets/new/", {"customer": admin_id, "subject": "x", "body": "y"}, format="multipart").status_code == 400


@pytest.mark.django_db
def test_customer_flood_and_upload_quota(monkeypatch):
    import sync.desk as d
    monkeypatch.setattr(d, "USER_MSGS_10MIN", 3)
    a = auth(reg("a@x.fr"))
    t = a.post("/api/support/tickets/", {"body": "Mon problème"}, format="multipart").data["id"]
    assert a.post(f"/api/support/tickets/{t}/", {"body": "relance 1"}, format="multipart").status_code == 200
    assert a.post(f"/api/support/tickets/{t}/", {"body": "relance 2"}, format="multipart").status_code == 200
    assert a.post(f"/api/support/tickets/{t}/", {"body": "relance 3"}, format="multipart").status_code == 429
    monkeypatch.setattr(d, "USER_MSGS_10MIN", 100)
    monkeypatch.setattr(d, "USER_DAY_BYTES", len(PNG) * 2)
    for _ in range(2):
        assert a.post(f"/api/support/tickets/{t}/", {"files": [upload("r.png", PNG, "image/png")]}, format="multipart").status_code == 200
    assert a.post(f"/api/support/tickets/{t}/", {"files": [upload("r.png", PNG, "image/png")]}, format="multipart").status_code == 429


@pytest.mark.django_db
def test_disguised_files_refused():
    a = auth(reg("a@x.fr"))
    html = b"<!doctype html><script>alert(1)</script>"
    svg = b'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'
    for name, data, ctype in (("p.png", html, "image/png"), ("p.svg", svg, "image/svg+xml"), ("p.png", EXE, "image/png"), ("p.pdf", html, "application/pdf")):
        r = a.post("/api/support/tickets/", {"body": "Voici", "files": [upload(name, data, ctype)]}, format="multipart")
        assert r.status_code == 400, name
    assert a.post("/api/support/tickets/", {"body": "Voici", "voice": upload("v.webm", PNG, "audio/webm")}, format="multipart").status_code == 400


@pytest.mark.django_db
def test_internal_note_files_stay_inside_the_team():
    assert reg("admin@x.fr").status_code == 201
    a = auth(reg("a@x.fr"))
    staff("agent@x.fr", "agent")
    agent = desk("agent@x.fr")
    t = a.post("/api/support/tickets/", {"body": "Aide"}, format="multipart").data["id"]
    r = agent.post(f"/api/desk/tickets/{t}/", {"body": "capture interne", "internal": "1", "files": [upload("n.png", PNG, "image/png")]}, format="multipart")
    fid = next(m for m in r.data["messages"] if m.get("internal"))["files"][0]["id"]
    assert a.get(f"/api/support/files/{fid}/").status_code == 404
    seen = a.get(f"/api/support/tickets/{t}/").data["messages"]
    assert all(not m["files"] or m["files"][0]["id"] != fid for m in seen)
    assert agent.get(f"/api/support/files/{fid}/").status_code == 200


@pytest.mark.django_db
def test_unsubscribe_link_cannot_be_forged():
    reg("a@x.fr")
    from django.contrib.auth import get_user_model
    uid = get_user_model().objects.get(username="a@x.fr").pk
    for token in ("x", signing.dumps({"u": uid, "c": "email"}), signing.dumps({"u": uid, "c": "email"}, salt="autre")):
        assert APIClient().post(f"/api/offers/stop/{token}/").status_code == 400


@pytest.mark.django_db
def test_each_staff_account_gets_its_own_activation_code(settings):
    settings.FINPILOT_ADMIN_ENROLL_KEY = "cle-test"
    assert reg("admin@x.fr").status_code == 201
    admin = portal("admin@x.fr")
    r = admin.post("/api/pilotage/staff/", {"email": "aide@x.fr", "password": PWD, "role": "agent"}, format="json")
    assert r.status_code == 201 and len(r.data["activation_code"]) == 14
    code = r.data["activation_code"]
    m = AdminMembership.objects.get(user__username="aide@x.fr")
    assert code.replace("-", "") not in m.enroll_hash  # seule l'empreinte est gardée

    # Plus de clé commune : le code du compte suffit, celui d'un autre compte non.
    settings.FINPILOT_ADMIN_ENROLL_KEY = ""
    other = admin.post("/api/pilotage/staff/", {"email": "autre@x.fr", "password": PWD, "role": "agent"}, format="json").data["activation_code"]
    assert APIClient().post("/api/desk/login/", {"username": "aide@x.fr", "password": PWD, "enroll_key": other}, format="json").status_code == 401
    c = APIClient()
    first = c.post("/api/desk/login/", {"username": "aide@x.fr", "password": PWD, "enroll_key": code.lower()}, format="json")
    assert first.status_code == 200 and first.data["enrollment"]
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {first.data['access']}")
    assert c.post("/api/pilotage/mfa/confirm/", {"code": totp_now(first.data["secret"])}, format="json").status_code == 200
    m.refresh_from_db()
    assert m.totp_enabled and not m.enroll_hash

    # Appareil perdu : l'administrateur réinitialise, un nouveau code est donné, l'ancien ne sert plus.
    reset = admin.patch(f"/api/pilotage/staff/{m.user_id}/", {"reset_mfa": True}, format="json")
    assert reset.status_code == 200 and reset.data["activation_code"] != code
    assert APIClient().post("/api/desk/login/", {"username": "aide@x.fr", "password": PWD, "enroll_key": code}, format="json").status_code == 401
    # Code expiré : refusé.
    AdminMembership.objects.filter(pk=m.pk).update(enroll_until=timezone.now() - timedelta(minutes=1))
    late = APIClient().post("/api/desk/login/", {"username": "aide@x.fr", "password": PWD, "enroll_key": reset.data["activation_code"]}, format="json")
    assert late.status_code == 401


@pytest.mark.django_db
def test_staff_code_can_be_revoked_and_access_restored(settings):
    settings.FINPILOT_ADMIN_ENROLL_KEY = "cle-test"
    assert reg("admin@x.fr").status_code == 201
    admin = portal("admin@x.fr")
    settings.FINPILOT_ADMIN_ENROLL_KEY = ""
    code = admin.post("/api/pilotage/staff/", {"email": "aide@x.fr", "password": PWD, "role": "agent"}, format="json").data["activation_code"]
    m = AdminMembership.objects.get(user__username="aide@x.fr")
    row = next(s for s in admin.get("/api/pilotage/roles/").data["staff"] if s["id"] == m.user_id)
    assert row["code_pending"] and row["code_until"]
    # Code donné à la mauvaise personne : annulé, il ne marche plus.
    assert admin.patch(f"/api/pilotage/staff/{m.user_id}/", {"revoke_code": True}, format="json").status_code == 200
    assert APIClient().post("/api/desk/login/", {"username": "aide@x.fr", "password": PWD, "enroll_key": code}, format="json").status_code == 401
    row = next(s for s in admin.get("/api/pilotage/roles/").data["staff"] if s["id"] == m.user_id)
    assert not row["code_pending"]
    # Désactivé : toujours listé, puis rétabli avec l'entrée au portail.
    assert admin.patch(f"/api/pilotage/staff/{m.user_id}/", {"active": False}, format="json").status_code == 200
    row = next(s for s in admin.get("/api/pilotage/roles/").data["staff"] if s["id"] == m.user_id)
    assert row["active"] is False
    assert admin.patch(f"/api/pilotage/staff/{m.user_id}/", {"active": True}, format="json").status_code == 200
    m.refresh_from_db()
    assert m.active and m.user.is_staff


@pytest.mark.django_db
def test_only_super_resets_a_super_account(settings):
    settings.FINPILOT_ADMIN_ENROLL_KEY = "cle-test"
    assert reg("admin@x.fr").status_code == 201
    from django.contrib.auth import get_user_model
    portal("admin@x.fr")
    boss = AdminMembership.objects.get(user__username="admin@x.fr")
    staff("chef@x.fr", "admin")
    chef = portal("chef@x.fr")
    assert chef.patch(f"/api/pilotage/staff/{boss.user_id}/", {"reset_mfa": True}, format="json").status_code == 403
    assert chef.patch(f"/api/pilotage/staff/{boss.user_id}/", {"active": False}, format="json").status_code == 403
    assert get_user_model().objects.get(username="admin@x.fr").admin_membership.active


@pytest.mark.django_db
def test_anonymous_flood_is_slowed_down(monkeypatch):
    from rest_framework.throttling import AnonRateThrottle
    monkeypatch.setattr(AnonRateThrottle, "THROTTLE_RATES", {**AnonRateThrottle.THROTTLE_RATES, "anon": "5/min"})
    codes = [APIClient().post("/api/offers/stop/x/").status_code for _ in range(7)]
    assert codes[:5] == [400] * 5 and codes[-1] == 429
