"""Comptes : inscription (ouverte, sur invitation ou fermée), profil, mot de passe oublié, administration."""
import secrets
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model, password_validation
from django.contrib.auth.hashers import check_password, make_password
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Count, F
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny

from .permissions import IsAdminPortal
from rest_framework.response import Response
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken

from .models import Invite, Mailbox, PasswordReset, SyncRecord, Vault
from .mailer import brevo_key, seal_key, explain_mail_error, mail_enabled, resend_key, send_reset_code, send_test
from .throttles import AuthThrottle

User = get_user_model()
ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # sans caractères ambigus


def _staff(request, perm):
    """Les anciennes routes /api/admin/ suivent les mêmes rôles et la même double authentification que le portail
    (sinon un agent du support pouvait supprimer un compte ou obtenir un code de réinitialisation)."""
    from .platform_views import guard
    return guard(request, perm)


def new_code(n=10):
    return "".join(secrets.choice(ALPHABET) for _ in range(n))


def quota_bytes():
    return settings.FINPILOT_QUOTA_MB * 1024 * 1024


def revoke_sessions(user):
    """Ferme toutes les sessions : les jetons de renouvellement sont bannis et les jetons d'accès déjà émis refusés aussitôt."""
    for t in OutstandingToken.objects.filter(user=user):
        BlacklistedToken.objects.get_or_create(token=t)
    from .models import Vault
    Vault.objects.update_or_create(user=user, defaults={"tokens_after": timezone.now()})


def bootstrap_login() -> str:
    from .identity import normalize_login
    raw = getattr(settings, "FINPILOT_BOOTSTRAP_ADMIN", "")
    return normalize_login(raw) if raw else ""


def registration_mode():
    if not User.objects.exists() and bootstrap_login():
        return "bootstrap"  # base vide : le compte désigné par FINPILOT_BOOTSTRAP_ADMIN devient administrateur
    return settings.FINPILOT_REGISTRATION if settings.FINPILOT_REGISTRATION in ("open", "invite", "closed") else "invite"


def register_user(email, password, invite_code=""):
    """Crée le compte ou lève ValueError avec un message lisible."""
    from .identity import is_email, is_phone, new_phone_error, normalize_login
    bad = new_phone_error(email)
    if bad:
        raise ValueError(bad)
    email = normalize_login(email)
    phone = ""
    if is_phone(email):
        phone, email_addr = email, ""
    elif is_email(email):
        email_addr = email
    else:
        raise ValueError("Numéro de téléphone ou adresse e-mail invalide.")
    with transaction.atomic():
        mode = registration_mode()
        if mode == "bootstrap" and email != bootstrap_login():
            # Un autre compte arrive en premier : inscription ordinaire, sans aucun droit d'administration.
            mode = settings.FINPILOT_REGISTRATION if settings.FINPILOT_REGISTRATION in ("open", "invite", "closed") else "invite"
        if mode == "closed":
            raise ValueError("Les inscriptions sont fermées sur ce serveur.")
        invite = None
        if mode == "invite":
            invite = Invite.objects.select_for_update().filter(code=invite_code.strip().upper()).first()
            if not invite or not invite.is_valid():
                raise ValueError("Code d'invitation invalide ou expiré. Demande un code à l'administrateur.")
        if User.objects.filter(username=email).exists():
            raise ValueError("Un compte existe déjà avec ce numéro." if phone else "Un compte existe déjà avec cette adresse.")
        user = User(username=email, email=email_addr)
        try:
            password_validation.validate_password(password, user)
        except ValidationError as e:
            raise ValueError(" ".join(e.messages))
        user.set_password(password)
        if mode == "bootstrap":
            user.is_staff = user.is_superuser = True
        user.save()
        Vault.objects.get_or_create(user=user)
        if invite:
            invite.uses += 1
            invite.save(update_fields=["uses"])
    try:
        from .platform_ops import bootstrap_user, profile_of
        bootstrap_user(user)
        if phone:
            prof = profile_of(user)
            prof.phone = phone
            prof.save(update_fields=["phone"])
    except Exception:
        pass
    return user


