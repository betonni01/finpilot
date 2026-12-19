import re
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model, password_validation
from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenObtainPairView

from .accounts import mail_enabled, quota_bytes, register_user, registration_mode
from .models import LegacyPassword, PushSubscription, Reminder, SyncRecord, Vault
from .throttles import AuthThrottle

User = get_user_model()
TABLE_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9_]{0,39}$")
MAX_BATCH = 500
SIGNUP_MARK = "#inscription"  # ligne du journal des connexions qui compte une inscription
PULL_LIMIT = 500


class LoginView(TokenObtainPairView):
    throttle_classes = [AuthThrottle]

    def post(self, request, *args, **kwargs):
        from .platform_ops import client_ip, gate_login, note_login_failure, note_login_success
        from .identity import normalize_login
        username = normalize_login(str(request.data.get("username") or request.data.get("email") or ""))
        if hasattr(request.data, "_mutable"):
            request.data._mutable = True
        try:
            request.data["username"] = username
        except (TypeError, AttributeError):
            pass
        blocked = gate_login(username, client_ip(request)) if username else ""
        if blocked:
            return Response({"detail": blocked}, status=429)
        from rest_framework.exceptions import APIException
        try:
            response = super().post(request, *args, **kwargs)
        except APIException as e:
            note_login_failure(request, username)
            # Ancien compte : l'application peut alors réessayer une fois avec le mot de passe lui-même pour passer au dérivé.
            if e.status_code == 401:
                # Message de simplejwt en anglais (« No active account… ») : les clients lisent du français simple.
                body = {"detail": "Numéro (ou e-mail) ou mot de passe incorrect.", "code": "bad_credentials"}
                if username and LegacyPassword.objects.filter(user__username=username).exists():
                    body["legacy"] = True
                return Response(body, status=401)
            raise
        if response.status_code >= 400:
            note_login_failure(request, username)
        elif response.status_code < 300:
            note_login_success(request, username, (response.data or {}).get("refresh"))
            from .hold import HOLD_LOGIN, known_device, remember_device, start_hold
            u = User.objects.filter(username=username).first()
            if u:
                # Se reconnecter sur son propre téléphone ne bloque rien ; un nouvel appareil (SIM volée, faux site) oui.
                device = request.data.get("device")
                if not known_device(u, device):
                    start_hold(u, HOLD_LOGIN, "Connexion depuis un nouvel appareil")
                remember_device(u, device)
        return response


def _vault(user):
    v, _ = Vault.objects.get_or_create(user=user)
    return v


@api_view(["GET"])
@permission_classes([AllowAny])
def health(request):
    mode = registration_mode()
    extra = {}
    try:
        from .platform_ops import config, ensure_catalog
        ensure_catalog()
        cfg = config()
        extra = {"maintenance": cfg.maintenance, "maintenance_message": cfg.maintenance_message if cfg.maintenance else "", "version": cfg.version_label, "announcement": cfg.announcement,
                 "support_email": cfg.support_email, "support_whatsapp": cfg.support_whatsapp}
    except Exception:
        extra = {"maintenance": False, "maintenance_message": "", "version": "", "announcement": ""}
    return Response({"status": "ok", "push": bool(settings.VAPID_PUBLIC_KEY), "registration": "open" if mode == "bootstrap" else mode, "first_user": mode == "bootstrap", "password_reset_email": mail_enabled(), **extra})


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([AuthThrottle])
def register(request):
    from .platform_ops import client_ip
    from .platform_models import LoginAttempt
    ip = client_ip(request)
    invite = str(request.data.get("invite", ""))
    # Contre la création de faux comptes en masse : quelques comptes par adresse et par jour, et un plafond par heure
    # pour toute la plateforme (un code d'invitation passe toujours).
    if not invite and User.objects.exists():
        recent = LoginAttempt.objects.filter(email=SIGNUP_MARK, at__gte=timezone.now() - timedelta(hours=24))
        if ip and recent.filter(ip=ip).count() >= settings.FINPILOT_SIGNUPS_PER_IP_DAY:
            return Response({"detail": "Trop de comptes créés depuis cette connexion aujourd'hui. Réessaie demain."}, status=429)
        if recent.filter(at__gte=timezone.now() - timedelta(hours=1)).count() >= settings.FINPILOT_SIGNUPS_PER_HOUR:
            return Response({"detail": "Beaucoup d'inscriptions en ce moment. Réessaie dans une heure."}, status=429)
    try:
        user = register_user(str(request.data.get("email", "")), str(request.data.get("password", "")), invite)
    except ValueError as e:
        return Response({"detail": str(e)}, status=400)
    LoginAttempt.objects.create(email=SIGNUP_MARK, ok=True, ip=ip)
    from .hold import remember_device
    remember_device(user, request.data.get("device"))
    refresh = RefreshToken.for_user(user)
    return Response({"access": str(refresh.access_token), "refresh": str(refresh), "is_staff": user.is_staff}, status=201)


