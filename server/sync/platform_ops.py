"""Règles d'abonnement, de paiement, de notification et de droits d'administration."""
import base64
import hashlib
import hmac
import secrets
import struct
import time
from datetime import datetime, timedelta

from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.db import transaction
from django.db.models import Count, F, Sum
from django.db.models.functions import TruncDate
from django.utils import timezone
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken

from .mailer import deliver, mail_enabled, mail_error_text
from .models import Notice
from .platform_models import (
    AccountRequest, AdminMembership, AdminRole, AuditLog, BackupRun, Country, DeviceSession,
    FeatureFlag, Incident, LegalDoc, LoginAttempt, MoneyTx, NotifTemplate, OutboundMessage,
    PayMethod, PaymentProvider, Plan, PlanPrice, PlatformConfig, Profile, PromoCode, Receipt,
    ServiceCheck, Subscription, SubscriptionEvent, Ticket, UserNote, VerifyCode,
)
from .secrets import hint, open_secret, seal

FEATURES = [
    ("dashboard", "Tableau de bord"),
    ("transactions", "Opérations"),
    ("budgets", "Budgets"),
    ("savings", "Épargne"),
    ("debts", "Dettes et créances"),
    ("projects", "Projets"),
    ("analyses", "Analyses"),
    ("documents", "Documents"),
    ("assistant", "Assistant"),
    ("voice", "Assistant vocal"),
    ("sync", "Synchronisation"),
    ("cotisations", "Cotisations"),
    ("sharing", "Suivi partagé"),
    ("reminders", "Rappels"),
    ("export", "Exports"),
    ("mobile_money", "Paiement Mobile Money"),
    ("support_priority", "Assistance prioritaire"),
    ("simulations", "Simulations"),
    ("history_full", "Historique complet"),
    ("budget_advanced", "Budget avancé"),
    ("stats_advanced", "Statistiques avancées"),
    ("goals_advanced", "Objectifs avancés"),
    ("family", "Gestion familiale"),
]
# Formules adaptées au Bénin (décembre 2026) : Free, Essentiel, Pro, Famille.
FREE = ["dashboard", "transactions", "budgets", "savings", "projects", "analyses", "documents", "assistant", "voice", "sync", "cotisations"]
ESSENTIEL = FREE + ["debts", "simulations", "history_full", "sharing", "reminders", "mobile_money"]
PRO = ESSENTIEL + ["budget_advanced", "stats_advanced", "goals_advanced", "export", "support_priority"]
FAMILLE = PRO + ["family"]
CORE = FREE
PLANS = [
    # code, nom, description, essai, grâce, ordre, fonctions, limites, (mois, an) en FCFA, (mois, an) en centimes d'euro
    ("decouverte", "Free", "Revenus, dépenses, budget et épargne de base. Historique des 3 derniers mois.", 0, 3, 0, FREE, {"cotisations": 1, "participants": 3, "history_months": 3}, (0, 0), (0, 0)),
    ("essentiel", "Essentiel", "Historique complet, dettes, simulations, 5 tontines et Mobile Money.", 7, 5, 1, ESSENTIEL, {"cotisations": 5, "participants": 20}, (500, 5000), (100, 1000)),
    ("pro", "Pro", "Pour commerçants et tontiniers : tontines sans limite, exports, outils avancés.", 0, 7, 2, PRO, {}, (800, 8000), (150, 1500)),
    ("famille", "Famille", "Tout Pro pour 5 personnes, avec un budget commun.", 0, 7, 3, FAMILLE, {"members": 5}, (1200, 12000), (200, 2000)),
    ("groupes", "Groupes", "Tout Famille, pour 3 familles ou groupes : ta maison, celle des parents, une association.", 0, 7, 4, FAMILLE, {"members": 5, "families": 3}, (1500, 15000), (230, 2300)),
]
CATALOG_VERSION = "2026-12-benin"
PERMS = [
    "dashboard.view", "users.view", "users.suspend", "users.block", "users.delete", "users.note",
    "subscriptions.view", "subscriptions.manage", "subscriptions.grant",
    "payments.view", "payments.refund", "payments.export",
    "providers.view", "providers.manage", "countries.view", "countries.manage",
    "features.view", "features.manage", "notifications.view", "notifications.manage", "notifications.send",
    "support.view", "support.manage", "roles.view", "roles.manage",
    "audit.view", "audit.export", "incidents.view", "incidents.manage", "escalations.manage",
    "settings.view", "settings.manage", "reports.view", "reports.export", "backups.view",
    # Service client MINIYI (site à part) : lire et répondre, puis assigner et gérer les réponses rapides.
    "desk.view", "desk.reply", "desk.manage", "desk.campaign",
]
DESK_PERMS = ("desk.view", "desk.reply", "desk.manage", "desk.campaign")
ROLES = {
    "super": ("Super administrateur", PERMS),
    # Un administrateur ne lit pas les conversations du service client sans en avoir le rôle.
    "admin": ("Administrateur", [p for p in PERMS if p != "roles.manage" and p not in DESK_PERMS]),
    "abonnements": ("Gestionnaire des abonnements", [
        "dashboard.view", "users.view", "subscriptions.view", "subscriptions.manage", "subscriptions.grant",
        "features.view", "reports.view",
    ]),
    "finance": ("Gestionnaire financier", [
        "dashboard.view", "payments.view", "payments.refund", "payments.export", "providers.view",
        "reports.view", "reports.export",
    ]),
    "support": ("Support client", [
        "dashboard.view", "users.view", "users.note", "support.view", "support.manage", "subscriptions.view",
        "desk.view", "desk.reply",
    ]),
    "agent": ("Agent service client", ["desk.view", "desk.reply"]),
    "desk_lead": ("Responsable service client", ["desk.view", "desk.reply", "desk.manage", "desk.campaign"]),
    "technique": ("Administrateur technique", [
        "dashboard.view", "incidents.view", "incidents.manage", "notifications.view", "providers.view",
        "backups.view", "audit.view", "settings.view", "escalations.manage", "users.view", "users.suspend", "users.note",
    ]),
}
TEMPLATES = {
    "signup": ("Bienvenue sur FinPilot", "Bonjour,\nTon compte est prêt. Commence par indiquer combien tu as sur tes comptes. Garde bien ton mot de passe : il protège aussi tes données."),
    "payment": ("Paiement FINPILOT", "Ton paiement {reference} de {amount} {currency} est {status}."),
    "contribution": ("Cotisation FINPILOT", "Le paiement {reference} ({label}) est {status}."),
    "renewal": ("Renouvellement d'abonnement", "Ton abonnement {plan} est renouvelé jusqu'au {until}."),
    "expiry": ("Abonnement bientôt terminé", "Ton abonnement {plan} se termine le {until}. Tu peux le renouveler dans l'application."),
    "trial_end": ("Ton essai se termine bientôt", "Ton essai gratuit de {plan} se termine le {until}. Pour garder tes fonctions, paie ta formule dans « Ta formule »."),
    "security": ("Alerte de sécurité FINPILOT", "{message}"),
    "account": ("FINPILOT", "{message}"),
    "broadcast": ("{title}", "{message}"),
    "promo": ("{title}", "{message}"),
    "support_new": ("Message du service client", "Le service client MINIYI t'a écrit : « {subject} ». Ouvre Contact et assistance pour le lire et répondre."),
    "support_reply": ("Réponse du service client", "Le service client MINIYI a répondu à ta demande « {subject} ». Ouvre Contact et assistance pour la lire."),
}


def token_portal(request) -> str:
    """Le jeton de l'application utilisateur n'a pas ce droit, même pour un compte administrateur."""
    token = getattr(request, "auth", None)
    getter = getattr(token, "get", None)
    if not getter:
        return ""
    return str(getter("portal") or "")


def client_ip(request) -> str:
    """Adresse du client, lue comme la limite de tentatives (les premières valeurs de X-Forwarded-For peuvent être inventées)."""
    if not request:
        return ""
    n = settings.REST_FRAMEWORK.get("NUM_PROXIES") or 0
    raw = request.META.get("HTTP_X_FORWARDED_FOR", "")
    if n and raw:
        parts = [p.strip() for p in raw.split(",") if p.strip()]
        if parts:
            return parts[-min(n, len(parts))][:64]
    return (request.META.get("REMOTE_ADDR") or "")[:64]


def client_ua(request) -> str:
    return (request.META.get("HTTP_USER_AGENT", "") if request else "")[:200]


def mask_phone(phone: str) -> str:
    digits = "".join(ch for ch in phone if ch.isdigit())
    if len(digits) < 4:
        return ""
    return "••••" + digits[-4:]


def mask_email(email: str) -> str:
    if "@" not in (email or ""):
        return ""
    name, host = email.split("@", 1)
    return (name[:1] + "•••@" + host) if name else email


def config() -> PlatformConfig:
    # Contacts provisoires donnés par Beto (6 déc 2026) ; modifiables dans l'admin.
    row, _ = PlatformConfig.objects.get_or_create(pk=1, defaults={"support_whatsapp": "+2290152894353", "support_email": "alainntcha4@gmail.com"})
    return row


def ensure_catalog():
    if Country.objects.filter(pk="CI").exists() and Plan.objects.filter(code="decouverte").exists() and AdminRole.objects.filter(code="super").exists():
        return
    with transaction.atomic():
        _seed()