@api_view(["GET"])
def me(request):
    v, _ = Vault.objects.get_or_create(user=request.user)
    u = request.user
    payload = {"email": u.email, "is_staff": u.is_staff, "date_joined": u.date_joined, "usage_bytes": v.usage_bytes, "quota_bytes": quota_bytes(),
               "records": SyncRecord.objects.filter(user=u).count(), "has_key": bool(v.wrapped_key)}
    try:
        from .platform_ops import account_public
        payload["account"] = account_public(u)
    except Exception:
        payload["account"] = None
    return Response(payload)


# ------------------------------------------------------------------ mot de passe oublié
def _create_reset(user, hours=1):
    code = new_code(8)
    PasswordReset.objects.filter(user=user, used=False).update(used=True)
    PasswordReset.objects.create(user=user, code_hash=make_password(code), expires_at=timezone.now() + timedelta(hours=hours))
    return code


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([AuthThrottle])
def password_reset_request(request):
    from .identity import normalize_login
    email = normalize_login(str(request.data.get("email", "")))
    channel = "sms" if str(request.data.get("channel", "email")) == "sms" else "email"
    user = User.objects.filter(username=email, is_active=True).first()
    # Au plus 5 codes par heure pour un compte : la réponse reste la même, rien de plus ne part.
    if user and PasswordReset.objects.filter(user=user, created_at__gte=timezone.now() - timedelta(hours=1)).count() >= 5:
        user = None
    if channel == "sms":
        if user:
            from .platform_ops import notify, profile_of, sms_budget_ok
            prof = profile_of(user)
            if prof.phone_verified_at and sms_budget_ok(user):
                code = _create_reset(user)
                notify(user, "security", {"message": f"Code de réinitialisation FINPILOT : {code}. Il expire dans une heure."}, ("sms",), force=True)
        return Response({"email_enabled": True, "channel": "sms"})
    if not mail_enabled():
        return Response({"email_enabled": False})
    if user and user.email:  # compte créé avec un numéro : pas d'adresse, même réponse qu'un inconnu
        code = _create_reset(user)
        try:
            send_reset_code(user.email, code, 1)
        except OSError as e:
            return Response({"detail": explain_mail_error(e)}, status=503)
    return Response({"email_enabled": True})


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([AuthThrottle])
def password_reset_confirm(request):
    from .identity import normalize_login
    email = normalize_login(str(request.data.get("email", "")))
    code = str(request.data.get("code", "")).strip().upper()
    new = str(request.data.get("new_password", ""))
    user = User.objects.filter(username=email, is_active=True).first()
    err = Response({"detail": "Code invalide ou expiré."}, status=400)
    if not user:
        return err
    r = PasswordReset.objects.filter(user=user, used=False, expires_at__gt=timezone.now()).order_by("-created_at").first()
    # L'essai est compté AVANT la vérification, en une seule écriture : 100 essais envoyés en même temps
    # ne passent pas plus que 5 (sinon chacun lirait « 0 essai » avant que les autres soient comptés).
    if not r or not PasswordReset.objects.filter(pk=r.pk, used=False, attempts__lt=5).update(attempts=F("attempts") + 1):
        return err
    if not check_password(code, r.code_hash):
        return err
    try:
        password_validation.validate_password(new, user)
    except ValidationError as e:
        return Response({"detail": " ".join(e.messages)}, status=400)
    # Un code ne sert qu'une fois, même si deux demandes arrivent ensemble.
    if not PasswordReset.objects.filter(pk=r.pk, used=False).update(used=True):
        return err
    user.set_password(new)
    user.save()
    from .models import LegacyPassword
    LegacyPassword.objects.filter(user=user).delete()
    revoke_sessions(user)
    # Vol de carte SIM : le pirate reçoit le code par SMS. La cagnotte attend 48 h, les autres parents sont prévenus.
    from .hold import HOLD_RESET, start_hold
    start_hold(user, HOLD_RESET, "Mot de passe réinitialisé avec un code")
    refresh = RefreshToken.for_user(user)
    return Response({"access": str(refresh.access_token), "refresh": str(refresh)})


