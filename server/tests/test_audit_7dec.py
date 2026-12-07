"""Audit de sécurité du 7 décembre 2026 : chaque test rejoue une attaque sur une base locale de test."""
import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from sync.platform_models import AdminMembership, AdminRole, OutboundMessage, Plan, PromoCode, Subscription, VerifyCode

from .test_platform import PWD, _admin_bootstrap, auth, portal, reg  # noqa: F401 (fixture réutilisée)

User = get_user_model()


def staff_with_role(email, role):
    """Un membre de l'équipe avec un rôle limité, connecté au portail (double authentification faite)."""
    r = reg(email)
    assert r.status_code == 201
    u = User.objects.get(username=email)
    u.is_staff = True
    u.save()
    AdminMembership.objects.create(user=u, role=AdminRole.objects.get(code=role), active=True)
    return portal(email)


@pytest.mark.django_db
def test_limited_staff_cannot_use_old_admin_routes():
    """Un agent du support ne doit ni supprimer un compte, ni donner les droits d'admin, ni obtenir un code de réinitialisation."""
    reg("admin@x.fr")
    portal("admin@x.fr")
    victim = reg("victime@x.fr")
    assert victim.status_code == 201
    vid = User.objects.get(username="victime@x.fr").pk
    super_id = User.objects.get(username="admin@x.fr").pk
    support = staff_with_role("agent@x.fr", "support")
    assert support.get("/api/admin/users/").status_code == 200  # voir la liste fait partie de son rôle
    assert support.post(f"/api/admin/users/{super_id}/reset-code/").status_code == 403
    assert support.patch(f"/api/admin/users/{vid}/", {"is_staff": True}, format="json").status_code == 403
    assert support.delete(f"/api/admin/users/{super_id}/").status_code == 403
    assert support.put("/api/admin/mail/", {"from_email": "x@evil.fr"}, format="json").status_code == 403
    assert support.post("/api/admin/invites/", {}, format="json").status_code == 403
    assert User.objects.filter(pk=super_id).exists()
    assert not User.objects.get(pk=vid).is_staff


@pytest.mark.django_db
def test_old_admin_routes_need_mfa_header():
    """Le jeton du portail seul (sans la preuve de double authentification) ne suffit pas."""
    reg("admin@x.fr")
    c = portal("admin@x.fr")
    bare = APIClient()
    bare.credentials(HTTP_AUTHORIZATION=f"Bearer {c.access}")
    assert bare.get("/api/admin/users/").status_code == 403
    assert c.get("/api/admin/users/").status_code == 200


@pytest.mark.django_db
def test_promo_code_uses_are_counted_and_free_promo_is_not_forever():
    reg("admin@x.fr")
    portal("admin@x.fr")
    from sync.platform_ops import ensure_catalog
    ensure_catalog()
    PromoCode.objects.create(code="CADEAU", percent=100, max_uses=1, active=True)
    a = auth(reg("a@x.fr"))
    b = auth(reg("b@x.fr"))
    first = a.post("/api/billing/subscribe/", {"plan": "pro", "cycle": "monthly", "country": "BJ", "promo": "CADEAU"}, format="json")
    assert first.status_code == 201, first.data
    sub = Subscription.objects.filter(user__username="a@x.fr").exclude(status="cancelled").order_by("-id").first()
    assert sub.plan.code == "pro" and sub.current_period_end is not None  # une période, pas « pour toujours »
    second = b.post("/api/billing/subscribe/", {"plan": "pro", "cycle": "monthly", "country": "BJ", "promo": "CADEAU"}, format="json")
    assert second.status_code == 400  # code épuisé
    assert PromoCode.objects.get(code="CADEAU").uses == 1


@pytest.mark.django_db
def test_sms_reset_codes_are_capped_per_number():
    """Un inconnu ne peut pas faire partir des dizaines de SMS (payants) vers le numéro de quelqu'un."""
    from django.utils import timezone
    from sync.platform_ops import profile_of
    reg("+22901971234560")
    u = User.objects.get(username="+22901971234560")
    prof = profile_of(u)
    prof.phone, prof.phone_verified_at = "+22901971234560", timezone.now()
    prof.save()
    for i in range(30):
        from django.core.cache import cache
        cache.clear()  # contourne la limite par adresse IP, comme un attaquant qui change d'adresse
        APIClient().post("/api/auth/password-reset/", {"email": "+22901971234560", "channel": "sms"}, format="json")
    sent = OutboundMessage.objects.filter(user=u, channel="sms").count()
    assert sent <= 8, sent