def _seed():
    countries = [
        ("CI", "Côte d'Ivoire", "XOF", "+225"), ("SN", "Sénégal", "XOF", "+221"), ("BJ", "Bénin", "XOF", "+229"),
        ("TG", "Togo", "XOF", "+228"), ("ML", "Mali", "XOF", "+223"), ("BF", "Burkina Faso", "XOF", "+226"),
        ("NE", "Niger", "XOF", "+227"), ("CM", "Cameroun", "XAF", "+237"), ("GA", "Gabon", "XAF", "+241"),
        ("GH", "Ghana", "GHS", "+233"), ("NG", "Nigeria", "NGN", "+234"), ("FR", "France", "EUR", "+33"),
    ]
    for code, name, cur, dial in countries:
        Country.objects.update_or_create(code=code, defaults={"name": name, "currency": cur, "dial": dial, "languages": ["fr"], "active": True})
    providers = [
        ("sandbox", "Mode test FINPILOT", True, "0", 0),
        ("mtn", "MTN Mobile Money", False, "1.00", 0),
        ("orange", "Orange Money", False, "1.00", 0),
        ("wave", "Wave", False, "1.00", 0),
        ("moov", "Moov Money", False, "1.50", 0),
        ("airtel", "Airtel Money", False, "1.50", 0),
        ("mpesa", "M-Pesa", False, "1.00", 0),
        ("celtiis", "Celtiis Cash", False, "1.50", 0),
        ("fedapay", "FedaPay (carte bancaire)", False, "3.00", 0),
    ]
    for code, name, active, pct, fixed in providers:
        PaymentProvider.objects.update_or_create(code=code, defaults={
            "name": name, "mode": "test", "active": active, "countries": [], "fee_percent": pct, "fee_fixed": fixed,
        })
    methods = {
        "CI": [("mtn", "MTN MoMo", "mtn"), ("orange", "Orange Money", "orange"), ("wave", "Wave", "wave"), ("moov", "Moov Money", "moov")],
        "SN": [("orange", "Orange Money", "orange"), ("wave", "Wave", "wave")],
        "BJ": [("mtn", "MTN MoMo", "mtn"), ("moov", "Moov Money", "moov"), ("celtiis", "Celtiis Cash", "celtiis")],
        "TG": [("moov", "Moov Money", "moov")],
        "ML": [("orange", "Orange Money", "orange"), ("moov", "Moov Money", "moov")],
        "BF": [("orange", "Orange Money", "orange"), ("moov", "Moov Money", "moov")],
        "NE": [("airtel", "Airtel Money", "airtel"), ("moov", "Moov Money", "moov")],
        "CM": [("mtn", "MTN MoMo", "mtn"), ("orange", "Orange Money", "orange")],
        "GA": [("airtel", "Airtel Money", "airtel")],
        "GH": [("mtn", "MTN MoMo", "mtn"), ("airtel", "AirtelTigo Money", "airtel")],
        "NG": [("mtn", "MTN MoMo", "mtn"), ("airtel", "Airtel Money", "airtel")],
        "FR": [],
    }
    for country, rows in methods.items():
        rows = list(rows) + [("card", "Carte bancaire", "fedapay"), ("sandbox", "Paiement test", "sandbox")]
        c = Country.objects.get(pk=country)
        for code, label, provider in rows:
            PayMethod.objects.update_or_create(country=c, code=code, defaults={"label": label, "provider": PaymentProvider.objects.get(code=provider), "active": True})
    seed_plans()
    for code, name in FEATURES:
        FeatureFlag.objects.update_or_create(code=code, defaults={"name": name, "enabled": True, "rollout": "on"})
    for code, (name, perms) in ROLES.items():
        AdminRole.objects.update_or_create(code=code, defaults={"name": name, "permissions": perms})
    for kind, (subject, body) in TEMPLATES.items():
        for channel in ("email", "sms", "app"):
            row, created = NotifTemplate.objects.get_or_create(kind=kind, channel=channel, defaults={"subject": subject, "body": body, "active": channel != "sms" or kind in ("security", "expiry", "payment")})
            # Anciens textes d'inscription (« Ton compte  est créé » quand le compte est un numéro) : remplacés, sauf s'ils ont été modifiés dans l'admin.
            if not created and kind == "signup" and (row.subject in ("Bienvenue sur FINPILOT", "Ton compte FINPILOT est créé") or "Vérifie cette adresse" in row.body):
                row.subject, row.body = subject, body
                row.save(update_fields=["subject", "body"])
    config()
    ensure_legal()


LEGAL_VERSION = {"terms": "2.0", "privacy": "2.1"}
PRIVACY_20 = "32d79dda9db0a0794db9df2dede3709b3e97cb7701e555925dcf56705164cda9"


def ensure_legal():
    """Textes de départ (modèles à faire relire par un juriste). Remplacent les anciennes phrases d'une ligne,
    jamais un texte publié depuis l'administration."""
    for kind in ("terms", "privacy"):
        cur = LegalDoc.objects.filter(kind=kind, active=True).first()
        if cur is None or (cur.version == "1.0" and len(cur.body) < 200):
            LegalDoc.objects.filter(kind=kind, active=True).update(active=False)
            LegalDoc.objects.create(kind=kind, version=LEGAL_VERSION[kind], body=legal_default(kind), active=True)
        elif kind == "privacy" and cur.version == "2.0" and hashlib.sha256(cur.body.encode()).hexdigest() == PRIVACY_20:
            # Modèle 2.0 jamais retouché : la 2.1 ajoute l'alerte d'urgence du mode Sortie.
            LegalDoc.objects.filter(kind=kind, active=True).update(active=False)
            LegalDoc.objects.create(kind=kind, version=LEGAL_VERSION[kind], body=legal_default(kind), active=True)



def legal_default(kind: str) -> str:
    from pathlib import Path
    return (Path(__file__).resolve().parent / "legal" / ("terms.md" if kind == "terms" else "privacy.md")).read_text(encoding="utf-8")


def seed_plans():
    """Écrit les formules, leurs prix et leurs limites. Rejouable : met à jour l'existant."""
    for code, name, desc, trial, grace, sort, feats, limits, xof, eur in PLANS:
        plan, _ = Plan.objects.update_or_create(code=code, defaults={
            "name": name, "description": desc, "trial_days": trial, "grace_days": grace, "sort": sort,
            "features": feats, "limits": limits, "active": True,
        })
        for cycle, amount in (("monthly", xof[0]), ("yearly", xof[1])):
            for cur in ("XOF", "XAF"):
                PlanPrice.objects.update_or_create(plan=plan, country="", cycle=cycle, currency=cur, defaults={"amount": amount, "active": True})
        for cycle, amount in (("monthly", eur[0]), ("yearly", eur[1])):
            PlanPrice.objects.update_or_create(plan=plan, country="FR", cycle=cycle, currency="EUR", defaults={"amount": amount, "active": True})


def add_cycle(dt, cycle):
    if cycle == "yearly":
        try:
            return dt.replace(year=dt.year + 1)
        except ValueError:
            return dt.replace(year=dt.year + 1, day=28)
    month = dt.month + 1
    year = dt.year + (1 if month > 12 else 0)
    month = 1 if month > 12 else month
    day = min(dt.day, [31, 29 if year % 4 == 0 and (year % 100 != 0 or year % 400 == 0) else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1])
    return dt.replace(year=year, month=month, day=day)


def profile_of(user) -> Profile:
    row, _ = Profile.objects.get_or_create(user=user)
    return row


def bootstrap_user(user):
    """Compte gratuit et avis d'inscription. N'échoue pas l'inscription si l'envoi est indisponible."""
    try:
        ensure_catalog()
        profile_of(user)
        if not user.last_login:
            user.last_login = timezone.now()
            user.save(update_fields=["last_login"])
        plan = Plan.objects.filter(code="decouverte").first()
        if plan and not Subscription.objects.filter(user=user).exists():
            Subscription.objects.create(user=user, payer_email=user.email, plan=plan, cycle="monthly", status="active", source="free", price_amount=0, currency="XOF", started_at=timezone.now())
        _notify(user, "signup", {"email": user.email, "amount": "", "currency": "", "reference": "", "status": "", "plan": "Free", "until": "", "label": "", "message": "Compte créé."}, channels=("app", "email"))
    except Exception:
        pass


def dev_codes() -> bool:
    return bool(settings.DEBUG or getattr(settings, "FINPILOT_DEV_CODES", False))


# Codes envoyés : au plus 5 par heure et 8 par jour vers un même compte (chaque SMS coûte, et un inconnu
# ne doit pas pouvoir faire pleuvoir les messages sur le téléphone de quelqu'un).
CODES_PER_HOUR, SMS_PER_DAY = 5, 8


def sms_budget_ok(user) -> bool:
    now = timezone.now()
    sms = OutboundMessage.objects.filter(user=user, channel="sms")
    return (sms.filter(created_at__gte=now - timedelta(hours=1)).count() < CODES_PER_HOUR
            and sms.filter(created_at__gte=now - timedelta(days=1)).count() < SMS_PER_DAY)


def codes_left(user, purpose) -> bool:
    return VerifyCode.objects.filter(user=user, purpose=purpose, created_at__gte=timezone.now() - timedelta(hours=1)).count() < CODES_PER_HOUR


def issue_code(user, purpose, digits=6, minutes=15) -> str:
    code = "".join(secrets.choice("0123456789") for _ in range(digits))
    VerifyCode.objects.filter(user=user, purpose=purpose, used=False).update(used=True)
    VerifyCode.objects.create(user=user, purpose=purpose, code_hash=make_password(code), expires_at=timezone.now() + timedelta(minutes=minutes))
    return code


def take_code(user, purpose, code) -> bool:
    row = VerifyCode.objects.filter(user=user, purpose=purpose, used=False, expires_at__gt=timezone.now()).order_by("-created_at").first()
    # Essai compté avant la vérification, en une écriture : pas de rafale d'essais en parallèle.
    if not row or not VerifyCode.objects.filter(pk=row.pk, used=False, attempts__lt=5).update(attempts=F("attempts") + 1):
        return False
    if not check_password(str(code).strip(), row.code_hash):
        return False
    return bool(VerifyCode.objects.filter(pk=row.pk, used=False).update(used=True))


def _render(kind, channel, ctx) -> tuple[str, str]:
    tpl = NotifTemplate.objects.filter(kind=kind, channel=channel, active=True).first()
    subject = tpl.subject if tpl else TEMPLATES.get(kind, ("FINPILOT", "{message}"))[0]
    body = tpl.body if tpl else TEMPLATES.get(kind, ("FINPILOT", "{message}"))[1]
    safe = {k: "" if v is None else str(v) for k, v in ctx.items()}

    class D(dict):
        def __missing__(self, key):
            return ""

    return subject.format_map(D(safe)), body.format_map(D(safe))


def _notice_path(kind, ctx):
    if kind == "promo":
        from .offers import LINKS
        return ctx.get("link") if ctx.get("link") in LINKS else "/"
    if kind in ("expiry", "trial_end"):
        return "/abonnement?payer=1"  # ouvre directement le paiement de sa formule
    return "/abonnement" if kind in ("payment", "renewal") else "/" if kind == "broadcast" else "/aide" if kind in ("support_reply", "support_new") else "/parametres"