@api_view(["GET", "PUT"])
def keyinfo(request):
    v = _vault(request.user)
    if request.method == "PUT":
        if v.wrapped_key and not request.data.get("replace"):
            return Response({"detail": "Une clé existe déjà pour ce compte."}, status=409)
        # Remplacer la clé rend les données illisibles pour les autres appareils : le mot de passe est exigé, pas seulement la session.
        if v.wrapped_key:
            from .platform_ops import PROOF_BLOCKED, check_proof
            proof = check_proof(request, request.data.get("proof", ""))
            if proof == "blocked":
                return Response({"detail": PROOF_BLOCKED}, status=429)
            if proof != "ok":
                return Response({"detail": "Mot de passe requis pour changer la clé."}, status=403)
        salt, wrapped = str(request.data.get("salt", "")), str(request.data.get("wrapped", ""))
        try:
            it = int(request.data.get("iter", 600_000))
        except (TypeError, ValueError):
            return Response({"detail": "Paramètres de clé invalides."}, status=400)
        if not salt or not wrapped or it < 100_000:
            return Response({"detail": "Paramètres de clé invalides."}, status=400)
        v.kdf_salt, v.kdf_iter, v.wrapped_key = salt, it, wrapped
        v.save()
    return Response({"salt": v.kdf_salt, "iter": v.kdf_iter, "wrapped": v.wrapped_key, "has_key": bool(v.wrapped_key), "seq": v.seq, "email": request.user.email or request.user.username})


@api_view(["GET"])
def pull(request):
    try:
        since = int(request.query_params.get("since", 0))
    except ValueError:
        since = 0
    rows = list(SyncRecord.objects.filter(user=request.user, seq__gt=since).order_by("seq")[: PULL_LIMIT + 1])
    has_more = len(rows) > PULL_LIMIT
    rows = rows[:PULL_LIMIT]
    last = rows[-1].seq if rows else since
    return Response({"records": [r.as_dict() for r in rows], "last_seq": last, "has_more": has_more, "server_seq": _vault(request.user).seq})


class _PushAbort(Exception):
    """Interrompt le lot et annule toute la transaction (rien n'est conservé)."""
    def __init__(self, detail, status):
        super().__init__(detail)
        self.detail = detail
        self.status = status


@api_view(["POST"])
def push(request):
    records = request.data.get("records", [])
    device = str(request.data.get("device", ""))[:64]
    if not isinstance(records, list) or len(records) > MAX_BATCH:
        return Response({"detail": f"Lot invalide (maximum {MAX_BATCH})."}, status=400)
    accepted, conflicts = [], []
    try:
        with transaction.atomic():
            v = Vault.objects.select_for_update().get_or_create(user=request.user)[0]
            for r in records:
                if not isinstance(r, dict):
                    raise _PushAbort("Enregistrement invalide.", 400)
                table, key = str(r.get("table", "")), str(r.get("key", ""))
                if not TABLE_RE.match(table) or not key or len(key) > 128:
                    raise _PushAbort(f"Enregistrement invalide : {table}/{key}", 400)
                try:
                    ts = int(r.get("updated_at", 0))
                except (TypeError, ValueError):
                    raise _PushAbort(f"Horodatage invalide : {table}/{key}", 400)
                existing = SyncRecord.objects.filter(user=request.user, table=table, key=key).first()
                # Dernière écriture gagnante : une version serveur plus récente l'emporte et est renvoyée au client.
                if existing and existing.updated_at > ts:
                    conflicts.append(existing.as_dict())
                    continue
                new_payload = "" if r.get("deleted") else str(r.get("payload", ""))
                delta = len(new_payload) - (len(existing.payload) if existing else 0)
                if delta > 0 and v.usage_bytes + delta > quota_bytes():
                    raise _PushAbort(f"Espace de stockage plein ({settings.FINPILOT_QUOTA_MB} Mo). Supprime des documents ou contacte l'administrateur.", 413)
                v.usage_bytes = max(0, v.usage_bytes + delta)
                v.seq += 1
                obj = existing or SyncRecord(user=request.user, table=table, key=key)
                obj.seq, obj.updated_at, obj.deleted, obj.device = v.seq, ts, bool(r.get("deleted")), device
                obj.payload = "" if obj.deleted else str(r.get("payload", ""))
                obj.save()
                accepted.append({"table": table, "key": key, "seq": v.seq})
            v.save(update_fields=["seq", "usage_bytes", "updated_at"])
    except _PushAbort as e:
        return Response({"detail": e.detail}, status=e.status)
    return Response({"accepted": accepted, "conflicts": conflicts, "server_seq": v.seq})