# ------------------------------------------------------------------ administration
def _user_row(u, stats):
    s = stats.get(u.id, {})
    return {"id": u.id, "email": u.email, "date_joined": u.date_joined, "last_login": u.last_login, "is_active": u.is_active, "is_staff": u.is_staff,
            "records": s.get("records", 0), "usage_bytes": s.get("usage", 0)}


@api_view(["GET"])
@permission_classes([IsAdminPortal])
def admin_users(request):
    _, deny = _staff(request, "users.view")
    if deny:
        return deny
    counts = {r["user"]: r["n"] for r in SyncRecord.objects.values("user").annotate(n=Count("id"))}
    usage = {v.user_id: v.usage_bytes for v in Vault.objects.all()}
    stats = {uid: {"records": counts.get(uid, 0), "usage": usage.get(uid, 0)} for uid in set(counts) | set(usage)}
    users = User.objects.order_by("-date_joined")
    return Response({"users": [_user_row(u, stats) for u in users], "registration": registration_mode(), "quota_bytes": quota_bytes(), "email_enabled": mail_enabled()})


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAdminPortal])
def admin_user(request, pk):
    if request.method == "DELETE":
        need = "users.delete"
    elif "is_staff" in request.data:
        need = "roles.manage"
    else:
        need = "users.suspend"
    _, deny = _staff(request, need)
    if deny:
        return deny
    u = User.objects.filter(pk=pk).first()
    if not u:
        return Response({"detail": "Introuvable."}, status=404)
    if u.pk == request.user.pk:
        return Response({"detail": "Impossible de modifier ou supprimer ton propre compte ici."}, status=400)
    if (u.is_superuser or u.is_staff) and not request.user.is_superuser:
        return Response({"detail": "Seul un super administrateur agit sur un compte de l'équipe."}, status=403)
    from .platform_ops import audit
    if request.method == "DELETE":
        audit(request, "user.delete", "user", u.pk)
        u.delete()
        return Response(status=204)
    if "is_active" in request.data:
        u.is_active = bool(request.data["is_active"])
        if not u.is_active:
            revoke_sessions(u)
    if "is_staff" in request.data:
        u.is_staff = bool(request.data["is_staff"])
        if not u.is_staff:
            from .platform_models import AdminMembership
            AdminMembership.objects.filter(user=u).update(active=False)
    u.save()
    audit(request, "user.update", "user", u.pk, after={"is_active": u.is_active, "is_staff": u.is_staff})
    return Response(_user_row(u, {}))


@api_view(["POST"])
@permission_classes([IsAdminPortal])
def admin_reset_code(request, pk):
    """Code de réinitialisation à transmettre soi-même (valable 24 h), quand aucun e-mail n'est configuré.
    Ce code ouvre le compte : réservé au super administrateur."""
    _, deny = _staff(request, "roles.manage")
    if deny:
        return deny
    u = User.objects.filter(pk=pk, is_active=True).first()
    if not u:
        return Response({"detail": "Introuvable ou désactivé."}, status=404)
    from .platform_ops import audit
    audit(request, "user.reset_code", "user", u.pk)
    code = _create_reset(u, hours=24)
    emailed = False
    if mail_enabled():
        try:
            send_reset_code(u.email, code, 24)
            emailed = True
        except OSError:
            emailed = False
    return Response({"code": code, "email": u.email, "valid_hours": 24, "emailed": emailed})