def _notify(user, kind, ctx, channels=None, force=False):
    prof = profile_of(user) if user else None
    wanted = channels or ("app", "email")
    if user and not user.email:
        wanted = tuple(c for c in wanted if c != "email")  # compte créé avec un numéro de téléphone
    if kind == "promo":
        # Offres : seulement par les canaux que la personne a acceptés (jamais forcé).
        from .offers import promo_channels
        wanted = promo_channels(user, prof, wanted)
    elif not force:
        if prof and "email" in wanted and not prof.notify_email and kind not in ("security", "signup"):
            wanted = tuple(c for c in wanted if c != "email")
        if prof and "sms" in wanted and not (prof.notify_sms and prof.phone_verified_at):
            wanted = tuple(c for c in wanted if c != "sms")
        if prof and "app" in wanted and not prof.notify_app and kind != "security":
            wanted = tuple(c for c in wanted if c != "app")
    if user and not user.email:
        # Compte créé avec un numéro, sans e-mail : rien à envoyer par e-mail (sinon un envoi « échoué » de plus).
        wanted = tuple(c for c in wanted if c != "email")
    for channel in wanted:
        subject, body = _render(kind, channel, ctx)
        if kind == "promo":
            from .offers import promo_footer
            body = body + promo_footer(user, channel)
        dest = user.email if user and channel == "email" else (mask_phone(prof.phone) if prof and channel == "sms" else "application")
        msg = OutboundMessage.objects.create(user=user, channel=channel, kind=kind, destination=dest, subject=subject, body=body if channel != "app" else body[:300], status="queued")
        if channel == "app" and user:
            Notice.objects.create(user=user, board_id="account", title=subject[:120], body=body[:300], path=_notice_path(kind, ctx))
            msg.status, msg.sent_at = "sent", timezone.now()
            msg.save(update_fields=["status", "sent_at"])
        elif channel == "email" and user and mail_enabled():
            try:
                deliver(user.email, subject, body)
                msg.status, msg.sent_at, msg.attempts = "sent", timezone.now(), 1
            except OSError as exc:
                msg.status, msg.attempts, msg.error = "failed", 1, mail_error_text(exc)
            msg.save()
        elif channel == "sms":
            from .sms import SmsError, redact, send_sms, sms_enabled
            # Le code ne reste jamais en base : le support voit seulement « Code FINPILOT : •••••• ».
            msg.body = redact(body)
            if prof and prof.phone and sms_enabled():
                try:
                    send_sms(prof.phone, body)
                    msg.status, msg.sent_at, msg.attempts = "sent", timezone.now(), 1
                except SmsError as exc:
                    msg.status, msg.attempts, msg.error = "failed", 1, str(exc)[:300]
            else:
                # Pas de fournisseur réglé : rien ne part, le message reste en file (visible du support, sans le code).
                msg.status = "queued"
            msg.save()


def notify(user, kind, ctx, channels=None, force=False):
    try:
        _notify(user, kind, ctx, channels, force=force)
    except Exception:
        pass


def audit(request, action, target_type="", target_id="", before=None, after=None, reason=""):
    AuditLog.objects.create(
        actor=request.user if request is not None and getattr(request.user, "is_authenticated", False) else None,
        action=action, target_type=target_type, target_id=str(target_id or ""),
        before=before, after=after, reason=(reason or "")[:300],
        ip=client_ip(request) if request is not None else "", ua=client_ua(request) if request is not None else "",
    )


def member_of(user):
    ensure_catalog()
    row = AdminMembership.objects.filter(user=user, active=True).select_related("role").first()
    if row:
        return row
    if user.is_superuser:
        role = AdminRole.objects.get(code="super")
        return AdminMembership.objects.create(user=user, role=role, active=True)
    if user.is_staff:
        role = AdminRole.objects.get(code="admin")
        return AdminMembership.objects.create(user=user, role=role, active=True)
    return None


def has_perm(member, perm) -> bool:
    if not member or not member.active:
        return False
    return perm in (member.role.permissions or []) or member.role.code == "super"