@pytest.mark.django_db
def test_pin_reset_codes_are_capped():
    from django.utils import timezone
    from sync.platform_ops import profile_of
    r = reg("pin@x.fr")
    c = auth(r)
    prof = profile_of(User.objects.get(username="pin@x.fr"))
    prof.email_verified_at = timezone.now()
    prof.save()
    codes = [c.post("/api/auth/pin-reset/", {"channel": "email"}, format="json").status_code for _ in range(12)]
    assert 429 in codes
    assert VerifyCode.objects.filter(purpose="pin").count() <= 5


@pytest.mark.django_db
def test_password_proof_cannot_be_guessed_with_a_stolen_session():
    """Avec une session volée, on ne doit pas pouvoir essayer des milliers de mots de passe sur les routes qui le redemandent."""
    c = auth(reg("vol@x.fr"))
    codes = [c.post("/api/auth/password/", {"old_password": f"essai{i}", "new_password": "x"}, format="json").status_code for i in range(15)]
    assert 429 in codes
    # Même un bon mot de passe est refusé pendant le blocage : l'attaquant n'apprend rien.
    assert c.post("/api/sync/reset/", {"proof": PWD}, format="json").status_code == 429


@pytest.mark.django_db
def test_push_subscription_of_someone_else_is_not_taken_over():
    a = auth(reg("a@x.fr"))
    b = auth(reg("b@x.fr"))
    sub = {"endpoint": "https://fcm.googleapis.com/fcm/send/abc", "keys": {"p256dh": "k", "auth": "a"}}
    assert a.post("/api/push/subscribe/", {"subscription": sub}, format="json").status_code == 201
    stolen = {"endpoint": sub["endpoint"], "keys": {"p256dh": "autre", "auth": "autre"}}
    assert b.post("/api/push/subscribe/", {"subscription": stolen}, format="json").status_code == 409
    from sync.models import PushSubscription
    assert PushSubscription.objects.get(endpoint=sub["endpoint"]).user.username == "a@x.fr"
    # Le même navigateur (mêmes clés) qui change de compte garde ses notifications.
    assert b.post("/api/push/subscribe/", {"subscription": sub}, format="json").status_code == 201


@pytest.mark.django_db
def test_malformed_input_gives_400_not_500():
    c = auth(reg("m@x.fr"))
    assert c.put("/api/sync/keyinfo/", {"salt": "s", "wrapped": "w", "iter": "abc"}, format="json").status_code == 400
    assert c.post("/api/sync/push/", {"records": ["pas un objet"]}, format="json").status_code == 400


@pytest.mark.django_db
def test_totp_code_cannot_be_replayed():
    """Un code de double authentification déjà utilisé ne rouvre pas le portail."""
    from sync.platform_ops import open_secret, totp_now
    reg("admin@x.fr")
    portal("admin@x.fr")
    member = AdminMembership.objects.get(user__username="admin@x.fr")
    code = totp_now(open_secret(member.totp_enc), 1)  # pas encore utilisé (l'activation a pris le code courant)
    first = APIClient().post("/api/pilotage/login/", {"username": "admin@x.fr", "password": PWD, "code": code}, format="json")
    replay = APIClient().post("/api/pilotage/login/", {"username": "admin@x.fr", "password": PWD, "code": code}, format="json")
    assert first.status_code == 200
    assert replay.status_code == 401


@pytest.mark.django_db
def test_card_payment_only_in_cfa_francs():
    """FedaPay n'accepte que le franc CFA : pas de prix en centimes d'euro envoyé comme des euros."""
    from sync.platform_models import PaymentProvider
    from sync.platform_ops import ensure_catalog
    ensure_catalog()
    PaymentProvider.objects.filter(code="fedapay").update(active=True)
    c = auth(reg("fr@x.fr"))
    r = c.post("/api/billing/subscribe/", {"plan": "pro", "cycle": "monthly", "country": "FR", "method": "card"}, format="json")
    assert r.status_code == 400 and "francs CFA" in r.data["detail"]

