import pytest
from django.core import mail
from rest_framework.test import APIClient

PWD = "Un mot de passe solide 42"



@pytest.fixture(autouse=True)
def _admin_bootstrap(settings):
    settings.FINPILOT_BOOTSTRAP_ADMIN = "admin@x.fr"
    settings.FINPILOT_ADMIN_ENROLL_KEY = "cle-test"

def reg(email, invite="", c=None):
    c = c or APIClient()
    return c.post("/api/auth/register/", {"email": email, "password": PWD, "invite": invite}, format="json")


def auth(r):
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
    return c


def portal(email):
    from sync.platform_ops import totp_now
    c = APIClient()
    r = c.post("/api/pilotage/login/", {"username": email, "password": PWD, "enroll_key": "cle-test"}, format="json")
    assert r.status_code == 200, r.data
    if r.data.get("enrollment"):
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
        done = c.post("/api/pilotage/mfa/confirm/", {"code": totp_now(r.data["secret"])}, format="json")
        assert done.status_code == 200, done.data
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {done.data['access']}", HTTP_X_FINPILOT_MFA=done.data["token"])
        return c
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}", HTTP_X_FINPILOT_MFA=r.data.get("mfa", ""))
    return c


@pytest.fixture
def invite_mode(settings):
    settings.FINPILOT_REGISTRATION = "invite"


@pytest.mark.django_db
class TestRegistration:
    def test_first_user_is_admin_without_invite(self, invite_mode):
        assert APIClient().get("/api/health/").data["first_user"] is True
        r = reg("admin@x.fr")
        assert r.status_code == 201 and r.data["is_staff"] is True
        assert APIClient().get("/api/health/").data["registration"] == "invite"

    def test_invite_required_and_consumed(self, invite_mode):
        reg("admin@x.fr")
        admin = portal("admin@x.fr")
        assert reg("ami@x.fr").status_code == 400
        code = admin.post("/api/admin/invites/", {"max_uses": 1, "note": "Koffi"}, format="json").data["code"]
        assert reg("ami@x.fr", code.lower()).status_code == 201
        assert reg("autre@x.fr", code).status_code == 400  # usage unique

    def test_revoked_invite(self, invite_mode):
        reg("admin@x.fr")
        admin = portal("admin@x.fr")
        inv = admin.post("/api/admin/invites/", {"max_uses": 5}, format="json").data
        admin.delete(f"/api/admin/invites/{inv['id']}/")
        assert reg("ami@x.fr", inv["code"]).status_code == 400

    def test_closed(self, settings):
        reg("admin@x.fr")
        settings.FINPILOT_REGISTRATION = "closed"
        assert reg("ami@x.fr").status_code == 400

    def test_me(self):
        c = auth(reg("a@x.fr"))
        d = c.get("/api/auth/me/").data
        assert d["email"] == "a@x.fr" and d["quota_bytes"] > 0 and d["usage_bytes"] == 0


@pytest.mark.django_db
class TestAdmin:
    def test_non_admin_forbidden(self):
        founder = auth(reg("admin@x.fr"))
        assert founder.get("/api/admin/users/").status_code == 403
        assert founder.get("/api/pilotage/dashboard/").status_code == 403
        user = auth(reg("ami@x.fr"))
        assert user.get("/api/admin/users/").status_code == 403
        assert APIClient().post("/api/pilotage/login/", {"username": "ami@x.fr", "password": PWD}, format="json").status_code == 401

    def test_list_disable_and_cannot_read_data(self):
        reg("admin@x.fr")
        admin = portal("admin@x.fr")
        r = reg("ami@x.fr")
        ami = auth(r)
        ami.post("/api/sync/push/", {"records": [{"table": "txs", "key": "1", "updated_at": 1, "payload": "chiffré"}]}, format="json")
        users = admin.get("/api/admin/users/").data["users"]
        row = next(u for u in users if u["email"] == "ami@x.fr")
        assert row["records"] == 1 and "payload" not in str(users)
        uid = row["id"]
        assert admin.patch(f"/api/admin/users/{uid}/", {"is_active": False}, format="json").status_code == 200
        assert ami.get("/api/sync/pull/").status_code == 401
        assert APIClient().post("/api/auth/token/", {"username": "ami@x.fr", "password": PWD}, format="json").status_code == 401

    def test_cannot_delete_self(self):
        reg("admin@x.fr")
        admin = portal("admin@x.fr")
        me = admin.get("/api/admin/users/").data["users"][0]
        assert admin.delete(f"/api/admin/users/{me['id']}/").status_code == 400