@api_view(["POST"])
def reset_data(request):
    """Efface les données synchronisées (la clé est conservée sauf demande). Demande le mot de passe, pas seulement la session."""
    from .platform_ops import PROOF_BLOCKED, check_proof
    proof = check_proof(request, request.data.get("proof", ""))
    if proof == "blocked":
        return Response({"detail": PROOF_BLOCKED}, status=429)
    if proof != "ok":
        return Response({"detail": "Mot de passe incorrect."}, status=403)
    SyncRecord.objects.filter(user=request.user).delete()
    v = _vault(request.user)
    v.usage_bytes = 0
    v.save()
    if request.data.get("forget_key"):
        v.kdf_salt, v.wrapped_key = "", ""
        v.save()
    return Response({"ok": True})


@api_view(["POST"])
def logout_all(request):
    from .accounts import revoke_sessions
    revoke_sessions(request.user)
    return Response({"ok": True})


@api_view(["POST"])
def change_password(request):
    user = request.user
    from .platform_ops import PROOF_BLOCKED, check_proof
    proof = check_proof(request, request.data.get("old_password", ""))
    if proof == "blocked":
        return Response({"detail": PROOF_BLOCKED}, status=429)
    if proof != "ok":
        return Response({"detail": "Mot de passe actuel incorrect."}, status=400)
    new = str(request.data.get("new_password", ""))
    try:
        password_validation.validate_password(new, user)
    except ValidationError as e:
        return Response({"detail": " ".join(e.messages)}, status=400)
    user.set_password(new)
    user.save()
    LegacyPassword.objects.filter(user=user).delete()
    from .accounts import revoke_sessions
    revoke_sessions(user)
    from .hold import HOLD_LOGIN, start_hold
    start_hold(user, HOLD_LOGIN, "Mot de passe modifié")
    try:
        from .platform_ops import notify
        notify(user, "security", {"message": "Ton mot de passe vient d'être modifié. Les autres sessions ont été fermées."}, ("app", "email"))
    except Exception:
        pass
    return Response({"ok": True})


@api_view(["DELETE"])
def delete_account(request):
    from .platform_ops import PROOF_BLOCKED, check_proof
    proof = check_proof(request, request.data.get("password", ""))
    if proof == "blocked":
        return Response({"detail": PROOF_BLOCKED}, status=429)
    if proof != "ok":
        return Response({"detail": "Mot de passe incorrect."}, status=400)
    request.user.delete()
    return Response(status=status.HTTP_204_NO_CONTENT)


# ------------------------------------------------------------------ notifications
@api_view(["GET"])
@permission_classes([AllowAny])
def vapid_key(request):
    return Response({"public_key": settings.VAPID_PUBLIC_KEY})


# Services de notification des navigateurs. Le serveur n'envoie des notifications qu'à eux : sinon un compte pourrait
# lui faire appeler n'importe quelle adresse (y compris des adresses internes de l'hébergeur).
PUSH_HOSTS = ("fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com", "notify.windows.com", "push.apple.com")