@api_view(["GET", "PUT"])
@permission_classes([IsAdminPortal])
def admin_mail(request):
    """Expéditeur unique de l'application. Les codes partent ensuite vers l'adresse de chaque compte."""
    _, deny = _staff(request, "settings.view" if request.method == "GET" else "settings.manage")
    if deny:
        return deny
    box, _ = Mailbox.objects.get_or_create(pk=1)
    if request.method == "PUT":
        email = str(request.data.get("from_email", "")).strip()
        key = str(request.data.get("api_key") or request.data.get("brevo_key") or "").strip()
        if email and "@" not in email:
            return Response({"detail": "Adresse d'expédition invalide."}, status=400)
        if key and not key.startswith(("re_", "xkeysib-")):
            return Response({"detail": "Colle une clé Brevo (xkeysib-…) ou Resend (re_…)."}, status=400)
        box.from_email = email[:200]
        if key:
            box.brevo_key = seal_key(key)
        if request.data.get("clear_key"):
            box.brevo_key = ""
        # Boîte Gmail lue par le service client (e-mails des clients de toutes les applis MINIYI).
        if "imap_user" in request.data:
            imap_user = str(request.data.get("imap_user") or "").strip().lower()[:200]
            if imap_user and not imap_user.endswith(("@gmail.com", "@googlemail.com")):
                return Response({"detail": "Pour l'instant, seule une adresse Gmail peut être lue."}, status=400)
            box.imap_user = imap_user
            if not imap_user:
                box.imap_password = ""
        pw = "".join(str(request.data.get("imap_password") or "").split())
        if pw:
            if len(pw) != 16 or not pw.isalpha():
                return Response({"detail": "Le mot de passe d'application Gmail fait 16 lettres (Google › Sécurité › Mots de passe des applications)."}, status=400)
            box.imap_password = seal_key(pw)
        box.save()
    return Response(_mail_state(box))


def _mail_state(box):
    return {
        "enabled": mail_enabled(),
        "from_email": box.from_email,
        "key_set": bool(box.brevo_key or settings.RESEND_API_KEY or settings.EMAIL_HOST),
        "via_env": bool(settings.EMAIL_HOST or settings.RESEND_API_KEY),
        "provider": "smtp" if settings.EMAIL_HOST else "brevo" if brevo_key() else "resend" if resend_key() else "",
        "imap_user": box.imap_user, "imap_set": bool(box.imap_user and box.imap_password),
        "imap_checked_at": box.imap_checked_at, "imap_error": box.imap_error,
    }


@api_view(["POST"])
@permission_classes([IsAdminPortal])
def admin_mail_poll(request):
    """« Relever maintenant » : lit tout de suite la boîte Gmail du service client."""
    _, deny = _staff(request, "settings.manage")
    if deny:
        return deny
    from .inbox_mail import poll
    done = poll()
    if not done.get("configured"):
        return Response({"detail": "Enregistre d'abord l'adresse Gmail et son mot de passe d'application."}, status=400)
    if done.get("error"):
        return Response({"detail": done["error"]}, status=503)
    return Response(done)


@api_view(["POST"])
@permission_classes([IsAdminPortal])
def admin_mail_test(request):
    _, deny = _staff(request, "settings.manage")
    if deny:
        return deny
    if not mail_enabled():
        return Response({"detail": "Enregistre d'abord l'adresse d'expédition et la clé Brevo."}, status=400)
    try:
        send_test(request.user.email)
    except OSError as e:
        return Response({"detail": explain_mail_error(e)}, status=503)
    return Response({"sent_to": request.user.email})


@api_view(["GET", "POST"])
@permission_classes([IsAdminPortal])
def admin_invites(request):
    _, deny = _staff(request, "settings.view" if request.method == "GET" else "settings.manage")
    if deny:
        return deny
    if request.method == "POST":
        try:
            uses = max(1, min(1000, int(request.data.get("max_uses", 1))))
            days = int(request.data.get("days", 14))
        except (TypeError, ValueError):
            return Response({"detail": "Paramètres invalides."}, status=400)
        inv = Invite.objects.create(code=new_code(), created_by=request.user, note=str(request.data.get("note", ""))[:120], max_uses=uses,
                                    expires_at=timezone.now() + timedelta(days=days) if days > 0 else None)
        return Response(inv.as_dict(), status=201)
    return Response({"invites": [i.as_dict() for i in Invite.objects.order_by("-created_at")[:200]]})


@api_view(["DELETE"])
@permission_classes([IsAdminPortal])
def admin_invite(request, pk):
    _, deny = _staff(request, "settings.manage")
    if deny:
        return deny
    Invite.objects.filter(pk=pk).update(revoked=True)
    return Response({"ok": True})