@pytest.mark.django_db
class TestPasswordReset:
    def test_admin_code_flow(self):
        reg("admin@x.fr")
        admin = portal("admin@x.fr")
        reg("ami@x.fr")
        uid = next(u["id"] for u in admin.get("/api/admin/users/").data["users"] if u["email"] == "ami@x.fr")
        code = admin.post(f"/api/admin/users/{uid}/reset-code/").data["code"]
        c = APIClient()
        assert c.post("/api/auth/password-reset/confirm/", {"email": "ami@x.fr", "code": "FAUX1234", "new_password": "Nouveau mot de passe 99"}, format="json").status_code == 400
        r = c.post("/api/auth/password-reset/confirm/", {"email": "ami@x.fr", "code": code, "new_password": "Nouveau mot de passe 99"}, format="json")
        assert r.status_code == 200 and "access" in r.data
        assert c.post("/api/auth/token/", {"username": "ami@x.fr", "password": "Nouveau mot de passe 99"}, format="json").status_code == 200
        # le code ne resert pas
        assert c.post("/api/auth/password-reset/confirm/", {"email": "ami@x.fr", "code": code, "new_password": "Encore un autre 77"}, format="json").status_code == 400

    def test_email_flow(self, settings):
        settings.EMAIL_HOST = "smtp.example"
        settings.EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
        reg("a@x.fr")
        before = len(mail.outbox)
        r = APIClient().post("/api/auth/password-reset/", {"email": "a@x.fr"}, format="json")
        resets = [m for m in mail.outbox[before:] if "est : " in m.body]
        assert r.data["email_enabled"] is True and len(resets) == 1
        assert resets[0].to == ["a@x.fr"]
        code = resets[0].body.split("est : ")[1][:8]
        assert APIClient().post("/api/auth/password-reset/confirm/", {"email": "a@x.fr", "code": code, "new_password": "Nouveau mot de passe 99"}, format="json").status_code == 200

    def test_unknown_email_same_answer(self, settings):
        settings.EMAIL_HOST = "smtp.example"
        r = APIClient().post("/api/auth/password-reset/", {"email": "inconnu@x.fr"}, format="json")
        assert r.status_code == 200

    def test_each_person_receives_their_own_code(self, settings):
        settings.EMAIL_HOST = "smtp.example"
        settings.EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
        reg("un@x.fr")
        reg("deux@x.fr")
        APIClient().post("/api/auth/password-reset/", {"email": "deux@x.fr"}, format="json")
        APIClient().post("/api/auth/password-reset/", {"email": "un@x.fr"}, format="json")
        resets = [m for m in mail.outbox if "est : " in m.body]
        assert [m.to for m in resets] == [["deux@x.fr"], ["un@x.fr"]]

    def test_mailbox_turns_mail_on_for_the_app(self, settings):
        settings.EMAIL_HOST = ""
        settings.BREVO_API_KEY = ""
        reg("admin@x.fr")
        admin = portal("admin@x.fr")
        assert admin.get("/api/admin/mail/").data["enabled"] is False
        r = admin.put("/api/admin/mail/", {"from_email": "bonjour@example.com", "api_key": "re_secret"}, format="json")
        assert r.status_code == 200 and r.data["enabled"] is True and r.data["key_set"] is True and "secret" not in str(r.data)
        assert admin.put("/api/admin/mail/", {"from_email": "bonjour@example.com", "api_key": "pas-une-cle"}, format="json").status_code == 400


@pytest.mark.django_db
def test_quota(settings):
    settings.FINPILOT_QUOTA_MB = 1
    c = auth(reg("a@x.fr"))
    big = "x" * 700_000
    assert c.post("/api/sync/push/", {"records": [{"table": "docs", "key": "1", "updated_at": 1, "payload": big}]}, format="json").status_code == 200
    r = c.post("/api/sync/push/", {"records": [{"table": "docs", "key": "2", "updated_at": 1, "payload": big}]}, format="json")
    assert r.status_code == 413
    # remplacer un document par une version plus petite reste possible
    assert c.post("/api/sync/push/", {"records": [{"table": "docs", "key": "1", "updated_at": 2, "deleted": True}]}, format="json").status_code == 200
    assert c.get("/api/auth/me/").data["usage_bytes"] == 0