def totp_now(secret_b32: str, drift=0) -> str:
    pad = "=" * ((8 - len(secret_b32) % 8) % 8)
    key = base64.b32decode(secret_b32.upper() + pad)
    counter = int(time.time() // 30) + drift
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    off = digest[-1] & 0x0F
    num = struct.unpack(">I", digest[off:off + 4])[0] & 0x7FFFFFFF
    return f"{num % 1_000_000:06d}"


def totp_ok(secret_b32: str, code: str) -> bool:
    code = "".join(ch for ch in str(code or "") if ch.isdigit())
    if len(code) != 6:
        return False
    return any(hmac.compare_digest(totp_now(secret_b32, d), code) for d in (-1, 0, 1))


def totp_take(user, secret_b32: str, code: str) -> bool:
    """Comme totp_ok, mais un code accepté ne resert pas : un code vu par-dessus l'épaule ne rouvre pas le portail."""
    from django.core.cache import cache
    digits = "".join(ch for ch in str(code or "") if ch.isdigit())
    if not totp_ok(secret_b32, digits):
        return False
    return cache.add(f"finpilot-totp-used:{user.pk}:{digits}", 1, timeout=120)


def new_totp_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def otpauth_uri(email: str, secret: str) -> str:
    from urllib.parse import quote
    label = quote(f"FINPILOT:{email}")
    return f"otpauth://totp/{label}?secret={secret}&issuer={quote('FINPILOT')}&algorithm=SHA1&digits=6&period=30"


def mfa_token_for(user) -> str:
    from django.core.signing import TimestampSigner
    return TimestampSigner(salt="finpilot-mfa").sign(str(user.pk))


def mfa_token_ok(user, token: str) -> bool:
    from django.core.signing import BadSignature, SignatureExpired, TimestampSigner
    try:
        uid = TimestampSigner(salt="finpilot-mfa").unsign(token or "", max_age=12 * 3600)
    except (BadSignature, SignatureExpired):
        return False
    return uid == str(user.pk)


def gate_login(email: str, ip: str = ""):
    """Bloque un compte après trop d'erreurs. Les erreurs venant d'une seule adresse bloquent cette adresse seulement :
    un pirate qui connaît un numéro ne peut pas empêcher son propriétaire de se connecter. Au-delà d'un seuil bien plus haut
    (attaque répartie), le compte n'est plus ouvert que depuis une adresse où il s'est déjà connecté."""
    ensure_catalog()
    cfg = config()
    since = timezone.now() - timedelta(minutes=cfg.lockout_minutes)
    email = email.strip().lower()
    fails = LoginAttempt.objects.filter(email=email, ok=False, at__gte=since)
    msg = f"Trop de tentatives. Réessaie dans {cfg.lockout_minutes} minutes."
    if ip and fails.filter(ip=ip).count() >= cfg.max_login_attempts:
        return msg
    if fails.count() >= cfg.max_login_attempts * 5:
        known = ip and LoginAttempt.objects.filter(email=email, ok=True, ip=ip).exists()
        if not known:
            return msg
    return ""


PROOF_MAX, PROOF_MINUTES = 10, 15


def check_proof(request, given) -> str:
    """Routes qui redemandent le mot de passe (changer la clé, effacer, supprimer le compte…) : renvoie "ok", "bad"
    ou "blocked". Avec une session volée, on ne peut pas essayer des milliers de mots de passe."""
    mark = f"#preuve:{request.user.pk}"
    since = timezone.now() - timedelta(minutes=PROOF_MINUTES)
    # L'essai est noté avant la vérification : une rafale d'essais envoyés en même temps est comptée en entier.
    row = LoginAttempt.objects.create(email=mark, ok=False, ip=client_ip(request))
    if LoginAttempt.objects.filter(email=mark, ok=False, at__gte=since).count() > PROOF_MAX:
        return "blocked"
    from .identity import auth_secret
    # L'application envoie un dérivé du mot de passe ; l'administration envoie le mot de passe lui-même (comme à sa connexion).
    given = str(given or "")
    if request.user.check_password(given) or request.user.check_password(auth_secret(given, request.user.username)):
        row.delete()
        return "ok"
    return "bad"


PROOF_BLOCKED = f"Trop d'essais de mot de passe. Réessaie dans {PROOF_MINUTES} minutes."


def note_login_failure(request, email: str):
    try:
        LoginAttempt.objects.create(email=email.strip().lower()[:200], ok=False, ip=client_ip(request))
    except Exception:
        pass


def note_login_success(request, email: str, refresh: str):
    try:
        from django.contrib.auth import get_user_model
        User = get_user_model()
        user = User.objects.filter(username=email.strip().lower()).first()
        LoginAttempt.objects.create(email=email.strip().lower()[:200], ok=True, ip=client_ip(request))
        if not user:
            return
        prof = profile_of(user)
        ua = client_ua(request)
        unusual = bool(prof.last_ua and ua and prof.last_ua != ua and prof.last_ip and prof.last_ip != client_ip(request))
        prof.last_ip, prof.last_ua = client_ip(request), ua
        prof.save(update_fields=["last_ip", "last_ua"])
        jti = secrets.token_hex(16)
        if refresh:
            try:
                jti = str(RefreshToken(refresh).get("jti") or jti)
            except Exception:
                pass
        DeviceSession.objects.update_or_create(jti=jti, defaults={"user": user, "device": ua[:160], "ip": client_ip(request), "revoked": False})
        if unusual:
            notify(user, "security", {"message": "Connexion depuis un nouvel appareil. Si ce n'est pas toi, change ton mot de passe."}, ("app", "email"))
    except Exception:
        pass


def revoke_jti(user, jti: str) -> bool:
    row = DeviceSession.objects.filter(user=user, jti=jti, revoked=False).first()
    token = OutstandingToken.objects.filter(user=user, jti=jti).first()
    if token:
        BlacklistedToken.objects.get_or_create(token=token)
    if row:
        row.revoked = True
        row.save(update_fields=["revoked"])
    return bool(row or token)


def price_for(plan: Plan, country_code: str, cycle: str):
    country = Country.objects.filter(pk=country_code, active=True).first()
    if not country:
        return None
    row = PlanPrice.objects.filter(plan=plan, country=country.code, cycle=cycle, active=True).first()
    if row:
        return row
    row = PlanPrice.objects.filter(plan=plan, country="", cycle=cycle, currency=country.currency, active=True).first()
    if row:
        return row
    if plan.code == "decouverte":
        return PlanPrice(plan=plan, country=country.code, cycle=cycle, amount=0, currency=country.currency, active=True)
    return None


def apply_promo(amount, currency, plan, code: str):
    if not code:
        return amount, None, ""
    promo = PromoCode.objects.filter(code=code.strip().upper(), active=True).first()
    if not promo or (promo.expires_at and promo.expires_at <= timezone.now()):
        return amount, None, "Code de réduction invalide ou expiré."
    if promo.max_uses and promo.uses >= promo.max_uses:
        return amount, None, "Ce code a atteint son nombre d'utilisations."
    if promo.plan_id and promo.plan_id != plan.id:
        return amount, None, "Ce code ne s'applique pas à cette formule."
    if promo.percent:
        amount = amount * (100 - min(100, promo.percent)) // 100
    elif promo.amount_off and (not promo.currency or promo.currency == currency):
        amount = max(0, amount - promo.amount_off)
    return amount, promo, ""


def take_promo(promo) -> bool:
    """Compte une utilisation du code, sans dépasser le maximum même avec deux demandes simultanées."""
    from django.db.models import F, Q
    return bool(PromoCode.objects.filter(pk=promo.pk).filter(Q(max_uses=0) | Q(uses__lt=F("max_uses"))).update(uses=F("uses") + 1))


def current_subscription(user):
    refresh_states(user)
    return Subscription.objects.filter(user=user).exclude(status="cancelled").order_by("-id").first()


# Rappel avant la fin de l'essai gratuit (Beto, 24 déc 2026).
TRIAL_NOTICE_DAYS = 2


def day_fr(dt) -> str:
    """Date lisible, à l'heure du Bénin (UTC+1)."""
    return (dt + timedelta(hours=1)).strftime("%d/%m/%Y")


def refresh_states(user=None):
    ensure_catalog()
    now = timezone.now()
    if user is None:
        # Paiement direct commencé puis abandonné (jamais « J'ai envoyé ») : fermé sans déranger la personne.
        MoneyTx.objects.filter(status="pending", method_code__startswith=DIRECT, created_at__lt=now - timedelta(days=DIRECT_DAYS)).update(status="cancelled")
    qs = Subscription.objects.select_related("plan").filter(status__in=["active", "trialing", "grace"])
    if user is not None:
        qs = qs.filter(user=user)
    cfg = config()
    for sub in qs:
        if sub.status in ("active", "trialing") and sub.current_period_end and sub.current_period_end <= now:
            if sub.cancel_at_period_end or not sub.plan.grace_days:
                sub.status = "cancelled" if sub.cancel_at_period_end else "expired"
                sub.save(update_fields=["status"])
            else:
                sub.status = "grace"
                sub.grace_until = sub.current_period_end + timedelta(days=sub.plan.grace_days)
                sub.save(update_fields=["status", "grace_until"])
                notify(sub.user, "expiry", {"plan": sub.plan.name, "until": day_fr(sub.grace_until), "message": "Période de grâce en cours."})
        elif sub.status == "grace" and sub.grace_until and sub.grace_until <= now:
            sub.status = "expired"
            sub.save(update_fields=["status"])
        elif sub.status == "active" and sub.current_period_end:
            soon = sub.current_period_end - timedelta(days=cfg.expiry_notice_days)
            if now >= soon and not SubscriptionEvent.objects.filter(subscription=sub, kind="expiry_soon", at__gte=soon).exists():
                SubscriptionEvent.objects.create(subscription=sub, kind="expiry_soon", new=sub.current_period_end.isoformat())
                notify(sub.user, "expiry", {"plan": sub.plan.name, "until": day_fr(sub.current_period_end)})
        elif sub.status == "trialing" and sub.current_period_end and not sub.cancel_at_period_end:
            soon = sub.current_period_end - timedelta(days=TRIAL_NOTICE_DAYS)
            if now >= soon and not SubscriptionEvent.objects.filter(subscription=sub, kind="trial_soon", at__gte=soon).exists():
                SubscriptionEvent.objects.create(subscription=sub, kind="trial_soon", new=sub.current_period_end.isoformat())
                notify(sub.user, "trial_end", {"plan": sub.plan.name, "until": day_fr(sub.current_period_end)})


def test_payments_allowed(user) -> bool:
    """Un paiement en mode test active une formule sans argent : jamais pour le public en production."""
    return bool(getattr(settings, "FINPILOT_TEST_PAYMENTS", False) or (user and user.is_staff))


# Ordre des formules : chacune contient tout ce que donnent celles d'avant (Famille ⊇ Pro ⊇ Essentiel ⊇ Free).
PLAN_RANK = ["decouverte", "essentiel", "pro", "famille", "groupes"]


def included_features(plan) -> list:
    """Fonctions de la formule plus celles des formules de rang inférieur, même si l'admin en a oublié une."""
    if not plan:
        return []
    feats = list(plan.features or [])
    if plan.code in PLAN_RANK:
        lower = PLAN_RANK[:PLAN_RANK.index(plan.code)]
        for p in Plan.objects.filter(code__in=lower):
            feats += [f for f in (p.features or []) if f not in feats]
    return feats


def access_for(user) -> dict:
    ensure_catalog()
    sub = current_subscription(user)
    plan = sub.plan if sub and sub.status in ("active", "trialing", "grace") else Plan.objects.filter(code="decouverte").first()
    if not plan or "family" not in (plan.features or []):
        from .family import sponsor_plan
        lent = sponsor_plan(user)
        if lent:
            plan = lent
    prof = profile_of(user)
    flags = {f.code: f for f in FeatureFlag.objects.all()}
    features = {}
    for code in included_features(plan):
        flag = flags.get(code)
        ok = True
        if flag and (not flag.enabled or flag.rollout == "off"):
            ok = False
        elif flag and flag.rollout == "test" and not user.is_staff:
            ok = False
        elif flag and flag.rollout == "country" and flag.countries and (not prof.country_id or prof.country_id not in flag.countries):
            ok = False
        features[code] = ok
    return {
        "plan": plan.code if plan else "decouverte",
        "plan_name": plan.name if plan else "Free",
        "status": sub.status if sub else "active",
        # Dates de l'abonnement seulement s'il donne la formule (pas pour une formule prêtée par la famille).
        "expires_at": sub.current_period_end if sub and plan and sub.plan_id == plan.id else None,
        "grace_until": sub.grace_until if sub and plan and sub.plan_id == plan.id else None,
        "features": features,
        "limits": plan.limits if plan else {},
        "cancel_at_period_end": bool(sub and sub.cancel_at_period_end),
    }


# Plus gros montant accepté pour un paiement (100 millions) : au-delà, c'est une erreur ou une attaque.
MAX_AMOUNT = 100_000_000


def new_reference() -> str:
    return "FP" + secrets.token_hex(5).upper()


def fee_of(provider, amount: int) -> int:
    if not provider:
        return 0
    return int(round(amount * float(provider.fee_percent) / 100)) + int(provider.fee_fixed or 0)


def public_tx(tx: MoneyTx, full_phone=False) -> dict:
    return {
        "reference": tx.reference, "kind": tx.kind, "fund": tx.fund, "status": tx.status,
        "amount": tx.amount, "fee": tx.fee, "currency": tx.currency, "country": tx.country,
        "method": tx.method_code, "provider": tx.provider.code if tx.provider_id else "",
        "provider_ref": tx.provider_ref, "label": tx.label, "declared": tx.declared, "disputed": tx.disputed,
        "phone": tx.phone if full_phone else mask_phone(tx.phone),
        "created_at": tx.created_at, "confirmed_at": tx.confirmed_at,
        "receipt": tx.receipt.number if hasattr(tx, "receipt") else None,
        "test_mode": bool(tx.provider_id and tx.provider.mode == "test"),
        "credit": tx.credit,
        "direct": direct_account(tx.method_code) if tx.method_code.startswith(DIRECT) and tx.status == "pending" else None,
    }


# ------------------------------------------------------------------ paiement direct des formules (Beto, 24 déc 2026)
# Le client envoie l'argent lui-même sur le compte Mobile Money de FINPILOT, puis tape la référence du SMS.
# Un administrateur vérifie la réception et valide : la formule s'active. Seulement pour la formule et ses places.
DIRECT = "direct-"
DIRECT_DAYS = 7
DIRECT_OPS = {"mtn": "MTN MoMo", "moov": "Moov Money", "celtiis": "Celtiis Cash"}
DIRECT_COUNTRY = "BJ"


def direct_accounts() -> list:
    rows = config().pay_accounts or {}
    return [{"operator": op, "label": label, "phone": rows[op]["phone"], "name": rows[op]["name"]}
            for op, label in DIRECT_OPS.items() if (rows.get(op) or {}).get("phone")]


def direct_account(method_code: str):
    op = method_code[len(DIRECT):]
    return next((a for a in direct_accounts() if a["operator"] == op), None)


def clean_ref(raw) -> str:
    """Référence du SMS, sans espaces ni ponctuation : la même, tapée autrement, reste la même."""
    return "".join(ch for ch in str(raw or "").upper() if ch.isascii() and ch.isalnum())


def start_direct(*, user, kind, amount, currency, country, method_code, phone, label, group_ref, plan, cycle, credit=0, credit_end=None):
    if country != DIRECT_COUNTRY or currency != "XOF" or not direct_account(method_code):
        return None, "Ce moyen de paiement n'est pas disponible dans ce pays."
    from .identity import is_phone, new_phone_error, normalize_login
    err = new_phone_error(phone)
    phone = normalize_login(phone)
    if err or not is_phone(phone):
        return None, err or "Numéro Mobile Money invalide. Exemple : 01 97 12 34 56."
    mine = MoneyTx.objects.filter(user=user, method_code__startswith=DIRECT)
    if mine.filter(status="declared").exists():
        return None, "Tu as déjà un paiement en cours de vérification. Attends la réponse avant d'en faire un autre."
    # Un seul paiement direct à terminer à la fois : le nouveau remplace l'ancien.
    mine.filter(status="pending").update(status="cancelled")
    return MoneyTx.objects.create(
        reference=new_reference(), user=user, payer_email=user.email, kind=kind, fund="platform", status="pending",
        amount=amount, currency=currency, country=country, method_code=method_code, phone=phone[:24], label=label[:80],
        group_ref=group_ref[:64], plan=plan, cycle=cycle, credit=credit, credit_end=credit_end,
    ), ""


def declare_direct(user, ref, sms_ref):
    """« J'ai envoyé » : la référence du SMS part à la vérification. Renvoie (paiement, erreur)."""
    from django.contrib.auth import get_user_model
    code = clean_ref(sms_ref)
    if not 6 <= len(code) <= 30 or not any(ch.isdigit() for ch in code):
        return None, "Tape la référence écrite dans le SMS de ton opérateur (au moins 6 caractères)."
    with transaction.atomic():
        get_user_model().objects.select_for_update().filter(pk=user.pk).first()
        tx = MoneyTx.objects.select_for_update().filter(reference=ref, user=user, method_code__startswith=DIRECT).first()
        if not tx:
            return None, "Paiement introuvable."
        if tx.status == "declared":
            return tx, ""
        if tx.status != "pending":
            return None, "Ce paiement est fermé. Recommence depuis « Ta formule »."
        if MoneyTx.objects.filter(method_code__startswith=DIRECT, provider_ref=code, status__in=["declared", "succeeded", "refunded"]).exists():
            return None, "Cette référence a déjà servi pour un autre paiement. Vérifie le SMS, ou écris au service client."
        tx.status, tx.declared, tx.provider_ref = "declared", True, code
        tx.save(update_fields=["status", "declared", "provider_ref"])
    warn_checkers(tx)
    return tx, ""


def warn_checkers(tx):
    """Prévient ceux qui peuvent valider un paiement."""
    for m in AdminMembership.objects.filter(active=True, user__is_active=True).select_related("role", "user"):
        if has_perm(m, "payments.refund"):
            notify(m.user, "account", {"message": f"Paiement à vérifier : {tx.amount} {tx.currency} pour {tx.label}, référence {tx.provider_ref}. Ouvre Paiements dans l'administration."}, channels=("app", "email"), force=True)


# ------------------------------------------------------------------ changement de formule : jours déjà payés
def min_due(currency) -> int:
    """En dessous, on ne demande rien : les opérateurs refusent les tout petits montants."""
    return 100 if currency in ("XOF", "XAF") else 50


def plan_credit(sub, plan, currency) -> int:
    """Valeur des jours déjà payés et pas encore utilisés, quand on passe à une autre formule (plan=None : n'importe laquelle)."""
    now = timezone.now()
    if (not sub or (plan and sub.plan_id == plan.id) or sub.source != "paid" or sub.status != "active"
            or sub.currency != currency or not sub.current_period_end or sub.current_period_end <= now):
        return 0
    span = add_cycle(now, sub.cycle) - now
    return int(sub.price_amount * ((sub.current_period_end - now) / span))


def find_duplicate(user, kind, amount, group_ref, currency):
    since = timezone.now() - timedelta(minutes=15)
    qs = MoneyTx.objects.filter(user=user, kind=kind, amount=amount, currency=currency, group_ref=group_ref or "", created_at__gte=since, status__in=["pending", "succeeded", "declared"])
    return qs.order_by("-id").first()


def start_payment(*, user, kind, amount, currency, country, method_code, phone, label="", group_ref="", plan=None, cycle="", idempotency="", expected=None, allow_partial=True, credit=0, credit_end=None):
    ensure_catalog()
    if idempotency:
        prev = MoneyTx.objects.filter(user=user, idempotency_key=idempotency).first()
        if prev:
            return prev, ""
    if not 0 < amount <= MAX_AMOUNT:
        return None, "Montant invalide."
    if expected is not None:
        if amount > expected:
            return None, "Le montant dépasse la cotisation."
        if amount < expected and not allow_partial:
            return None, "Cette tontine n'accepte pas un paiement partiel."
    if method_code.startswith(DIRECT) and kind in PLATFORM_KINDS:
        return start_direct(user=user, kind=kind, amount=amount, currency=currency, country=country, method_code=method_code, phone=phone,
                            label=label, group_ref=group_ref or "", plan=plan, cycle=cycle, credit=credit, credit_end=credit_end)
    dup = find_duplicate(user, kind, amount, group_ref, currency)
    if dup:
        return None, f"Un paiement identique est déjà {dup.status} ({dup.reference})."
    country_row = Country.objects.filter(pk=country, active=True).first()
    if not country_row:
        return None, "Pays non disponible."
    method = PayMethod.objects.select_related("provider").filter(country=country_row, code=method_code, active=True, provider__active=True).first()
    if not method:
        return None, "Ce moyen de paiement n'est pas disponible dans ce pays."
    provider = method.provider
    if provider.code == "fedapay" and currency.upper() != "XOF":
        # FedaPay n'accepte que le franc CFA (XOF) : jamais de montant en centimes d'euro envoyé comme des euros.
        return None, "Le paiement par carte n'est possible qu'en francs CFA pour le moment."
    if provider.mode == "test" and not test_payments_allowed(user):
        return None, "Ce moyen de paiement n'est pas disponible dans ce pays."
    if provider.mode == "live" and not provider.webhook_enc and provider.code != "fedapay":
        return None, "Ce prestataire n'a pas de notification signée. Le paiement en production est refusé."
    access = access_for(user)
    if kind not in PLATFORM_KINDS and not access["features"].get("mobile_money"):
        return None, "Le paiement Mobile Money n'est pas inclus dans ta formule."
    cap = (access.get("limits") or {}).get("cotisations")
    if kind not in PLATFORM_KINDS and cap and group_ref:
        groups = set(MoneyTx.objects.filter(user=user).exclude(kind__in=PLATFORM_KINDS).exclude(group_ref="").values_list("group_ref", flat=True))
        if group_ref not in groups and len(groups) >= cap:
            return None, f"Ta formule permet {cap} tontine(s) payée(s) par Mobile Money. Passe à la formule supérieure pour en ajouter."
    fund = "platform" if kind in PLATFORM_KINDS else "group"
    tx = MoneyTx.objects.create(
        reference=new_reference(), user=user, payer_email=user.email, kind=kind, fund=fund, status="pending",
        amount=amount, fee=fee_of(provider, amount), currency=currency, country=country, provider=provider,
        method_code=method.code, phone=phone[:24], label=label[:80], group_ref=(group_ref or "")[:64],
        plan=plan, cycle=cycle, idempotency_key=(idempotency or "")[:64], credit=credit, credit_end=credit_end,
    )
    return tx, ""


def settle(tx: MoneyTx, status: str, provider_ref="", actor=None, reason=""):
    """Enregistre l'issue d'un paiement. Verrouille la transaction et le compte : deux confirmations simultanées
    (notification du prestataire et retour du client) ne doivent pas activer deux fois la formule."""
    from django.contrib.auth import get_user_model
    with transaction.atomic():
        if tx.user_id:
            get_user_model().objects.select_for_update().filter(pk=tx.user_id).first()
        locked = MoneyTx.objects.select_for_update().get(pk=tx.pk)
        _settle(locked, status, provider_ref, actor, reason)
    tx.refresh_from_db()
    return tx


def _settle(tx: MoneyTx, status: str, provider_ref="", actor=None, reason=""):
    if tx.status == "succeeded" and status == "succeeded":
        return tx
    if tx.status in ("succeeded", "refunded") and status != "refunded":
        return tx
    if provider_ref:
        other = MoneyTx.objects.filter(provider_ref=provider_ref).exclude(pk=tx.pk).first()
        if other and other.status == "succeeded":
            tx.duplicate_of = other
            tx.status = "failed"
            tx.save(update_fields=["duplicate_of", "status"])
            return tx
    was = tx.status
    tx.provider_ref = provider_ref or tx.provider_ref
    tx.status = status
    if status == "refunded" and was == "succeeded":
        # Remboursé : la formule ou les places payées par ce paiement sont retirées (sinon : payer, se faire rembourser, garder).
        tx.save()
        _revoke(tx)
        audit(None, "payment.refund", "payment", tx.reference, after={"status": status}, reason=reason)
        return tx
    if status == "succeeded":
        tx.confirmed_at = timezone.now()
        tx.save()
        if not hasattr(tx, "receipt"):
            try:
                Receipt.objects.create(tx=tx, number="RC" + tx.reference[2:])
            except Exception:
                pass
        if tx.kind == "subscription" and tx.plan_id and tx.user_id:
            _activate(tx)
        elif tx.kind == "seats" and tx.user_id:
            _add_seats(tx)
        promo_note = ""
        notify(tx.user, "payment" if tx.fund == "platform" else "contribution", {
            "reference": tx.reference, "amount": tx.amount, "currency": tx.currency, "status": "confirmé",
            "label": tx.label or "cotisation", "plan": tx.plan.name if tx.plan_id else "", "until": "",
        })
        audit(None, "payment.settle", "payment", tx.reference, after={"status": status}, reason=reason or promo_note)
    else:
        tx.save()
        if tx.user_id and status in ("failed", "cancelled"):
            notify(tx.user, "payment", {"reference": tx.reference, "amount": tx.amount, "currency": tx.currency, "label": tx.label,
                "status": ("annulé" if status == "cancelled" else "refusé") + (f" : {reason}" if tx.declared and reason else "")})
    if actor is not None:
        pass
    return tx


def _activate(tx: MoneyTx):
    now = timezone.now()
    sub = Subscription.objects.filter(user=tx.user).exclude(status="cancelled").order_by("-id").first()
    base = now
    same = sub and sub.plan_id == tx.plan_id and sub.status in ("active", "grace", "trialing") and sub.current_period_end and sub.current_period_end > now
    if same:
        base = sub.current_period_end
    end = add_cycle(base, tx.cycle or "monthly")
    if tx.credit and not (sub and sub.plan_id != tx.plan_id and sub.current_period_end == tx.credit_end):
        # Les jours déduits ont servi entre-temps (autre paiement) : la durée suit ce qui a vraiment été payé.
        end = base + (end - base) * (tx.amount / (tx.amount + tx.credit))
    old = sub.status if sub else ""
    if not sub:
        sub = Subscription(user=tx.user, payer_email=tx.payer_email, started_at=now)
    sub.plan = tx.plan
    sub.cycle = tx.cycle or "monthly"
    sub.status = "active"
    sub.source = "paid"
    sub.country = tx.country
    sub.currency = tx.currency
    sub.price_amount = tx.amount + tx.credit  # valeur de la période, jours déduits compris
    sub.extra_seats = int(tx.group_ref[6:]) if tx.group_ref.startswith("seats:") and tx.plan.code in FAMILY_PLANS else 0
    sub.current_period_end = end
    sub.grace_until = None
    sub.cancel_at_period_end = False
    if not sub.started_at:
        sub.started_at = now
    sub.save()
    tx.subscription = sub
    tx.save(update_fields=["subscription"])
    SubscriptionEvent.objects.create(subscription=sub, kind="paid", old=old, new=f"{sub.plan.code}:{end.date().isoformat()}")
    notify(tx.user, "renewal", {"plan": sub.plan.name, "until": day_fr(end), "reference": tx.reference, "amount": tx.amount, "currency": tx.currency, "status": "confirmé"})


def _revoke(tx: MoneyTx):
    sub = tx.subscription if tx.subscription_id else None
    if not sub or sub.source != "paid":
        return
    now = timezone.now()
    if tx.kind == "seats" and tx.group_ref.startswith("seats:"):
        old = sub.extra_seats
        sub.extra_seats = max(0, old - int(tx.group_ref[6:] or 0))
        sub.save(update_fields=["extra_seats"])
        SubscriptionEvent.objects.create(subscription=sub, kind="refund", old=str(FAMILY_BASE + old), new=str(FAMILY_BASE + sub.extra_seats))
        return
    if tx.kind != "subscription":
        return
    old = sub.current_period_end
    if old:
        # La période achetée par ce paiement est retirée de la fin de l'abonnement.
        # (sauf la part payée avec les jours de l'ancienne formule, qui n'est pas remboursée).
        part = tx.amount / (tx.amount + tx.credit)
        sub.current_period_end = old - (add_cycle(now, tx.cycle or "monthly") - now) * part
    if not sub.current_period_end or sub.current_period_end <= now:
        sub.status, sub.grace_until = "expired", None
    sub.save(update_fields=["current_period_end", "status", "grace_until"])
    SubscriptionEvent.objects.create(subscription=sub, kind="refund", old=old.isoformat() if old else "", new=sub.status)


# Formule Famille : 5 personnes comprises, puis 50 F par mois (500 F par an) par personne ajoutée, 30 personnes au plus.
FAMILY_BASE = 5
FAMILY_MAX = 30
SEAT_XOF = {"monthly": 50, "yearly": 500}
# Formules avec familles : Famille (1 famille) et Groupes (3 familles). Les places en plus valent pour chaque famille.
FAMILY_PLANS = ("famille", "groupes")
# Paiements qui vont à FINPILOT (formule, places en plus), pas à une tontine.
PLATFORM_KINDS = ("subscription", "seats")


def seat_price(row) -> int:
    """Prix d'une place en plus pour ce tarif (même cycle, même devise)."""
    if row.currency == "XOF":
        return SEAT_XOF.get(row.cycle, 50)
    return max(1, round(row.amount * 50 / 1200))


def family_extra(sub) -> int:
    return sub.extra_seats if sub and sub.plan.code in FAMILY_PLANS else 0


def family_in_use(user) -> int:
    """Personnes dans la plus grande famille de ce compte (lui compris, invitations en attente comprises)."""
    from .platform_models import Family
    return max([1 + f.members.count() for f in Family.objects.filter(owner=user)] or [1])


def quote_subscription(user, plan_code, cycle, country, promo_code, people=None):
    plan = Plan.objects.filter(code=plan_code, active=True).first()
    if not plan:
        return None, None, None, "Formule introuvable."
    if cycle not in ("monthly", "yearly"):
        return None, None, None, "Choisis un abonnement mensuel ou annuel."
    row = price_for(plan, country, cycle)
    if not row:
        return None, None, None, "Aucun tarif n'est défini pour ce pays."
    extra = 0
    if plan.code in FAMILY_PLANS:
        if people is None:
            extra = family_extra(Subscription.objects.filter(user=user).exclude(status="cancelled").order_by("-id").first())
        else:
            try:
                people = int(people)
            except (TypeError, ValueError):
                return None, None, None, "Nombre de personnes invalide."
            if not FAMILY_BASE <= people <= FAMILY_MAX:
                return None, None, None, f"La formule Famille va de {FAMILY_BASE} à {FAMILY_MAX} personnes."
            if people < family_in_use(user):
                return None, None, None, f"Ta famille compte déjà {family_in_use(user)} personnes (invitations comprises)."
            extra = people - FAMILY_BASE
    from django.core.cache import cache
    key = f"promo-miss:{user.pk}"
    if promo_code and cache.get(key, 0) >= PROMO_MISSES_PER_HOUR:
        return None, None, None, "Trop de codes de réduction essayés. Réessaie dans une heure."
    amount, promo, err = apply_promo(row.amount + extra * seat_price(row), row.currency, plan, promo_code)
    if err:
        if promo_code and not promo:
            # Deviner les codes (NOEL2026, PROMO50…) : 10 essais ratés par heure et par compte.
            cache.add(key, 0, 3600)
            try:
                cache.incr(key)
            except ValueError:
                cache.set(key, 1, 3600)
        return None, None, None, err
    return plan, row, (amount, promo, extra), ""


PROMO_MISSES_PER_HOUR = 10


def trial_mark(email: str) -> str:
    """Empreinte de l'adresse (sans « +étiquette », sans points chez Gmail) : gardée après la suppression du compte,
    elle empêche de reprendre un essai gratuit en recréant le compte. L'adresse elle-même n'est pas gardée."""
    local, _, domain = (email or "").strip().lower().partition("@")
    local = local.split("+", 1)[0]
    if domain in ("gmail.com", "googlemail.com"):
        local, domain = local.replace(".", ""), "gmail.com"
    return hmac.new(settings.SECRET_KEY.encode(), f"{local}@{domain}".encode(), hashlib.sha256).hexdigest()[:64]


def held_plan(user):
    """La formule ouverte en ce moment : la sienne, sinon celle que prête la famille."""
    sub = current_subscription(user)
    if sub and sub.status in ("active", "trialing", "grace") and sub.plan.code != "decouverte":
        return sub.plan
    from .family import sponsor_plan
    return sponsor_plan(user)


def begin_subscription(user, plan_code, cycle, country, promo_code, phone, method, trial=False, people=None):
    plan, row, quoted, err = quote_subscription(user, plan_code, cycle, country, promo_code, people)
    if err:
        return None, err
    # Les formules s'emboîtent : on ne remplace pas une formule par une formule plus petite qu'elle contient déjà.
    held = held_plan(user)
    if held and held.sort > plan.sort:
        return None, f"Ta formule {held.name} comprend déjà tout {plan.name}."
    amount, promo, extra = quoted
    prof = profile_of(user)
    if not prof.country_id:
        prof.country_id = country
        prof.save(update_fields=["country"])
    mark = trial_mark(user.email)
    held_sub = current_subscription(user)
    if trial and held_sub and held_sub.source == "paid" and held_sub.status == "active":
        trial = False  # un essai n'efface pas une période déjà payée
    if trial and plan.trial_days and not prof.trialed and AuditLog.objects.filter(action="trial.taken", target_id=mark).exists():
        # Compte supprimé puis recréé avec la même adresse : l'essai gratuit a déjà été donné.
        prof.trialed = True
        prof.save(update_fields=["trialed"])
    if trial and plan.trial_days and not prof.trialed and amount > 0:
        end = timezone.now() + timedelta(days=plan.trial_days)
        sub = current_subscription(user) or Subscription(user=user, payer_email=user.email, started_at=timezone.now())
        sub.plan, sub.cycle, sub.status, sub.source = plan, cycle, "trialing", "trial"
        sub.country, sub.currency, sub.price_amount = country, row.currency, amount
        sub.current_period_end, sub.cancel_at_period_end = end, False
        sub.extra_seats = extra
        sub.save()
        prof.trialed = True
        prof.save(update_fields=["trialed"])
        audit(None, "trial.taken", "email", mark)
        SubscriptionEvent.objects.create(subscription=sub, kind="trial", new=end.date().isoformat())
        return {"trial": True, "subscription": sub_public(sub)}, ""
    if promo and not take_promo(promo):
        return None, "Ce code a atteint son nombre d'utilisations."
    # Jours déjà payés sur l'ancienne formule : déduits du prix. S'ils couvrent tout, la nouvelle formule
    # s'ouvre sans payer, et le surplus la prolonge.
    credit = plan_credit(held_sub, plan, row.currency)
    if credit and amount - credit < min_due(row.currency):
        now, full = timezone.now(), row.amount + extra * seat_price(row)
        periods = max(1, credit / amount) if amount else 1 + credit / full
        old, sub = held_sub.plan.code, held_sub
        sub.plan, sub.cycle, sub.country, sub.extra_seats = plan, cycle, country, extra
        sub.price_amount = amount or full
        sub.current_period_end = now + (add_cycle(now, cycle) - now) * periods
        sub.grace_until, sub.cancel_at_period_end = None, False
        sub.save()
        SubscriptionEvent.objects.create(subscription=sub, kind="change", old=old, new=f"{plan.code}:{sub.current_period_end.date().isoformat()}", reason=f"Jours déjà payés : {credit} {row.currency}")
        notify(user, "renewal", {"plan": plan.name, "until": day_fr(sub.current_period_end), "reference": "", "amount": 0, "currency": row.currency, "status": "confirmé"})
        return {"subscription": sub_public(sub), "credit": credit}, ""
    if amount == 0:
        sub = current_subscription(user) or Subscription(user=user, payer_email=user.email, started_at=timezone.now())
        sub.plan, sub.cycle, sub.status, sub.source = plan, cycle, "active", "promo" if promo else "free"
        sub.country, sub.currency, sub.price_amount = country, row.currency, 0
        # Une formule payante offerte par un code dure une période, pas pour toujours.
        sub.current_period_end = add_cycle(timezone.now(), cycle) if promo else None
        sub.grace_until, sub.cancel_at_period_end = None, False
        sub.extra_seats = extra
        sub.save()
        return {"subscription": sub_public(sub)}, ""
    if not phone and method != "card":
        return None, "Indique le numéro Mobile Money."
    tx, err = start_payment(user=user, kind="subscription", amount=amount - credit, currency=row.currency, country=country, method_code=method, phone=phone,
                            label=f"{plan.name} · {FAMILY_BASE + extra} personnes" if extra else plan.name, plan=plan, cycle=cycle,
                            group_ref=f"seats:{extra}" if extra else "",
                            credit=credit, credit_end=held_sub.current_period_end if credit else None)
    if err:
        return None, err
    if promo:
        tx.label = f"{plan.name} · {promo.code}"
        tx.save(update_fields=["label"])
    return {"payment": public_tx(tx, full_phone=True), "instructions": instructions(tx)}, ""


def _add_seats(tx: MoneyTx):
    """Places payées en cours de période : elles s'ajoutent tout de suite, et au prochain renouvellement."""
    sub = Subscription.objects.select_related("plan").filter(user=tx.user).exclude(status="cancelled").order_by("-id").first()
    if not sub or sub.plan.code not in FAMILY_PLANS or not tx.group_ref.startswith("seats:"):
        return
    add = int(tx.group_ref[6:] or 0)
    old = sub.extra_seats
    sub.extra_seats = min(FAMILY_MAX - FAMILY_BASE, old + add)
    row = price_for(sub.plan, sub.country or "BJ", sub.cycle)
    if row:
        sub.price_amount = (sub.price_amount or row.amount) + add * seat_price(row)
    sub.save(update_fields=["extra_seats", "price_amount"])
    tx.subscription = sub
    tx.save(update_fields=["subscription"])
    SubscriptionEvent.objects.create(subscription=sub, kind="seats", old=str(FAMILY_BASE + old), new=str(FAMILY_BASE + sub.extra_seats))


def change_seats(user, people, phone, method):
    """Changer le nombre de personnes de la formule Famille en cours.
    Plus : on paie les places ajoutées pour le reste de la période (au moins un mois). Moins : tout de suite, sans remboursement."""
    sub = current_subscription(user)
    if not sub or sub.plan.code not in FAMILY_PLANS or sub.status not in ("active", "trialing", "grace"):
        return None, "Il faut la formule Famille pour ajouter des personnes."
    try:
        people = int(people)
    except (TypeError, ValueError):
        return None, "Nombre de personnes invalide."
    if not FAMILY_BASE <= people <= FAMILY_MAX:
        return None, f"La formule Famille va de {FAMILY_BASE} à {FAMILY_MAX} personnes."
    now_people = FAMILY_BASE + sub.extra_seats
    if people == now_people:
        return {"subscription": sub_public(sub)}, ""
    country = sub.country or profile_of(user).country_id or "BJ"
    row = price_for(sub.plan, country, sub.cycle)
    if not row:
        return None, "Aucun tarif n'est défini pour ce pays."
    if people < now_people:
        if people < family_in_use(user):
            return None, f"Ta famille compte déjà {family_in_use(user)} personnes. Retire d'abord des membres."
        sub.price_amount = max(0, (sub.price_amount or row.amount) - (now_people - people) * seat_price(row))
        sub.extra_seats = people - FAMILY_BASE
        sub.save(update_fields=["extra_seats", "price_amount"])
        SubscriptionEvent.objects.create(subscription=sub, kind="seats", old=str(now_people), new=str(people))
        return {"subscription": sub_public(sub)}, ""
    add = people - now_people
    if sub.status == "trialing" or sub.source != "paid":
        # Essai, formule offerte ou code : les places s'ajoutent, elles seront payées au renouvellement.
        sub.extra_seats = people - FAMILY_BASE
        sub.save(update_fields=["extra_seats"])
        SubscriptionEvent.objects.create(subscription=sub, kind="seats", old=str(now_people), new=str(people))
        return {"subscription": sub_public(sub)}, ""
    monthly = price_for(sub.plan, country, "monthly")
    left = (sub.current_period_end - timezone.now()).total_seconds() / 86400 if sub.current_period_end else 30
    months = max(1, round(left / 30.4))
    amount = add * seat_price(monthly or row) * months
    if not phone and method != "card":
        return None, "Indique le numéro Mobile Money."
    tx, err = start_payment(user=user, kind="seats", amount=amount, currency=row.currency, country=country, method_code=method, phone=phone,
                            label=f"Famille · {add} place{'s' if add > 1 else ''} en plus", plan=sub.plan, cycle=sub.cycle, group_ref=f"seats:{add}")
    if err:
        return None, err
    return {"payment": public_tx(tx, full_phone=True), "instructions": instructions(tx)}, ""


def instructions(tx: MoneyTx) -> dict:
    if tx.method_code.startswith(DIRECT):
        return {"reference": tx.reference, "status": tx.status, "amount": tx.amount, "currency": tx.currency, "method": tx.method_code,
                "phone": mask_phone(tx.phone), "test_mode": False, "hint": "Envoie l'argent au numéro affiché, puis tape la référence du SMS."}
    return {
        "reference": tx.reference, "status": tx.status, "amount": tx.amount, "currency": tx.currency,
        "method": tx.method_code, "phone": mask_phone(tx.phone), "test_mode": bool(tx.provider_id and tx.provider.mode == "test"),
        "hint": "Valide la demande sur ton téléphone. En mode test, confirme le paiement depuis cet écran." if tx.provider_id and tx.provider.mode == "test" else "Valide la demande reçue sur ton téléphone. La formule s'active à la confirmation du prestataire.",
    }


def sub_public(sub: Subscription) -> dict:
    return {
        "id": sub.id, "plan": sub.plan.code, "plan_name": sub.plan.name, "cycle": sub.cycle, "status": sub.status,
        "country": sub.country, "currency": sub.currency, "price_amount": sub.price_amount, "source": sub.source,
        "started_at": sub.started_at, "expires_at": sub.current_period_end, "grace_until": sub.grace_until,
        "cancel_at_period_end": sub.cancel_at_period_end,
        "people": FAMILY_BASE + sub.extra_seats if sub.plan.code in FAMILY_PLANS else None,
    }


def account_public(user) -> dict:
    ensure_catalog()
    prof = profile_of(user)
    sub = current_subscription(user)
    return {
        "phone": prof.phone, "phone_masked": mask_phone(prof.phone),
        "phone_verified": bool(prof.phone_verified_at), "email_verified": bool(prof.email_verified_at),
        "country": prof.country_id or "", "status": prof.status,
        "notify_email": prof.notify_email, "notify_sms": prof.notify_sms, "notify_app": prof.notify_app,
        "offers_app": prof.offers_app, "offers_email": prof.offers_email, "offers_sms": prof.offers_sms,
        "pin_reset_until": prof.pin_reset_until if prof.pin_reset_until and prof.pin_reset_until > timezone.now() else None,
        "subscription": sub_public(sub) if sub else None,
        "access": access_for(user),
    }


def grant_subscription(user, plan, cycle, days, actor, reason):
    end = timezone.now() + timedelta(days=max(1, days or 30))
    sub = Subscription.objects.filter(user=user).exclude(status="cancelled").order_by("-id").first() or Subscription(user=user, payer_email=user.email, started_at=timezone.now())
    old = sub.status if sub.pk else ""
    sub.plan, sub.cycle, sub.status, sub.source = plan, cycle, "active", "grant"
    sub.current_period_end, sub.grace_until, sub.cancel_at_period_end = end, None, False
    sub.price_amount = sub.price_amount or 0
    sub.save()
    SubscriptionEvent.objects.create(subscription=sub, kind="grant", old=old, new=plan.code, actor=actor, reason=reason)
    notify(user, "account", {"message": f"Un abonnement {plan.name} t'a été accordé jusqu'au {end.date().isoformat()}."})
    return sub


def anonymize_user(user, reason):
    user.email = f"deleted-{user.pk}@anonymized.invalid"
    user.username = user.email
    user.is_active = False
    user.set_unusable_password()
    user.save()
    prof = profile_of(user)
    prof.phone = ""
    prof.status = "anonymized"
    prof.blocked_reason = reason[:300]
    prof.phone_verified_at = None
    prof.save()
    from .models import EmergencyAlert, SyncRecord, TrustContact, Vault
    TrustContact.objects.filter(owner=user).delete()
    TrustContact.objects.filter(app_user=user).update(app_user=None, app_at=None, whatsapp_at=None)
    EmergencyAlert.objects.filter(owner=user).delete()
    SyncRecord.objects.filter(user=user).delete()
    Vault.objects.filter(user=user).update(wrapped_key="", kdf_salt="", usage_bytes=0)
    for token in OutstandingToken.objects.filter(user=user):
        BlacklistedToken.objects.get_or_create(token=token)


def run_checks():
    ensure_catalog()
    checks = []
    try:
        Country.objects.exists()
        checks.append(ServiceCheck.objects.create(service="database", ok=True, detail="Lecture possible."))
    except Exception as exc:
        checks.append(ServiceCheck.objects.create(service="database", ok=False, detail=str(exc)[:300]))
    pending = MoneyTx.objects.filter(status="pending", created_at__lt=timezone.now() - timedelta(minutes=30)).count()
    checks.append(ServiceCheck.objects.create(service="payments", ok=pending == 0, detail=f"{pending} paiement(s) en attente depuis plus de 30 min."))
    failed_mail = OutboundMessage.objects.filter(status="failed", created_at__gte=timezone.now() - timedelta(days=1)).count()
    checks.append(ServiceCheck.objects.create(service="messages", ok=failed_mail == 0, detail=f"{failed_mail} envoi(s) en échec sur 24 h."))
    last = BackupRun.objects.order_by("-started_at").first()
    old = not last or last.started_at < timezone.now() - timedelta(days=2) or not last.ok
    checks.append(ServiceCheck.objects.create(service="backup", ok=not old, detail="Aucune sauvegarde réussie récente." if old else "Dernière sauvegarde récente."))
    if old and not Incident.objects.filter(service="backup", status="open").exists():
        Incident.objects.create(title="Sauvegarde absente ou trop ancienne", service="backup", severity="warn", detail=checks[-1].detail)
    from django.db.migrations.recorder import MigrationRecorder
    applied = MigrationRecorder.Migration.objects.filter(app="sync").count()
    checks.append(ServiceCheck.objects.create(service="migrations", ok=applied > 0, detail=f"{applied} migration(s) sync appliquée(s)."))
    return checks


def dashboard(params):
    ensure_catalog()
    refresh_states()
    from django.contrib.auth import get_user_model
    User = get_user_model()
    now = timezone.now()
    start = _parse_dt(params.get("from")) or (now - timedelta(days=30))
    end = _parse_dt(params.get("to")) or now
    country = params.get("country") or ""
    currency = params.get("currency") or ""
    plan = params.get("plan") or ""
    users = User.objects.all()
    if country:
        users = users.filter(profile__country_id=country)
    subs = Subscription.objects.select_related("plan")
    txs = MoneyTx.objects.all()
    if country:
        subs = subs.filter(country=country)
        txs = txs.filter(country=country)
    if currency:
        txs = txs.filter(currency=currency)
        subs = subs.filter(currency=currency)
    if plan:
        subs = subs.filter(plan__code=plan)
        txs = txs.filter(plan__code=plan)
    period_users = users.filter(date_joined__gte=start, date_joined__lte=end)
    active_users = users.filter(is_active=True, last_login__gte=now - timedelta(days=30)).count()
    paying = subs.filter(status__in=["active", "trialing", "grace"], source="paid").count()
    by_country = list(Profile.objects.exclude(country=None).values("country").annotate(n=Count("id")).order_by("-n"))
    by_plan = list(subs.filter(status__in=["active", "trialing", "grace"]).values("plan__code").annotate(n=Count("id")))
    sub_counts = {row["status"]: row["n"] for row in subs.values("status").annotate(n=Count("id"))}
    platform = txs.filter(fund="platform", status="succeeded")
    revenue = list(platform.values("currency").annotate(gross=Sum("amount"), fees=Sum("fee")))
    group = list(txs.filter(fund="group", status="succeeded").values("currency").annotate(gross=Sum("amount"), fees=Sum("fee")))
    mrr = []
    for row in subs.filter(status="active", source__in=["paid", "grant"]).values("currency", "cycle").annotate(total=Sum("price_amount")):
        monthly = row["total"] if row["cycle"] == "monthly" else (row["total"] or 0) // 12
        mrr.append({"currency": row["currency"], "cycle": row["cycle"], "amount": monthly})
    mrr_sum = {}
    for row in mrr:
        mrr_sum[row["currency"]] = mrr_sum.get(row["currency"], 0) + row["amount"]
    pay_counts = {row["status"]: row["n"] for row in txs.filter(created_at__gte=start, created_at__lte=end).values("status").annotate(n=Count("id"))}
    ended = subs.filter(current_period_end__gte=start, current_period_end__lte=end).count()
    renewed = SubscriptionEvent.objects.filter(kind="paid", at__gte=start, at__lte=end).count()
    cancelled = subs.filter(status="cancelled").count()
    base = max(1, subs.exclude(status="cancelled").count() + cancelled)
    from .models import SyncRecord
    usage = list(SyncRecord.objects.values("table").annotate(n=Count("id")).order_by("-n")[:12])
    alerts = []
    for inc in Incident.objects.filter(status="open").order_by("-opened_at")[:8]:
        alerts.append({"kind": "incident", "title": inc.title, "severity": inc.severity})
    stuck = MoneyTx.objects.filter(status="pending", created_at__lt=now - timedelta(minutes=30)).count()
    if stuck:
        alerts.append({"kind": "payments", "title": f"{stuck} paiement(s) bloqué(s)", "severity": "warn"})
    failed_day = MoneyTx.objects.filter(status="failed", created_at__gte=now - timedelta(hours=24)).count()
    if failed_day >= 3:
        # Plusieurs échecs le même jour : souvent un souci chez un prestataire de paiement.
        alerts.append({"kind": "payments_failed", "title": f"{failed_day} paiements échoués en 24 h : vérifie les prestataires", "severity": "warn"})
    days = []
    # Jours comptés dans le fuseau du serveur, comme TruncDate plus bas (sinon un paiement à 23 h 55 UTC tombe hors courbe).
    cursor = timezone.localtime(start).date()
    last = timezone.localtime(end).date()
    while cursor <= last and len(days) < 90:
        days.append(cursor.isoformat())
        cursor += timedelta(days=1)

    def day_key(value):
        if isinstance(value, datetime):
            return value.date().isoformat()
        return value.isoformat()

    signup_map = {day_key(row["day"]): row["n"] for row in period_users.annotate(day=TruncDate("date_joined")).values("day").annotate(n=Count("id"))}
    revenue_map: dict[str, dict[str, int]] = {}
    for row in platform.filter(created_at__gte=start, created_at__lte=end).annotate(day=TruncDate("created_at")).values("day", "currency").annotate(amount=Sum("amount")):
        revenue_map.setdefault(row["currency"], {})[day_key(row["day"])] = row["amount"] or 0
    curve_currency = max(revenue_map, key=lambda code: sum(revenue_map[code].values())) if revenue_map else "XOF"
    curves = [{"date": day, "inscriptions": signup_map.get(day, 0), "montant": revenue_map.get(curve_currency, {}).get(day, 0)} for day in days]
    from django.db.models.functions import TruncMonth
    first = timezone.localtime(now).date().replace(day=1)
    for _ in range(5):
        first = (first - timedelta(days=1)).replace(day=1)
    revenue_months = [
        {"month": day_key(row["month"])[:7], "plan": row["plan__code"] or "autre", "currency": row["currency"], "amount": row["amount"] or 0}
        for row in platform.filter(created_at__date__gte=first).annotate(month=TruncMonth("created_at")).values("month", "plan__code", "currency").annotate(amount=Sum("amount")).order_by("month")
    ]
    return {
        "from": start, "to": end,
        "users": {"total": users.count(), "active": active_users, "inactive": users.filter(is_active=False).count(), "new": period_users.count()},
        "subscribers": paying,
        "by_country": by_country, "by_plan": by_plan,
        "subscriptions": sub_counts,
        "revenue": [{"currency": r["currency"], "gross": r["gross"] or 0, "fees": r["fees"] or 0, "net": (r["gross"] or 0) - (r["fees"] or 0)} for r in revenue],
        "group_funds": [{"currency": r["currency"], "gross": r["gross"] or 0, "fees": r["fees"] or 0} for r in group],
        "mrr": [{"currency": c, "amount": a} for c, a in mrr_sum.items()],
        "arr": [{"currency": c, "amount": a * 12} for c, a in mrr_sum.items()],
        "payments": {"succeeded": pay_counts.get("succeeded", 0), "failed": pay_counts.get("failed", 0), "pending": pay_counts.get("pending", 0), "declared": pay_counts.get("declared", 0)},
        "renewal_rate": round(renewed / ended, 3) if ended else None,
        "churn_rate": round(cancelled / base, 3),
        "usage": usage,
        "alerts": alerts,
        "curves": {"currency": curve_currency, "days": curves},
        "revenue_months": revenue_months,
    }


def _parse_dt(raw):
    if not raw:
        return None
    from django.utils.dateparse import parse_date, parse_datetime
    dt = parse_datetime(raw)
    if dt:
        return dt if timezone.is_aware(dt) else timezone.make_aware(dt)
    d = parse_date(raw)
    if d:
        return timezone.make_aware(datetime(d.year, d.month, d.day))
    return None


def report_rows(kind, params):
    data = dashboard(params)
    if kind == "activity":
        return [["indicateur", "valeur"], ["utilisateurs", data["users"]["total"]], ["nouveaux", data["users"]["new"]], ["abonnes", data["subscribers"]]]
    if kind == "signups":
        from django.contrib.auth import get_user_model
        rows = [["email", "inscrit", "actif"]]
        for u in get_user_model().objects.order_by("-date_joined")[:1000]:
            rows.append([u.email, u.date_joined.isoformat(), "oui" if u.is_active else "non"])
        return rows
    if kind == "subscriptions":
        rows = [["email", "formule", "statut", "fin", "devise", "montant"]]
        for s in Subscription.objects.select_related("plan", "user").order_by("-id")[:2000]:
            rows.append([s.payer_email, s.plan.code, s.status, s.current_period_end.isoformat() if s.current_period_end else "", s.currency, s.price_amount])
        return rows
    if kind == "revenue":
        return [["devise", "brut", "frais", "net"]] + [[r["currency"], r["gross"], r["fees"], r["net"]] for r in data["revenue"]]
    if kind == "payments":
        rows = [["reference", "fonds", "type", "statut", "montant", "frais", "devise", "pays", "prestataire"]]
        for tx in MoneyTx.objects.select_related("provider").order_by("-id")[:5000]:
            rows.append([tx.reference, tx.fund, tx.kind, tx.status, tx.amount, tx.fee, tx.currency, tx.country, tx.provider.code if tx.provider_id else ""])
        return rows
    if kind == "refunds":
        rows = [["reference", "montant", "devise", "fonds"]]
        for tx in MoneyTx.objects.filter(status="refunded").order_by("-id")[:2000]:
            rows.append([tx.reference, tx.amount, tx.currency, tx.fund])
        return rows
    if kind == "fees":
        rows = [["prestataire", "frais"]]
        for row in MoneyTx.objects.filter(status="succeeded").values("provider__code").annotate(fees=Sum("fee")):
            rows.append([row["provider__code"] or "", row["fees"] or 0])
        return rows
    if kind == "countries":
        return [["pays", "utilisateurs"]] + [[r["country"], r["n"]] for r in data["by_country"]]
    if kind == "features":
        return [["table", "enregistrements"]] + [[r["table"], r["n"]] for r in data["usage"]]
    if kind == "cancellations":
        rows = [["email", "formule", "fin"]]
        for s in Subscription.objects.select_related("plan").filter(status="cancelled").order_by("-id")[:2000]:
            rows.append([s.payer_email, s.plan.code, s.current_period_end.isoformat() if s.current_period_end else ""])
        return rows
    return None


def provider_public(p: PaymentProvider) -> dict:
    return {
        "id": p.id, "code": p.code, "name": p.name, "mode": p.mode, "active": p.active, "countries": p.countries,
        "fee_percent": float(p.fee_percent), "fee_fixed": p.fee_fixed, "avg_confirm_seconds": p.avg_confirm_seconds,
        "secret_set": bool(p.secret_enc), "secret_hint": p.secret_hint, "webhook_set": bool(p.webhook_enc), "webhook_hint": p.webhook_hint,
    }


def open_account_request(user, kind, note):
    AccountRequest.objects.create(user=user, kind=kind, note=note[:300])
    prof = profile_of(user)
    prof.status = "deletion_requested" if kind == "deletion" else "closure_requested"
    prof.save(update_fields=["status"])
    notify(user, "account", {"message": "Ta demande a été transmise à l'administration. Ton coffre reste sous ton contrôle en attendant."})
