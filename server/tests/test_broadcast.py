import pytest
from sync.models import Notice
from sync.platform_models import OutboundMessage
from tests.test_platform import PWD, _admin_bootstrap, portal, reg  # noqa: F401


@pytest.mark.django_db
def test_broadcast_to_a_list_a_group_and_everyone():
    assert reg("admin@x.fr").status_code == 201
    for e in ("a@x.fr", "b@x.fr", "c@x.fr"):
        assert reg(e).status_code == 201
    admin = portal("admin@x.fr")

    g = admin.get("/api/pilotage/broadcast/")
    assert g.status_code == 200 and any(s["code"] == "new" for s in g.data["segments"])

    # Aperçu : tous les comptes clients, sans l'équipe.
    r = admin.post("/api/pilotage/broadcast/", {"segment": "all", "dry_run": True}, format="json")
    assert r.status_code == 200 and r.data["count"] == 3

    # Une liste choisie : seulement ces personnes reçoivent la notification.
    from django.contrib.auth import get_user_model
    ids = list(get_user_model().objects.filter(username__in=["a@x.fr", "b@x.fr"]).values_list("pk", flat=True))
    r = admin.post("/api/pilotage/broadcast/", {"user_ids": ids, "title": "Nouveauté", "body": "La cagnotte est là.", "channels": ["app"]}, format="json")
    assert r.status_code == 200 and r.data["count"] == 2
    assert Notice.objects.filter(title="Nouveauté").count() == 2
    assert not Notice.objects.filter(user__username="c@x.fr", title="Nouveauté").exists()
    assert OutboundMessage.objects.filter(kind="broadcast", channel="app").count() == 2

    # Un groupe : les inscrits de la semaine.
    r = admin.post("/api/pilotage/broadcast/", {"segment": "new", "title": "Bienvenue", "body": "Merci !", "channels": ["app"]}, format="json")
    assert r.status_code == 200 and r.data["count"] == 3
    assert admin.get("/api/pilotage/broadcast/").data["history"][0]["count"] == 3

    # Garde-fous.
    assert admin.post("/api/pilotage/broadcast/", {"segment": "all", "title": "", "body": "x"}, format="json").status_code == 400
    assert admin.post("/api/pilotage/broadcast/", {"segment": "inconnu", "title": "t", "body": "x"}, format="json").status_code == 400


@pytest.mark.django_db
def test_a_customer_cannot_broadcast():
    from rest_framework.test import APIClient
    r = reg("client@x.fr")
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
    assert c.post("/api/pilotage/broadcast/", {"segment": "all", "title": "t", "body": "x"}, format="json").status_code in (401, 403)


@pytest.mark.django_db
def test_admin_session_survives_two_refreshes_at_once():
    """Deux appels renouvellent en même temps avec le même jeton : le portail doit rester ouvert."""
    from rest_framework.test import APIClient
    assert reg("admin@x.fr").status_code == 201
    c = APIClient()
    r = c.post("/api/pilotage/login/", {"username": "admin@x.fr", "password": PWD, "enroll_key": "cle-test"}, format="json")
    from sync.platform_ops import totp_now
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
    done = c.post("/api/pilotage/mfa/confirm/", {"code": totp_now(r.data["secret"])}, format="json")
    assert done.status_code == 200
    refresh, mfa = done.data["refresh"], done.data["token"]
    first = APIClient().post("/api/auth/token/refresh/", {"refresh": refresh}, format="json")
    second = APIClient().post("/api/auth/token/refresh/", {"refresh": refresh}, format="json")  # délai de grâce
    assert first.status_code == 200 and second.status_code == 200
    for tok in (first.data["access"], second.data["access"]):
        a = APIClient()
        a.credentials(HTTP_AUTHORIZATION=f"Bearer {tok}", HTTP_X_FINPILOT_MFA=mfa)
        assert a.get("/api/pilotage/broadcast/").status_code == 200