@pytest.mark.django_db
def test_phone_login_and_derived_password():
    from sync.identity import auth_secret
    c = APIClient()
    secret = auth_secret("Cotonou2026", "+2290197123456")
    r = c.post("/api/auth/register/", {"email": "01 97 12 34 56", "password": secret}, format="json")
    assert r.status_code == 201, r.data
    from django.contrib.auth import get_user_model
    u = get_user_model().objects.get(username="+2290197123456")
    assert u.email == "" and u.profile.phone == "+2290197123456"
    r = c.post("/api/auth/token/", {"username": "0197123456", "password": secret}, format="json")
    assert r.status_code == 200, r.data
    assert c.post("/api/auth/register/", {"email": "+229 01 97 12 34 56", "password": secret}, format="json").status_code == 400
    assert c.post("/api/auth/register/", {"email": "pas un numéro", "password": secret}, format="json").status_code == 400


@pytest.mark.django_db
def test_raw_password_only_for_old_accounts():
    """Un compte récent ne demande jamais le mot de passe tel quel ; un ancien compte, si, une fois."""
    from django.contrib.auth import get_user_model
    from sync.identity import auth_secret
    from sync.models import LegacyPassword
    c = APIClient()
    secret = auth_secret("Cotonou2026", "+2290197000001")
    assert c.post("/api/auth/register/", {"email": "0197000001", "password": secret}, format="json").status_code == 201
    r = c.post("/api/auth/token/", {"username": "0197000001", "password": "faux"}, format="json")
    assert r.status_code == 401 and not r.data.get("legacy")
    assert r.data["detail"] == "Numéro (ou e-mail) ou mot de passe incorrect."  # jamais le message anglais de simplejwt
    old = get_user_model().objects.create_user(username="ancien@x.fr", email="ancien@x.fr", password="Ancien mot 2025")
    LegacyPassword.objects.create(user=old)
    r = c.post("/api/auth/token/", {"username": "ancien@x.fr", "password": auth_secret("Ancien mot 2025", "ancien@x.fr")}, format="json")
    assert r.status_code == 401 and r.data["legacy"] is True
    tok = c.post("/api/auth/token/", {"username": "ancien@x.fr", "password": "Ancien mot 2025"}, format="json").data["access"]
    c.credentials(HTTP_AUTHORIZATION="Bearer " + tok)
    new = auth_secret("Ancien mot 2025", "ancien@x.fr")
    assert c.post("/api/auth/password/", {"old_password": "Ancien mot 2025", "new_password": new}, format="json").status_code == 200
    assert not LegacyPassword.objects.filter(user=old).exists()


@pytest.mark.django_db
def test_replacing_key_or_wiping_needs_password():
    c = APIClient()
    tok = c.post("/api/auth/register/", {"email": "cle@x.fr", "password": "Mot de passe 2026"}, format="json").data["access"]
    c.credentials(HTTP_AUTHORIZATION="Bearer " + tok)
    body = {"salt": "c2Fs", "wrapped": "d3JhcA==", "iter": 600000}
    assert c.put("/api/sync/keyinfo/", body, format="json").status_code == 200
    assert c.put("/api/sync/keyinfo/", {**body, "replace": True}, format="json").status_code == 403
    assert c.put("/api/sync/keyinfo/", {**body, "replace": True, "proof": "Mot de passe 2026"}, format="json").status_code == 200
    assert c.post("/api/sync/reset/", {"forget_key": True}, format="json").status_code == 403
    assert c.post("/api/sync/reset/", {"forget_key": True, "proof": "Mot de passe 2026"}, format="json").status_code == 200


def test_client_ip_ignores_forged_forwarded_for(settings, rf):
    from sync.platform_ops import client_ip
    settings.REST_FRAMEWORK = {**settings.REST_FRAMEWORK, "NUM_PROXIES": 2}
    req = rf.get("/", HTTP_X_FORWARDED_FOR="6.6.6.6, 41.85.1.2, 104.22.17.40", REMOTE_ADDR="10.0.0.1")
    assert client_ip(req) == "41.85.1.2"
    settings.REST_FRAMEWORK = {**settings.REST_FRAMEWORK, "NUM_PROXIES": 0}
    assert client_ip(req) == "10.0.0.1"