def _push_host_ok(endpoint: str) -> bool:
    from urllib.parse import urlsplit
    try:
        u = urlsplit(endpoint)
    except ValueError:
        return False
    host = (u.hostname or "").lower()
    return u.scheme == "https" and not u.port and any(host == h or host.endswith("." + h) for h in PUSH_HOSTS)


@api_view(["POST", "DELETE"])
def subscribe(request):
    sub = request.data.get("subscription") or {}
    endpoint = str(sub.get("endpoint", ""))
    if request.method == "DELETE":
        PushSubscription.objects.filter(user=request.user, endpoint=endpoint).delete()
        return Response({"ok": True})
    keys = sub.get("keys") or {}
    if not _push_host_ok(endpoint) or not keys.get("p256dh") or not keys.get("auth") or len(endpoint) > 1000:
        return Response({"detail": "Abonnement invalide."}, status=400)
    # Un abonnement d'un autre compte ne change de propriétaire que depuis le même navigateur (mêmes clés).
    other = PushSubscription.objects.filter(endpoint=endpoint).exclude(user=request.user).first()
    if other and (other.p256dh != keys["p256dh"] or other.auth != keys["auth"]):
        return Response({"detail": "Abonnement invalide."}, status=409)
    PushSubscription.objects.update_or_create(endpoint=endpoint, defaults={"user": request.user, "p256dh": keys["p256dh"], "auth": keys["auth"], "device": str(request.data.get("device", ""))[:64]})
    return Response({"ok": True}, status=201)


@api_view(["POST"])
def reminders(request):
    """Remplace tous les rappels futurs non envoyés de l'utilisateur."""
    items = request.data.get("reminders", [])
    if not isinstance(items, list) or len(items) > 200:
        return Response({"detail": "Liste invalide."}, status=400)
    now = timezone.now()
    from .platform_ops import access_for
    if not access_for(request.user)["features"].get("reminders"):
        # Formule sans rappels : on retire ceux qui restaient, l'app propose la formule.
        Reminder.objects.filter(user=request.user, sent_at__isnull=True).delete()
        return Response({"scheduled": 0, "plan_required": True, "feature": "reminders"})
    with transaction.atomic():
        Reminder.objects.filter(user=request.user, sent_at__isnull=True).delete()
        sent_keys = set(Reminder.objects.filter(user=request.user).values_list("key", flat=True))
        created = 0
        for it in items:
            key = str(it.get("key", ""))[:200]
            when = parse_datetime(str(it.get("fire_at", "")))
            if not key or not when or key in sent_keys:
                continue
            if timezone.is_naive(when):
                when = timezone.make_aware(when)
            if when < now:
                continue
            Reminder.objects.create(user=request.user, device=str(request.data.get("device", ""))[:64], key=key, fire_at=when, title=str(it.get("title", "FINPILOT"))[:120], body=str(it.get("body", ""))[:500])
            created += 1
        # ménage des rappels envoyés depuis plus de 60 jours
        Reminder.objects.filter(user=request.user, sent_at__lt=now - timedelta(days=60)).delete()
    return Response({"scheduled": created})


@api_view(["GET"])
@permission_classes([AllowAny])
def legal(request, kind):
    """Conditions d'utilisation (terms) ou politique de confidentialité (privacy), lisibles avant inscription."""
    from .platform_models import LegalDoc
    from .platform_ops import config, ensure_catalog, ensure_legal
    if kind not in ("terms", "privacy"):
        return Response({"detail": "Introuvable."}, status=404)
    ensure_catalog()
    ensure_legal()
    doc = LegalDoc.objects.filter(kind=kind, active=True).order_by("-published_at").first()
    if not doc:
        return Response({"detail": "Introuvable."}, status=404)
    cfg = config()
    contact = " ou ".join(x for x in [cfg.support_email, f"WhatsApp {cfg.support_whatsapp}" if cfg.support_whatsapp else ""] if x) or "le support depuis l'application (Aide et contact)"
    body = (doc.body.replace("{{editeur}}", cfg.legal_name or cfg.name or "FinPilot")
            .replace("{{contact}}", contact).replace("{{retention}}", str(cfg.retention_days)))
    return Response({"kind": kind, "version": doc.version, "published_at": doc.published_at, "body": body})