@pytest.mark.django_db
def test_stranger_cannot_lock_owner_out():
    """Un pirate qui tape de faux mots de passe depuis son adresse ne bloque pas le vrai propriétaire."""
    c = APIClient()
    assert c.post("/api/auth/register/", {"email": "proprio@x.bj", "password": PWD}, format="json", REMOTE_ADDR="41.0.0.1").status_code == 201
    for _ in range(12):
        c.post("/api/auth/token/", {"username": "proprio@x.bj", "password": "faux"}, format="json", REMOTE_ADDR="66.6.6.6")
    from django.core.cache import cache
    cache.clear()  # limite par adresse (10 par minute) remise à zéro, on teste le verrouillage du compte
    assert c.post("/api/auth/token/", {"username": "proprio@x.bj", "password": PWD}, format="json", REMOTE_ADDR="66.6.6.6").status_code == 429
    assert c.post("/api/auth/token/", {"username": "proprio@x.bj", "password": PWD}, format="json", REMOTE_ADDR="41.0.0.1").status_code == 200


@pytest.mark.django_db
def test_stolen_access_token_dies_with_password_change():
    c = APIClient()
    acc = c.post("/api/auth/register/", {"email": "jeton@x.bj", "password": PWD}, format="json").data["access"]
    thief = APIClient()
    thief.credentials(HTTP_AUTHORIZATION="Bearer " + acc)
    assert thief.get("/api/sync/pull/").status_code == 200
    c.credentials(HTTP_AUTHORIZATION="Bearer " + acc)
    import time
    time.sleep(1.1)
    assert c.post("/api/auth/password/", {"old_password": PWD, "new_password": PWD + " neuf"}, format="json").status_code == 200
    assert thief.get("/api/sync/pull/").status_code == 401
    fresh = APIClient().post("/api/auth/token/", {"username": "jeton@x.bj", "password": PWD + " neuf"}, format="json").data["access"]
    c.credentials(HTTP_AUTHORIZATION="Bearer " + fresh)
    assert c.get("/api/sync/pull/").status_code == 200


@pytest.mark.django_db
def test_bad_email_and_push_endpoint_refused():
    c = APIClient()
    assert c.post("/api/auth/register/", {"email": "<script>x</script>@x.bj", "password": PWD}, format="json").status_code == 400
    acc = c.post("/api/auth/register/", {"email": "push@x.bj", "password": PWD}, format="json").data["access"]
    c.credentials(HTTP_AUTHORIZATION="Bearer " + acc)
    keys = {"p256dh": "k", "auth": "a"}
    for bad in ("https://169.254.169.254/latest/", "https://fcm.googleapis.com.evil.com/x", "http://fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x"):
        assert c.post("/api/push/subscribe/", {"subscription": {"endpoint": bad, "keys": keys}}, format="json").status_code == 400, bad
    assert c.post("/api/push/subscribe/", {"subscription": {"endpoint": "https://fcm.googleapis.com/fcm/send/abc", "keys": keys}}, format="json").status_code == 201
    assert c.post("/api/payments/declare/", {"amount": -5000, "kind": "subscription"}, format="json").status_code == 400
    assert c.post("/api/payments/declare/", {"amount": 10 ** 15, "kind": "subscription"}, format="json").status_code == 400


@pytest.mark.django_db
def test_mass_signup_is_capped(settings):
    settings.FINPILOT_SIGNUPS_PER_IP_DAY = 3
    settings.FINPILOT_SIGNUPS_PER_HOUR = 5
    from django.core.cache import cache
    c = APIClient()
    assert c.post("/api/auth/register/", {"email": "premier@x.bj", "password": PWD}, format="json").status_code == 201
    codes = []
    for i in range(4):
        cache.clear()
        codes.append(c.post("/api/auth/register/", {"email": f"bot{i}@x.bj", "password": PWD}, format="json", REMOTE_ADDR="66.6.6.6").status_code)
    assert codes == [201, 201, 201, 429]
    for i in range(3):
        cache.clear()
        codes.append(c.post("/api/auth/register/", {"email": f"autre{i}@x.bj", "password": PWD}, format="json", REMOTE_ADDR=f"41.0.0.{i}").status_code)
    assert codes[4:] == [201, 429, 429]  # plafond de 5 par heure pour toute la plateforme (premier + 3 + 1)
