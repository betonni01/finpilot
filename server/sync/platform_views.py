"""API utilisateur (abonnement, paiement, sécurité) et back-office /api/pilotage/."""
import csv
from datetime import timedelta
import hmac

from django.conf import settings
import hashlib
import io
import re
import logging

from django.contrib.auth import get_user_model, password_validation
from django.contrib.auth.hashers import make_password
from django.core.exceptions import ValidationError
from django.db.models import Q
from django.http import HttpResponse, HttpResponseRedirect
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework_simplejwt.tokens import RefreshToken

from .accounts import _create_reset
from .card import CARD_PROVIDER, CardError, app_url_ok, start_checkout, refresh as card_refresh
from .platform_models import (
    AccountRequest, AdminMembership, AdminRole, AuditLog, BackupRun, Country, DeviceSession,
    FeatureFlag, Incident, LegalDoc, MoneyTx, NotifTemplate, OutboundMessage, PayMethod,
    LoginAttempt, PaymentProvider, Plan, PlanPrice, PromoCode, Subscription, SubscriptionEvent, Ticket,
    TicketMessage, UserNote,
)
from .platform_ops import (
    DIRECT, DIRECT_COUNTRY, DIRECT_OPS, MAX_AMOUNT, PROOF_BLOCKED,
    access_for, account_public, anonymize_user, audit, begin_subscription, check_proof, client_ip, config,
    current_subscription, dashboard, declare_direct, dev_codes, direct_accounts, ensure_catalog, grant_subscription, has_perm,
    gate_login, instructions, issue_code, mask_phone, member_of, mfa_token_for, mfa_token_ok, new_totp_secret,
    note_login_failure, note_login_success,
    notify, open_account_request, plan_credit, price_for, profile_of, provider_public, public_tx, report_rows,
    new_reference, otpauth_uri, revoke_jti, run_checks, settle, start_payment, sub_public, take_code, test_payments_allowed, token_portal, totp_ok, totp_take,
)
from .secrets import hint, open_secret, seal
from .throttles import AuthThrottle

User = get_user_model()
log = logging.getLogger("finpilot.portal")


def _err(msg, status=400, code=""):
    body = {"detail": msg}
    if code:
        # Le code dit à l'interface quoi faire : « session » = revenir à la connexion, « mfa » = redemander le code.
        body["code"] = code
    return Response(body, status=status)


def wrong_portal(request, expected, msg):
    """Jeton valable mais émis pour un autre espace (application, service client, activation) : on le note pour
    comprendre d'où il vient, et l'interface renvoie vers la connexion au lieu d'afficher un espace vide."""
    log.warning("jeton refusé : espace attendu %s, reçu %r, chemin %s, compte %s", expected, token_portal(request) or "app", request.path, request.user.pk)
    return _err(msg, 403, "session")


def guard(request, perm):
    ensure_catalog()
    if not request.user.is_authenticated:
        return None, _err("Connexion requise.", 401, "session")
    if token_portal(request) != "admin":
        return None, wrong_portal(request, "admin", "Connexion au portail d'administration requise.")
    member = member_of(request.user)
    if not member or not member.active or not admin_allowed(member):
        return None, _err("Accès réservé à l'administration.", 403, "session")
    if perm and not has_perm(member, perm):
        return None, _err("Permission insuffisante pour cette opération.", 403, "perm")
    cfg = config()
    write = request.method not in ("GET", "HEAD")
    if member.totp_enabled:
        if not mfa_token_ok(request.user, request.headers.get("X-Finpilot-Mfa", "")):
            return None, _err("Confirmation MFA requise.", 403, "mfa")
    elif cfg.require_admin_mfa and write and request.path.rstrip("/").split("/")[-1] not in ("setup", "confirm", "verify"):
        return None, _err("Active la double authentification avant de modifier la plateforme.", 403)
    return member, None


def admin_allowed(member) -> bool:
    """Un compte qui n'a que des droits du service client n'entre pas dans l'administration."""
    from .platform_ops import DESK_PERMS
    if member.role.code == "super":
        return True
    return any(p not in DESK_PERMS for p in (member.role.permissions or []))


def portal_allowed(member, portal) -> bool:
    if portal == "support":
        return has_perm(member, "desk.view")
    return admin_allowed(member)


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([AuthThrottle])
def pilot_login(request):
    """Connexion réservée au portail. Le jeton de l'application utilisateur est refusé partout ensuite."""
    return portal_login(request, "admin")


ENROLL_HOURS = 48


def _code_hash(code: str) -> str:
    clean = "".join(ch for ch in str(code).upper() if ch.isalnum())
    return hmac.new(settings.SECRET_KEY.encode(), f"enroll:{clean}".encode(), hashlib.sha256).hexdigest()


def new_enroll_code(member) -> dict:
    """Nouveau code d'activation pour ce compte : montré une seule fois à l'administrateur qui le transmet."""
    import secrets as _s
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    raw = "".join(_s.choice(alphabet) for _ in range(12))
    member.enroll_hash = _code_hash(raw)
    member.enroll_until = timezone.now() + timedelta(hours=ENROLL_HOURS)
    member.save(update_fields=["enroll_hash", "enroll_until"])
    return {"activation_code": f"{raw[:4]}-{raw[4:8]}-{raw[8:]}", "activation_until": member.enroll_until}


def _enroll_ok(member, given: str) -> bool:
    if not given:
        return False
    if member.enroll_hash and member.enroll_until and member.enroll_until > timezone.now():
        if hmac.compare_digest(_code_hash(given), member.enroll_hash):
            return True
    key = settings.FINPILOT_ADMIN_ENROLL_KEY
    return bool(key) and hmac.compare_digest(given.encode(), key.encode())


def portal_login(request, portal):
    """Connexion à un espace de l'équipe (« admin » ou « support ») : mot de passe + double authentification.
    Le jeton reçu porte le nom de l'espace et n'ouvre que lui."""
    from .identity import auth_secret, normalize_login
    username = normalize_login(str(request.data.get("username") or request.data.get("email") or ""))
    password = str(request.data.get("password") or "")
    blocked = gate_login(username, client_ip(request)) if username else ""
    if blocked:
        return _err(blocked, 429)
    user = User.objects.filter(username=username, is_active=True).first()
    # Le compte a pu être créé depuis l'application, qui n'envoie qu'un dérivé du mot de passe.
    if not user or not (user.check_password(password) or user.check_password(auth_secret(password, username))):
        note_login_failure(request, username)
        return _err("Identifiants refusés.", 401)
    ensure_catalog()
    member = member_of(user)
    if not member or not member.active or not portal_allowed(member, portal):
        note_login_failure(request, username)
        return _err("Identifiants refusés.", 401)
    if not member.totp_enabled:
        # Le mot de passe seul ne suffit pas pour activer la double authentification : il faut aussi la clé
        # d'activation réglée sur le serveur (Render › Environment). Un mot de passe volé ne donne donc pas l'admin.
        # Le code d'activation vient de l'administrateur (un par compte, 48 h) ; la clé FINPILOT_ADMIN_ENROLL_KEY
        # de Render sert encore au tout premier compte.
        given = str(request.data.get("enroll_key") or "").strip()
        if not given:
            return Response({"detail": "Saisis le code d'activation donné par ton administrateur.", "need_enroll_key": True, "code": "enroll"}, status=401)
        if not _enroll_ok(member, given):
            note_login_failure(request, username)
            return _err("Code d'activation incorrect ou expiré. Demande un nouveau code à ton administrateur.", 401, code="enroll")
        secret = new_totp_secret()
        member.totp_pending_enc = seal(secret)
        member.save(update_fields=["totp_pending_enc"])
        refresh = RefreshToken.for_user(user)
        refresh["portal"] = "enroll"
        refresh["target"] = portal
        return Response({
            "enrollment": True,
            "access": str(refresh.access_token),
            "secret": secret,
            "otpauth": otpauth_uri(user.email or user.username, secret),
            "email": user.email or user.username,
        })
    code = request.data.get("code", "")
    if not str(code).strip():
        return _err("Code d'authentification requis.", 401)
    if not totp_take(user, open_secret(member.totp_enc), code):
        note_login_failure(request, username)
        return _err("Code incorrect.", 401)
    refresh = RefreshToken.for_user(user)
    refresh["portal"] = portal
    note_login_success(request, username, str(refresh))
    return Response({
        "access": str(refresh.access_token),
        "refresh": str(refresh),
        "email": user.email or user.username,
        "mfa": mfa_token_for(user),
    })


# ------------------------------------------------------------------ utilisateur : catalogue et abonnement
@api_view(["GET"])
def billing_catalog(request):
    ensure_catalog()
    country = request.query_params.get("country") or (profile_of(request.user).country_id or "CI")
    plans = []
    for plan in Plan.objects.filter(active=True):
        prices = []
        for cycle in ("monthly", "yearly"):
            row = price_for(plan, country, cycle)
            if row:
                prices.append({"cycle": cycle, "amount": row.amount, "currency": row.currency, "country": country})
        if prices:
            plans.append({"code": plan.code, "name": plan.name, "description": plan.description, "trial_days": plan.trial_days, "grace_days": plan.grace_days, "features": plan.features, "limits": plan.limits, "prices": prices})
    methods = []
    for m in PayMethod.objects.select_related("provider").filter(country_id=country, active=True, provider__active=True):
        if m.provider.mode == "test" and not test_payments_allowed(request.user):
            continue
        methods.append({"code": m.code, "label": m.label, "provider": m.provider.code, "mode": m.provider.mode})
    countries = [{"code": c.code, "name": c.name, "currency": c.currency, "dial": c.dial, "languages": c.languages} for c in Country.objects.filter(active=True)]
    return Response({"country": country, "countries": countries, "plans": plans, "methods": methods,
                     # Clé à part : seulement pour payer sa formule, jamais une tontine (et ignorée des anciennes versions de l'app).
                     "direct": direct_accounts() if country == DIRECT_COUNTRY else []})


@api_view(["GET"])
def billing_me(request):
    sub = current_subscription(request.user)
    history = [sub_public(s) for s in Subscription.objects.filter(user=request.user).select_related("plan").order_by("-id")[:30]]
    payments = [public_tx(t) for t in MoneyTx.objects.filter(user=request.user).select_related("provider", "plan").order_by("-id")[:50]]
    events = [{"kind": e.kind, "old": e.old, "new": e.new, "at": e.at, "reason": e.reason} for e in SubscriptionEvent.objects.filter(subscription__user=request.user).order_by("-at")[:40]]
    # Ce que valent les jours déjà payés si la personne change de formule (0 pour garder la même).
    credit = plan_credit(sub, None, sub.currency) if sub else 0
    return Response({"subscription": sub_public(sub) if sub else None, "credit": credit, "history": history, "payments": payments, "events": events, "access": access_for(request.user), "profile": account_public(request.user)})


@api_view(["POST"])
def billing_subscribe(request):
    result, err = begin_subscription(
        request.user, str(request.data.get("plan", "")), str(request.data.get("cycle", "monthly")),
        str(request.data.get("country", "") or profile_of(request.user).country_id or ""),
        str(request.data.get("promo", "")), str(request.data.get("phone", "")), str(request.data.get("method", "")),
        trial=bool(request.data.get("trial")), people=request.data.get("people"),
    )
    if err:
        return _err(err, 409 if "déjà" in err else 400)
    if result.get("payment"):
        tx = MoneyTx.objects.select_related("provider").get(reference=result["payment"]["reference"])
        err = _card_redirect(request, tx, result)
        if err:
            return _err(err, 502)
    return Response(result, status=201)


@api_view(["POST"])
def billing_seats(request):
    """Formule Famille : changer le nombre de personnes (ajouter des places se paie, en retirer est immédiat)."""
    from .platform_ops import change_seats
    result, err = change_seats(request.user, request.data.get("people"), str(request.data.get("phone", "")), str(request.data.get("method", "")))
    if err:
        return _err(err)
    if result.get("payment"):
        tx = MoneyTx.objects.select_related("provider").get(reference=result["payment"]["reference"])
        err = _card_redirect(request, tx, result)
        if err:
            return _err(err, 502)
        return Response(result, status=201)
    return Response(result)


def _card_redirect(request, tx, result) -> str:
    """Carte bancaire : prépare la page de paiement FedaPay et ajoute son adresse aux instructions."""
    if not tx.provider_id or tx.provider.code != CARD_PROVIDER:
        return ""
    try:
        url = start_checkout(tx, request.build_absolute_uri("/"), str(request.data.get("return_to", "")))
    except CardError as e:
        settle(tx, "failed", reason=str(e))
        return str(e)
    result.setdefault("instructions", {})
    result["instructions"]["redirect_url"] = url
    result["instructions"]["hint"] = "Tu vas être envoyé sur la page sécurisée de paiement par carte."
    return ""


@api_view(["GET"])
@permission_classes([AllowAny])
def payment_return(request, ref):
    """Retour depuis la page de paiement par carte : on vérifie le statut, puis on renvoie vers l'app."""
    tx = MoneyTx.objects.select_related("provider").filter(reference=ref).first()
    if tx and tx.provider_id and tx.provider.code == CARD_PROVIDER:
        try:
            card_refresh(tx)
        except CardError:
            pass
    to = str(request.query_params.get("to", ""))
    page = "abonnement" if not tx or tx.kind == "subscription" else "famille" if tx.kind == "family_pot" else "cotisations"
    if app_url_ok(to):
        return HttpResponseRedirect(f"{to.rstrip('/')}/#/{page}" + (f"?paiement={tx.reference}" if tx else ""))
    return HttpResponse("Paiement reçu. Tu peux revenir dans FINPILOT.", content_type="text/plain; charset=utf-8")


@api_view(["POST"])
def billing_cancel(request):
    sub = current_subscription(request.user)
    if not sub or sub.status not in ("active", "trialing", "grace"):
        return _err("Aucun abonnement actif.")
    sub.cancel_at_period_end = True
    sub.save(update_fields=["cancel_at_period_end"])
    SubscriptionEvent.objects.create(subscription=sub, kind="cancel_request", reason=str(request.data.get("reason", ""))[:300])
    return Response(sub_public(sub))


# ------------------------------------------------------------------ paiements
@api_view(["GET", "POST"])
def payments(request):
    if request.method == "GET":
        return Response({"payments": [public_tx(t) for t in MoneyTx.objects.filter(user=request.user).select_related("provider").order_by("-id")[:100]]})
    kind = str(request.data.get("kind", "contribution"))
    if kind not in ("tontine", "contribution"):
        return _err("Type de paiement invalide.")
    try:
        amount = int(request.data.get("amount"))
        expected = request.data.get("expected")
        expected = int(expected) if expected not in (None, "") else None
    except (TypeError, ValueError):
        return _err("Montant invalide.")
    tx, err = start_payment(
        user=request.user, kind=kind, amount=amount, currency=str(request.data.get("currency", "XOF")),
        country=str(request.data.get("country", "")), method_code=str(request.data.get("method", "")),
        phone=str(request.data.get("phone", "")), label=str(request.data.get("label", ""))[:80],
        group_ref=str(request.data.get("group_ref", ""))[:64], idempotency=str(request.data.get("idempotency", ""))[:64],
        expected=expected, allow_partial=bool(request.data.get("allow_partial", True)),
    )
    if err:
        status = 409 if "déjà" in err else 400
        return _err(err, status)
    result = {"payment": public_tx(tx, full_phone=True), "instructions": instructions(tx)}
    err = _card_redirect(request, tx, result)
    if err:
        return _err(err, 502)
    return Response(result, status=201)


@api_view(["POST"])
def payment_declare(request):
    try:
        amount = int(request.data.get("amount"))
    except (TypeError, ValueError):
        return _err("Montant invalide.")
    if not 0 < amount <= MAX_AMOUNT:
        return _err("Montant invalide.")
    kind = str(request.data.get("kind", "contribution"))
    if kind not in ("tontine", "contribution"):  # une formule se paie par /billing/subscribe/
        return _err("Type invalide.")
    country = str(request.data.get("country", "")) or (profile_of(request.user).country_id or "")
    tx = MoneyTx.objects.create(
        reference=new_reference(),
        user=request.user, payer_email=request.user.email, kind=kind, fund="group",
        status="declared", amount=amount, currency=re.sub(r"[^A-Z]", "", str(request.data.get("currency", "XOF")).upper())[:3] or "XOF", country=country[:2],
        phone=str(request.data.get("phone", ""))[:24], label=str(request.data.get("label", "Paiement hors application"))[:80],
        group_ref=str(request.data.get("group_ref", ""))[:64], declared=True, provider_ref=str(request.data.get("provider_ref", ""))[:80],
    )
    notify(request.user, "payment", {"reference": tx.reference, "amount": tx.amount, "currency": tx.currency, "status": "déclaré, en attente de vérification", "label": tx.label})
    return Response(public_tx(tx), status=201)


@api_view(["POST"])
def payment_sent(request, ref):
    """Paiement direct d'une formule : « J'ai envoyé », avec la référence du SMS."""
    tx, err = declare_direct(request.user, ref, request.data.get("sms_ref"))
    if err:
        return _err(err)
    return Response(public_tx(tx))


@api_view(["GET"])
def payment_detail(request, ref):
    tx = MoneyTx.objects.filter(reference=ref, user=request.user).select_related("provider").first()
    if not tx:
        return _err("Introuvable.", 404)
    if tx.provider_id and tx.provider.code == CARD_PROVIDER:
        try:
            card_refresh(tx)
        except CardError:
            pass
    return Response(public_tx(tx))


@api_view(["POST"])
def payment_simulate(request, ref):
    tx = MoneyTx.objects.select_related("provider").filter(reference=ref, user=request.user).first()
    if not tx:
        return _err("Introuvable.", 404)
    if not tx.provider_id or tx.provider.mode != "test" or not test_payments_allowed(request.user):
        return _err("La simulation n'existe qu'en mode test.", 403)
    if tx.status not in ("pending", "declared"):
        return Response(public_tx(tx))
    settle(tx, "succeeded", provider_ref="TEST-" + tx.reference)
    tx.refresh_from_db()
    return Response(public_tx(tx))


@api_view(["POST"])
def payment_cancel(request, ref):
    tx = MoneyTx.objects.filter(reference=ref, user=request.user, status="pending").first()
    if not tx:
        return _err("Aucun paiement en attente.", 404)
    settle(tx, "cancelled")
    return Response(public_tx(tx))


@api_view(["GET"])
def payment_receipt(request, ref):
    tx = MoneyTx.objects.filter(reference=ref, user=request.user, status="succeeded").select_related("provider", "plan").first()
    if not tx or not hasattr(tx, "receipt"):
        return _err("Reçu indisponible.", 404)
    return Response({"number": tx.receipt.number, "issued_at": tx.receipt.issued_at, "payment": public_tx(tx)})


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([])
def payment_hook(request, code):
    ensure_catalog()
    provider = PaymentProvider.objects.filter(code=code, active=True).first()
    if not provider:
        return _err("Prestataire inconnu.", 404)
    if code == CARD_PROVIDER:
        # Le contenu de la notification n'est pas cru : on redemande le statut à FedaPay.
        entity = request.data.get("entity") if isinstance(request.data, dict) else None
        tid = str((entity or {}).get("id", "")) if isinstance(entity, dict) else ""
        tx = MoneyTx.objects.select_related("provider").filter(provider=provider, provider_ref=tid).first() if tid.isdigit() else None
        if not tx:
            return Response({"ok": True})
        try:
            card_refresh(tx)
        except CardError:
            return _err("Vérification impossible pour le moment.", 503)
        return Response({"ok": True, "status": tx.status})
    secret = open_secret(provider.webhook_enc)
    digest = hmac.new(secret.encode(), request.body or b"", hashlib.sha256).hexdigest() if secret else ""
    given = request.headers.get("X-Finpilot-Signature", "")
    if not secret or not hmac.compare_digest(digest, given):
        return _err("Signature de notification invalide.", 403)
    ref = str(request.data.get("reference", ""))
    tx = MoneyTx.objects.filter(reference=ref, provider=provider).first()
    if not tx:
        return _err("Transaction inconnue.", 404)
    status = str(request.data.get("status", "")).lower()
    mapped = {"success": "succeeded", "succeeded": "succeeded", "failed": "failed", "cancelled": "cancelled", "pending": "pending"}.get(status)
    if not mapped:
        return _err("Statut inconnu.")
    if mapped == "succeeded":
        # Un paiement confirmé pour un autre montant ou une autre devise que prévu n'active rien : on le met en litige.
        try:
            paid = int(request.data["amount"]) if "amount" in request.data else tx.amount
        except (TypeError, ValueError):
            paid = -1
        cur = str(request.data.get("currency", tx.currency)).upper()
        if paid != tx.amount or cur != tx.currency.upper():
            tx.disputed, tx.dispute_note = True, f"Montant notifié {paid} {cur}, attendu {tx.amount} {tx.currency}."[:300]
            tx.save(update_fields=["disputed", "dispute_note"])
            audit(None, "payment.mismatch", "payment", tx.reference, after={"paid": paid, "currency": cur})
            return Response({"ok": True, "status": tx.status, "disputed": True})
    if mapped != "pending":
        settle(tx, mapped, provider_ref=str(request.data.get("provider_ref", ""))[:80])
    tx.refresh_from_db()
    return Response({"ok": True, "status": tx.status})


# ------------------------------------------------------------------ sécurité du compte
@api_view(["GET", "PATCH"])
def auth_profile(request):
    prof = profile_of(request.user)
    if request.method == "PATCH":
        if "phone" in request.data:
            from .identity import is_phone, normalize_login
            raw = str(request.data.get("phone", "")).strip()
            phone = normalize_login(raw) if raw else ""
            if phone and not is_phone(phone):
                return _err("Numéro invalide. Écris-le avec l'indicatif du pays, par exemple +229 01 97 12 34 56.")
            if phone != prof.phone:
                prof.phone = phone
                prof.phone_verified_at = None
                prof.notify_sms = False
        if "country" in request.data:
            code = str(request.data.get("country", ""))[:2]
            if code and not Country.objects.filter(pk=code, active=True).exists():
                return _err("Pays inconnu.")
            prof.country_id = code or None
        for key in ("notify_email", "notify_sms", "notify_app", "offers_app"):
            if key in request.data:
                setattr(prof, key, bool(request.data.get(key)))
        # Offres par e-mail ou SMS : accord explicite, daté (preuve du consentement).
        for key in ("offers_email", "offers_sms"):
            if key in request.data:
                on = bool(request.data.get(key))
                if on and not getattr(prof, key):
                    prof.offers_at = timezone.now()
                setattr(prof, key, on)
        if prof.notify_sms and not prof.phone_verified_at:
            prof.notify_sms = False
        if prof.offers_sms and not prof.phone_verified_at:
            return _err("Vérifie d'abord ton numéro pour recevoir des offres par SMS.")
        prof.save()
    return Response(account_public(request.user))


@api_view(["POST"])
def verify_email(request):
    from .platform_ops import codes_left
    if not codes_left(request.user, "email"):
        return _err("Trop de codes demandés. Réessaie dans une heure.", 429)
    code = issue_code(request.user, "email", digits=6)
    notify(request.user, "security", {"message": f"Code de vérification de l'adresse : {code}. Il expire dans 15 minutes."}, ("email",), force=True)
    out = {"sent": True}
    if dev_codes():
        out["dev_code"] = code
    return Response(out)


@api_view(["POST"])
def verify_email_confirm(request):
    if not take_code(request.user, "email", request.data.get("code", "")):
        return _err("Code invalide ou expiré.")
    prof = profile_of(request.user)
    prof.email_verified_at = timezone.now()
    prof.save(update_fields=["email_verified_at"])
    return Response(account_public(request.user))


# Codes SMS : au plus 5 par heure et par compte, 8 par jour vers un même numéro (chaque SMS coûte).
SMS_PER_HOUR, SMS_PER_NUMBER_DAY = 5, 8


@api_view(["POST"])
def verify_phone(request):
    from .identity import is_phone
    from .sms import sms_enabled
    prof = profile_of(request.user)
    if not prof.phone and is_phone(request.user.username):
        prof.phone = request.user.username  # compte créé avec son numéro
        prof.save(update_fields=["phone"])
    if not prof.phone:
        return _err("Enregistre d'abord un numéro.")
    now = timezone.now()
    from .platform_models import VerifyCode
    if VerifyCode.objects.filter(user=request.user, purpose="phone", created_at__gte=now - timedelta(hours=1)).count() >= SMS_PER_HOUR:
        return _err("Trop de codes demandés. Réessaie dans une heure.", 429)
    tail = mask_phone(prof.phone)
    if OutboundMessage.objects.filter(channel="sms", kind="security", destination=tail, created_at__gte=now - timedelta(days=1)).count() >= SMS_PER_NUMBER_DAY:
        return _err("Trop de codes envoyés à ce numéro aujourd'hui. Réessaie demain.", 429)
    code = issue_code(request.user, "phone", digits=6)
    # Le SMS de vérification part même si la préférence SMS est encore coupée.
    notify(request.user, "security", {"message": f"Code FINPILOT : {code}. Ne le donne à personne."}, ("sms",), force=True)
    out = {"sent": sms_enabled(), "phone": tail}
    if not sms_enabled():
        out["detail"] = "L'envoi de SMS n'est pas encore ouvert. La vérification du numéro arrive bientôt."
    if dev_codes():
        out["dev_code"] = code
    return Response(out)


@api_view(["POST"])
def verify_phone_confirm(request):
    if not take_code(request.user, "phone", request.data.get("code", "")):
        return _err("Code invalide ou expiré.")
    prof = profile_of(request.user)
    # Un numéro vérifié appartient à un seul compte : le dernier qui prouve le recevoir le garde.
    type(prof).objects.filter(phone=prof.phone, phone_verified_at__isnull=False).exclude(pk=prof.pk).update(phone_verified_at=None, notify_sms=False)
    prof.phone_verified_at = timezone.now()
    prof.save(update_fields=["phone_verified_at"])
    return Response(account_public(request.user))


@api_view(["POST"])
def pin_reset(request):
    channel = "sms" if str(request.data.get("channel", "email")) == "sms" else "email"
    prof = profile_of(request.user)
    if channel == "sms" and not prof.phone_verified_at:
        return _err("Vérifie d'abord le numéro de téléphone.")
    if channel == "email" and not prof.email_verified_at:
        return _err("Vérifie d'abord l'adresse e-mail.")
    from .platform_ops import codes_left, sms_budget_ok
    if not codes_left(request.user, "pin") or (channel == "sms" and not sms_budget_ok(request.user)):
        return _err("Trop de codes demandés. Réessaie dans une heure.", 429)
    code = issue_code(request.user, "pin", digits=6)
    notify(request.user, "security", {"message": f"Code de renouvellement du PIN : {code}"}, (channel,), force=True)
    out = {"sent": True}
    if dev_codes():
        out["dev_code"] = code
    return Response(out)


@api_view(["POST"])
def pin_reset_confirm(request):
    if not take_code(request.user, "pin", request.data.get("code", "")):
        return _err("Code invalide ou expiré.")
    prof = profile_of(request.user)
    prof.pin_reset_until = timezone.now() + __import__("datetime").timedelta(minutes=15)
    prof.save(update_fields=["pin_reset_until"])
    return Response(account_public(request.user))


@api_view(["GET"])
def sessions(request):
    rows = DeviceSession.objects.filter(user=request.user).order_by("-last_seen")[:30]
    return Response({"sessions": [{"jti": s.jti, "device": s.device, "ip": s.ip, "created_at": s.created_at, "last_seen": s.last_seen, "revoked": s.revoked} for s in rows]})


@api_view(["POST"])
def session_revoke(request, jti):
    if not revoke_jti(request.user, jti):
        return _err("Session introuvable.", 404)
    audit(request, "session.revoke", "session", jti)
    return Response({"ok": True})


@api_view(["POST"])
def account_request(request):
    kind = str(request.data.get("kind", ""))
    if kind not in ("deletion", "closure"):
        return _err("Demande inconnue.")
    proof = check_proof(request, request.data.get("password", ""))
    if proof == "blocked":
        return _err(PROOF_BLOCKED, 429)
    if proof != "ok":
        return _err("Mot de passe incorrect.")
    open_account_request(request.user, kind, str(request.data.get("note", "")))
    return Response({"ok": True}, status=201)


# ------------------------------------------------------------------ pilotage
def _user_brief(u):
    prof = getattr(u, "profile", None)
    sub = Subscription.objects.filter(user=u).exclude(status="cancelled").select_related("plan").order_by("-id").first()
    return {
        "id": u.id, "email": u.email or u.username, "date_joined": u.date_joined, "last_login": u.last_login,
        "is_active": u.is_active, "is_staff": u.is_staff,
        "status": prof.status if prof else "active", "country": prof.country_id if prof else "",
        "email_verified": bool(prof and prof.email_verified_at), "phone_verified": bool(prof and prof.phone_verified_at),
        "phone": mask_phone(prof.phone) if prof else "",
        "pot_hold_until": prof.pot_hold_until if prof and prof.pot_hold_until and prof.pot_hold_until > timezone.now() else None,
        "plan": sub.plan.code if sub else "", "subscription_status": sub.status if sub else "",
        "plan_name": sub.plan.name if sub else "", "family_plan": _family_plan_name(u, sub),
        "expires_at": sub.current_period_end if sub else None,
    }


def _family_plan_name(u, sub) -> str:
    """Formule prêtée par une famille, quand la personne n'a pas la sienne."""
    if sub and sub.status in ("active", "trialing", "grace") and "family" in (sub.plan.features or []):
        return ""
    from .family import sponsor_plan
    lent = sponsor_plan(u)
    return lent.name if lent else ""


@api_view(["GET"])
def pilot_dashboard(request):
    member, deny = guard(request, "dashboard.view")
    if deny:
        return deny
    data = dashboard(request.query_params)
    # Le chiffre d'affaires et l'argent des tontines : seulement pour les rôles qui suivent l'argent (pas le support).
    if not (has_perm(member, "payments.view") or has_perm(member, "reports.view")):
        for k in ("revenue", "group_funds", "mrr", "arr", "payments", "revenue_months"):
            data.pop(k, None)
        data["curves"] = {"currency": data["curves"]["currency"], "days": [{"date": d["date"], "inscriptions": d["inscriptions"]} for d in data["curves"]["days"]]}
        data["money_hidden"] = True
    return Response(data)


@api_view(["GET"])
def pilot_me(request):
    """Ce que le compte connecté au portail peut ouvrir : le menu n'affiche que ces pages."""
    member, deny = guard(request, None)
    if deny:
        return deny
    from .platform_ops import PERMS
    perms = PERMS if member.role.code == "super" else [p for p in (member.role.permissions or []) if p in PERMS]
    return Response({"role": member.role.code, "role_name": member.role.name, "perms": perms, "email": request.user.email or request.user.username,
                     # Les codes d'invitation ne servent que si l'inscription n'est pas ouverte à tous.
                     "registration": settings.FINPILOT_REGISTRATION, "desk_url": settings.FINPILOT_DESK_URL})


@api_view(["GET"])
def pilot_users(request):
    _, deny = guard(request, "users.view")
    if deny:
        return deny
    qs = User.objects.all().order_by("-date_joined")
    q = request.query_params.get("q", "").strip()
    if q:
        cond = Q(email__icontains=q) | Q(profile__phone__icontains=q)
        if q.isdigit():
            cond |= Q(pk=int(q))
        qs = qs.filter(cond)
    if request.query_params.get("country"):
        qs = qs.filter(profile__country_id=request.query_params["country"])
    if request.query_params.get("status"):
        qs = qs.filter(profile__status=request.query_params["status"])
    if request.query_params.get("plan"):
        qs = qs.filter(subscriptions__plan__code=request.query_params["plan"], subscriptions__status__in=["active", "trialing", "grace"])
    if request.query_params.get("hold"):
        # Cagnottes en pause de sécurité (nouvel appareil, numéro ou mot de passe changé).
        # Seuls les comptes qui ont une cagnotte (membres d'une famille) comptent : la pause d'un compte sans famille
        # ne bloque rien, l'afficher « à traiter » faisait monter le compteur à chaque nouvelle connexion.
        from django.db.models import Q as _Q
        qs = qs.filter(profile__pot_hold_until__gt=timezone.now()).filter(
            _Q(families_owned__isnull=False) | _Q(family_memberships__status="active")).order_by("profile__pot_hold_until")
    return Response({"users": [_user_brief(u) for u in qs.distinct()[:300]]})


def team_protected(request, u) -> bool:
    """Compte de l'équipe : seul un super administrateur y touche. Sans cela, un rôle qui peut suspendre un client pouvait
    aussi suspendre, déconnecter ou effacer le compte du propriétaire."""
    team = u.is_superuser or u.is_staff or AdminMembership.objects.filter(user=u).exists()
    me = member_of(request.user)
    return team and u.pk != request.user.pk and not (request.user.is_superuser or (me and me.role.code == "super"))


TEAM_ONLY = "Seul un super administrateur agit sur un compte de l'équipe."


@api_view(["GET", "PATCH"])
def pilot_user(request, pk):
    need = "users.view" if request.method == "GET" else "users.suspend"
    _, deny = guard(request, need)
    if deny:
        return deny
    u = User.objects.filter(pk=pk).first()
    if not u:
        return _err("Introuvable.", 404)
    if request.method == "PATCH":
        action = str(request.data.get("action", ""))
        reason = str(request.data.get("reason", "")).strip()
        if team_protected(request, u):
            return _err(TEAM_ONLY, 403, "perm")
        if action == "end_hold":
            # Lever la pause de sécurité de la cagnotte (après vérification de l'identité par le support).
            # Permis sur son propre compte : le portail exige déjà la double vérification (code TOTP).
            prof = profile_of(u)
            before = {"pot_hold_until": prof.pot_hold_until.isoformat() if prof.pot_hold_until else None}
            prof.pot_hold_until = None
            prof.save(update_fields=["pot_hold_until"])
            audit(request, "user.end_hold", "user", u.pk, before=before, after={"pot_hold_until": None}, reason=reason or "pause levée")
            return Response(_user_brief(u))
        if action == "unlock_login":
            # Client bloqué par « Trop de tentatives » : on efface ses essais ratés, il peut réessayer tout de suite.
            n = LoginAttempt.objects.filter(email=u.username.lower(), ok=False).delete()[0]
            audit(request, "user.unlock_login", "user", u.pk, after={"cleared": n}, reason=reason or "déblocage connexion")
            return Response({**_user_brief(u), "cleared": n})
        if u.pk == request.user.pk:
            return _err("Tu ne peux pas modifier ton propre accès ici.")
        if action == "logout_all":
            # Téléphone perdu ou volé : toutes les sessions ferment, la personne se reconnecte avec son mot de passe.
            from .accounts import revoke_sessions
            revoke_sessions(u)
            DeviceSession.objects.filter(user=u).update(revoked=True)
            audit(request, "user.logout_all", "user", u.pk, reason=reason or "déconnexion de tous les appareils")
            return Response(_user_brief(u))
        prof = profile_of(u)
        before = {"status": prof.status, "is_active": u.is_active}
        if action == "suspend":
            u.is_active = False
            prof.status = "suspended"
        elif action == "reactivate":
            if prof.status == "blocked" and not has_perm(member_of(request.user), "users.block"):
                return _err("Seul un rôle habilité peut réactiver un compte bloqué.", 403)
            u.is_active = True
            prof.status = "active"
            prof.blocked_reason = ""
        elif action == "block":
            _, deny = guard(request, "users.block")
            if deny:
                return deny
            if len(reason) < 10:
                return _err("Indique un motif d'au moins 10 caractères.")
            u.is_active = False
            prof.status = "blocked"
            prof.blocked_reason = reason[:300]
        elif action == "anonymize":
            _, deny = guard(request, "users.delete")
            if deny:
                return deny
            if len(reason) < 10:
                return _err("Indique un motif d'au moins 10 caractères (le fondement de l'anonymisation).")
            anonymize_user(u, reason)
            audit(request, "user.anonymize", "user", u.pk, before=before, reason=reason)
            return Response(_user_brief(u))
        else:
            return _err("Action inconnue.")
        u.save()
        prof.save()
        if not u.is_active:
            from .accounts import revoke_sessions
            revoke_sessions(u)
        audit(request, f"user.{action}", "user", u.pk, before=before, after={"status": prof.status}, reason=reason)
    payments = [public_tx(t) for t in MoneyTx.objects.filter(user=u).select_related("provider").order_by("-id")[:40]]
    notes = [{"id": n.id, "body": n.body, "at": n.at, "author": n.author.email if n.author_id else ""} for n in UserNote.objects.filter(user=u).select_related("author").order_by("-at")[:30]]
    history = [{"action": a.action, "at": a.at, "reason": a.reason, "actor": a.actor.email if a.actor_id else "", "before": a.before, "after": a.after} for a in AuditLog.objects.filter(target_type="user", target_id=str(u.pk)).select_related("actor")[:30]]
    requests = [{"id": r.id, "kind": r.kind, "status": r.status, "note": r.note, "created_at": r.created_at} for r in AccountRequest.objects.filter(user=u).order_by("-created_at")[:20]]
    subs = [sub_public(s) for s in Subscription.objects.filter(user=u).select_related("plan").order_by("-id")[:20]]
    return Response({**_user_brief(u), "payments": payments, "notes": notes, "history": history, "requests": requests, "subscriptions": subs})


@api_view(["POST"])
def pilot_note(request, pk):
    _, deny = guard(request, "users.note")
    if deny:
        return deny
    u = User.objects.filter(pk=pk).first()
    if not u:
        return _err("Introuvable.", 404)
    body = str(request.data.get("body", "")).strip()
    if len(body) < 2:
        return _err("Note vide.")
    UserNote.objects.create(user=u, author=request.user, body=body[:2000])
    audit(request, "user.note", "user", u.pk)
    return Response({"ok": True}, status=201)


@api_view(["GET", "POST"])
def pilot_plans(request):
    _, deny = guard(request, "subscriptions.view" if request.method == "GET" else "subscriptions.manage")
    if deny:
        return deny
    if request.method == "POST":
        code = str(request.data.get("code", "")).strip().lower()[:32]
        if not code:
            return _err("Code requis.")
        plan = Plan.objects.create(code=code, name=str(request.data.get("name", code))[:80], description=str(request.data.get("description", ""))[:400], trial_days=int(request.data.get("trial_days") or 0), grace_days=int(request.data.get("grace_days") or 0), features=request.data.get("features") or [], limits=request.data.get("limits") or {}, active=True)
        audit(request, "plan.create", "plan", plan.code)
        return Response({"id": plan.id, "code": plan.code}, status=201)
    return Response({"plans": [_plan_row(p) for p in Plan.objects.all()]})


def _plan_row(p: Plan):
    return {"id": p.id, "code": p.code, "name": p.name, "description": p.description, "active": p.active, "trial_days": p.trial_days, "grace_days": p.grace_days, "features": p.features, "limits": p.limits, "prices": [{"id": x.id, "country": x.country, "cycle": x.cycle, "amount": x.amount, "currency": x.currency, "active": x.active} for x in p.prices.all()]}


@api_view(["PATCH"])
def pilot_plan(request, pk):
    _, deny = guard(request, "subscriptions.manage")
    if deny:
        return deny
    plan = Plan.objects.filter(pk=pk).first()
    if not plan:
        return _err("Introuvable.", 404)
    before = {"name": plan.name, "active": plan.active, "features": plan.features}
    for field in ("name", "description", "active", "trial_days", "grace_days", "features", "limits"):
        if field in request.data:
            setattr(plan, field, request.data.get(field))
    plan.save()
    for row in request.data.get("prices") or []:
        PlanPrice.objects.update_or_create(plan=plan, country=str(row.get("country", ""))[:2], cycle=str(row.get("cycle")), currency=str(row.get("currency", "XOF"))[:8], defaults={"amount": int(row.get("amount") or 0), "active": bool(row.get("active", True))})
    audit(request, "plan.update", "plan", plan.code, before=before, after={"name": plan.name, "active": plan.active}, reason=str(request.data.get("reason", "")))
    return Response(_plan_row(plan))


@api_view(["GET"])
def pilot_families(request):
    _, deny = guard(request, "users.view")
    if deny:
        return deny
    from .family import own_plan_has_family
    from .platform_models import Family
    qs = Family.objects.select_related("owner").prefetch_related("members").order_by("-created_at")
    q = request.query_params.get("q", "").strip()
    if q:
        from .identity import normalize_login
        n = normalize_login(q)
        # Les comptes par numéro n'ont pas d'e-mail : on cherche aussi sur l'identifiant (le numéro normalisé).
        qs = qs.filter(Q(name__icontains=q) | Q(owner__email__icontains=q) | Q(members__email__icontains=q)
                       | Q(owner__username__icontains=n) | Q(members__user__username__icontains=n)).distinct()
    from .identity import display
    out = []
    for f in qs[:200]:
        members = [{"email": display(f.owner), "status": "active", "owner": True, "joined_at": f.created_at}]
        members += [{"email": display(m.user) if m.user else m.email, "status": m.status, "owner": False, "joined_at": m.joined_at} for m in f.members.all()]
        out.append({"id": f.id, "name": f.name, "owner_email": display(f.owner), "created_at": f.created_at,
                    "members": members, "entries": f.entries.count(), "active": own_plan_has_family(f.owner)})
    return Response({"families": out})


@api_view(["GET", "POST"])
def pilot_subscriptions(request):
    _, deny = guard(request, "subscriptions.view" if request.method == "GET" else "subscriptions.grant")
    if deny:
        return deny
    if request.method == "POST":
        email = str(request.data.get("email", "")).strip()
        if email:
            # La plupart des comptes sont créés avec un numéro (sans e-mail) : on cherche aussi par numéro.
            from .identity import normalize_login
            u = User.objects.filter(email__iexact=email).first() or User.objects.filter(username=normalize_login(email)).first()
        else:
            u = User.objects.filter(pk=request.data.get("user_id")).first()
        plan = Plan.objects.filter(code=request.data.get("plan")).first()
        if not u or not plan:
            return _err("Utilisateur ou formule introuvable.")
        reason = str(request.data.get("reason", "")).strip()
        if len(reason) < 5:
            return _err("Indique le motif de l'attribution.")
        sub = grant_subscription(u, plan, str(request.data.get("cycle", "monthly")), int(request.data.get("days") or 30), request.user, reason)
        audit(request, "subscription.grant", "subscription", sub.id, after={"plan": plan.code}, reason=reason)
        return Response(sub_public(sub), status=201)
    qs = Subscription.objects.select_related("plan").order_by("current_period_end")
    if request.query_params.get("status"):
        qs = qs.filter(status=request.query_params["status"])
    if request.query_params.get("expiring"):
        qs = qs.filter(status="active", current_period_end__lte=timezone.now() + __import__("datetime").timedelta(days=7))
    rows = []
    for s in qs[:300]:
        rows.append({**sub_public(s), "email": s.payer_email})
    return Response({"subscriptions": rows})


@api_view(["POST"])
def pilot_subscription(request, pk):
    _, deny = guard(request, "subscriptions.manage")
    if deny:
        return deny
    sub = Subscription.objects.select_related("plan").filter(pk=pk).first()
    if not sub:
        return _err("Introuvable.", 404)
    action = str(request.data.get("action", ""))
    reason = str(request.data.get("reason", ""))[:300]
    old = sub.status
    if action == "extend":
        days = int(request.data.get("days") or 30)
        base = sub.current_period_end or timezone.now()
        if base < timezone.now():
            base = timezone.now()
        sub.current_period_end = base + __import__("datetime").timedelta(days=days)
        sub.status = "active"
        sub.grace_until = None
    elif action == "suspend":
        sub.status = "suspended"
    elif action == "reactivate":
        sub.status = "active"
    elif action == "cancel":
        sub.status = "cancelled"
        sub.cancel_at_period_end = False
    elif action == "change":
        plan = Plan.objects.filter(code=request.data.get("plan")).first()
        if not plan:
            return _err("Formule introuvable.")
        sub.plan = plan
        if request.data.get("cycle") in ("monthly", "yearly"):
            sub.cycle = request.data["cycle"]
    else:
        return _err("Action inconnue.")
    sub.save()
    SubscriptionEvent.objects.create(subscription=sub, kind=action, old=old, new=sub.plan.code, actor=request.user, reason=reason)
    audit(request, f"subscription.{action}", "subscription", sub.id, before={"status": old}, after={"status": sub.status, "plan": sub.plan.code}, reason=reason)
    if sub.user_id:
        notify(sub.user, "account", {"message": f"Ton abonnement est maintenant « {sub.plan.name} » ({sub.status})."})
    return Response(sub_public(sub))


@api_view(["GET"])
def pilot_payments(request):
    member, deny = guard(request, "payments.view")
    if deny:
        return deny
    qs = MoneyTx.objects.select_related("provider", "user").order_by("-id")
    q = request.query_params.get("q", "").strip()
    if q:
        qs = qs.filter(Q(reference__icontains=q) | Q(payer_email__icontains=q) | Q(provider_ref__icontains=q))
    for key, field in (("country", "country"), ("currency", "currency"), ("status", "status"), ("kind", "kind"), ("fund", "fund")):
        if request.query_params.get(key):
            qs = qs.filter(**{field: request.query_params[key]})
    if request.query_params.get("provider"):
        qs = qs.filter(provider__code=request.query_params["provider"])
    rows = []
    for tx in qs[:400]:
        item = public_tx(tx)
        item["email"] = tx.payer_email or (tx.user.username if tx.user_id else "")
        if tx.method_code.startswith(DIRECT) and tx.status == "declared" and has_perm(member, "payments.refund"):
            item["sender"] = tx.phone  # numéro complet, pour retrouver le transfert dans ses SMS
        item["net"] = (tx.amount - tx.fee) if tx.fund == "platform" and tx.status == "succeeded" else 0
        rows.append(item)
    return Response({"payments": rows, "note": "Les lignes fund=group sont des fonds de tontine. Elles ne comptent pas dans le chiffre d'affaires."})


@api_view(["POST"])
def pilot_payment_action(request, ref):
    action = str(request.data.get("action", ""))
    perm = "payments.refund" if action in ("refund", "verify", "dispute") else "payments.view"
    _, deny = guard(request, perm)
    if deny:
        return deny
    tx = MoneyTx.objects.filter(reference=ref).first()
    if not tx:
        return _err("Introuvable.", 404)
    reason = str(request.data.get("reason", ""))[:300]
    if action == "refund":
        if tx.status != "succeeded":
            return _err("Seuls les paiements confirmés se remboursent.")
        settle(tx, "refunded", reason=reason)
    elif action == "verify":
        if tx.status != "declared":
            return _err("Ce paiement n'est pas une déclaration à vérifier.")
        target = "succeeded" if request.data.get("accept", True) else "failed"
        settle(tx, target, provider_ref=tx.provider_ref, reason=reason)
    elif action == "dispute":
        tx.disputed = bool(request.data.get("disputed", True))
        tx.dispute_note = reason
        tx.save(update_fields=["disputed", "dispute_note"])
    else:
        return _err("Action inconnue.")
    audit(request, f"payment.{action}", "payment", tx.reference, after={"status": tx.status, "disputed": tx.disputed}, reason=reason)
    tx.refresh_from_db()
    return Response(public_tx(tx))


@api_view(["GET", "POST"])
def pilot_providers(request):
    _, deny = guard(request, "providers.view" if request.method == "GET" else "providers.manage")
    if deny:
        return deny
    if request.method == "POST":
        code = str(request.data.get("code", "")).strip().lower()[:32]
        if not code:
            return _err("Code requis.")
        p = PaymentProvider.objects.create(code=code, name=str(request.data.get("name", code))[:80], mode="test", active=False)
        audit(request, "provider.create", "provider", p.code)
        return Response(provider_public(p), status=201)
    return Response({"providers": [provider_public(p) for p in PaymentProvider.objects.all()]})


@api_view(["PATCH"])
def pilot_provider(request, pk):
    _, deny = guard(request, "providers.manage")
    if deny:
        return deny
    p = PaymentProvider.objects.filter(pk=pk).first()
    if not p:
        return _err("Introuvable.", 404)
    if p.code == "sandbox" and request.data.get("mode") == "live":
        return _err("Le mode test intégré ne passe pas en production.")
    before = {"active": p.active, "mode": p.mode}
    for field in ("name", "mode", "active", "countries", "fee_percent", "fee_fixed", "avg_confirm_seconds"):
        if field in request.data:
            setattr(p, field, request.data.get(field))
    secret = str(request.data.get("secret") or "")
    if secret:
        p.secret_enc = seal(secret)
        p.secret_hint = hint(secret)
    hook = str(request.data.get("webhook_secret") or "")
    if hook:
        p.webhook_enc = seal(hook)
        p.webhook_hint = hint(hook)
    if request.data.get("clear_secret"):
        p.secret_enc, p.secret_hint = "", ""
    if request.data.get("clear_webhook"):
        p.webhook_enc, p.webhook_hint = "", ""
    if p.mode == "live" and p.active and not p.webhook_enc:
        return _err("Renseigne le secret de notification avant d'activer le mode production.")
    p.save()
    audit(request, "provider.update", "provider", p.code, before=before, after={"active": p.active, "mode": p.mode})
    return Response(provider_public(p))


@api_view(["GET", "PUT"])
def pilot_pay_accounts(request):
    """Numéros Mobile Money qui reçoivent l'argent des formules. Seul le super administrateur les change, avec son mot de passe :
    celui qui change ce numéro détourne tous les paiements."""
    member, deny = guard(request, "providers.view" if request.method == "GET" else "providers.manage")
    if deny:
        return deny
    cfg = config()
    if request.method == "PUT":
        if member.role.code != "super":
            return _err("Seul le super administrateur peut changer ces numéros.", 403, "perm")
        from .identity import new_phone_error, normalize_login
        given = request.data.get("accounts")
        if not isinstance(given, dict):
            return _err("Numéros invalides.")
        rows = {}
        for op, label in DIRECT_OPS.items():
            one = given.get(op) if isinstance(given.get(op), dict) else {}
            phone, name = str(one.get("phone") or "").strip(), " ".join(str(one.get("name") or "").split())[:60]
            if not phone:
                continue
            err = new_phone_error(phone)
            phone = normalize_login(phone)
            if err or not re.fullmatch(r"\+22901\d{8}", phone):
                return _err(f"{label} : {err or 'il faut un numéro béninois. Exemple : 01 97 12 34 56.'}")
            if not name:
                return _err(f"{label} : écris le nom qui s'affiche chez l'opérateur.")
            rows[op] = {"phone": phone, "name": name}
        proof = check_proof(request, request.data.get("password"))
        if proof != "ok":
            return _err(PROOF_BLOCKED if proof == "blocked" else "Mot de passe incorrect.", 429 if proof == "blocked" else 400)
        before, cfg.pay_accounts = cfg.pay_accounts, rows
        cfg.save(update_fields=["pay_accounts"])
        audit(request, "pay_accounts.update", "settings", "1", before=before, after=rows)
        for m in AdminMembership.objects.filter(active=True, role__code="super").select_related("user"):
            notify(m.user, "security", {"message": "Les numéros Mobile Money qui reçoivent les abonnements ont été changés dans l'administration. Si ce n'est pas toi, vérifie tout de suite."}, force=True)
    return Response({"accounts": cfg.pay_accounts or {}, "can_edit": member.role.code == "super",
                     "operators": [{"code": k, "label": v} for k, v in DIRECT_OPS.items()]})


@api_view(["GET", "POST"])
def pilot_countries(request):
    _, deny = guard(request, "countries.view" if request.method == "GET" else "countries.manage")
    if deny:
        return deny
    if request.method == "POST":
        code = str(request.data.get("code", "")).strip().upper()[:2]
        if len(code) != 2:
            return _err("Code pays sur 2 lettres.")
        c = Country.objects.create(code=code, name=str(request.data.get("name", code))[:80], currency=str(request.data.get("currency", "XOF"))[:8], dial=str(request.data.get("dial", ""))[:8], languages=request.data.get("languages") or ["fr"], active=True)
        audit(request, "country.create", "country", c.code)
        return Response({"code": c.code}, status=201)
    methods = [{"id": m.id, "country": m.country_id, "code": m.code, "label": m.label, "provider": m.provider.code, "active": m.active} for m in PayMethod.objects.select_related("provider")]
    countries = [{"code": c.code, "name": c.name, "currency": c.currency, "dial": c.dial, "languages": c.languages, "date_format": c.date_format, "number_format": c.number_format, "active": c.active, "billing_note": c.billing_note} for c in Country.objects.all()]
    return Response({"countries": countries, "methods": methods})


@api_view(["PATCH"])
def pilot_country(request, code):
    _, deny = guard(request, "countries.manage")
    if deny:
        return deny
    c = Country.objects.filter(pk=code.upper()).first()
    if not c:
        return _err("Introuvable.", 404)
    for field in ("name", "currency", "dial", "languages", "date_format", "number_format", "active", "billing_note"):
        if field in request.data:
            setattr(c, field, request.data.get(field))
    c.save()
    audit(request, "country.update", "country", c.code, after={"active": c.active, "currency": c.currency})
    return Response({"code": c.code, "active": c.active})


@api_view(["POST"])
def pilot_method(request):
    _, deny = guard(request, "countries.manage")
    if deny:
        return deny
    country = Country.objects.filter(pk=str(request.data.get("country", "")).upper()).first()
    provider = PaymentProvider.objects.filter(code=request.data.get("provider")).first()
    if not country or not provider:
        return _err("Pays ou prestataire introuvable.")
    m, _ = PayMethod.objects.update_or_create(country=country, code=str(request.data.get("code", provider.code))[:32], defaults={"label": str(request.data.get("label", provider.name))[:80], "provider": provider, "active": bool(request.data.get("active", True))})
    audit(request, "method.save", "method", m.id)
    return Response({"id": m.id})


@api_view(["GET", "PATCH"])
def pilot_features(request):
    _, deny = guard(request, "features.view" if request.method == "GET" else "features.manage")
    if deny:
        return deny
    if request.method == "PATCH":
        flag = FeatureFlag.objects.filter(pk=request.data.get("code")).first()
        if not flag:
            return _err("Fonction inconnue.")
        before = {"enabled": flag.enabled, "rollout": flag.rollout}
        for field in ("enabled", "rollout", "countries", "unavailable_message", "name"):
            if field in request.data:
                setattr(flag, field, request.data.get(field))
        flag.save()
        audit(request, "feature.update", "feature", flag.code, before=before, after={"enabled": flag.enabled, "rollout": flag.rollout})
    return Response({"features": [{"code": f.code, "name": f.name, "description": f.description, "enabled": f.enabled, "rollout": f.rollout, "countries": f.countries, "unavailable_message": f.unavailable_message} for f in FeatureFlag.objects.all()]})


@api_view(["GET"])
def pilot_templates(request):
    _, deny = guard(request, "notifications.view")
    if deny:
        return deny
    return Response({"templates": [{"id": t.id, "kind": t.kind, "channel": t.channel, "subject": t.subject, "body": t.body, "active": t.active} for t in NotifTemplate.objects.order_by("kind", "channel")]})


@api_view(["PUT"])
def pilot_template(request, pk):
    _, deny = guard(request, "notifications.manage")
    if deny:
        return deny
    t = NotifTemplate.objects.filter(pk=pk).first()
    if not t:
        return _err("Introuvable.", 404)
    t.subject = str(request.data.get("subject", t.subject))[:160]
    t.body = str(request.data.get("body", t.body))
    t.active = bool(request.data.get("active", t.active))
    t.save()
    audit(request, "template.update", "template", t.id, after={"active": t.active, "kind": t.kind})
    return Response({"id": t.id})


@api_view(["GET"])
def pilot_messages(request):
    _, deny = guard(request, "notifications.view")
    if deny:
        return deny
    rows = []
    for m in OutboundMessage.objects.order_by("-id")[:200]:
        rows.append({"id": m.id, "channel": m.channel, "kind": m.kind, "destination": m.destination, "status": m.status, "attempts": m.attempts, "error": m.error, "created_at": m.created_at, "subject": m.subject})
    return Response({"messages": rows})


@api_view(["POST"])
def pilot_message_retry(request, pk):
    _, deny = guard(request, "notifications.manage")
    if deny:
        return deny
    m = OutboundMessage.objects.filter(pk=pk).first()
    if not m:
        return _err("Introuvable.", 404)
    m.attempts += 1
    if m.channel == "email" and m.user_id:
        from .mailer import deliver, mail_enabled, mail_error_text
        if not m.user.email:
            m.error = "Ce compte n'a pas d'adresse e-mail (créé avec un numéro)."
            m.status = "failed"
        elif not mail_enabled():
            m.error = "E-mail non configuré."
            m.status = "failed"
        else:
            try:
                deliver(m.user.email, m.subject, m.body)
                m.status, m.sent_at, m.error = "sent", timezone.now(), ""
            except OSError as exc:
                m.status, m.error = "failed", mail_error_text(exc)
    else:
        m.status = "queued"
    m.save()
    audit(request, "message.retry", "message", m.id, after={"status": m.status})
    return Response({"status": m.status, "error": m.error})


@api_view(["POST"])
def pilot_notify(request):
    _, deny = guard(request, "notifications.send")
    if deny:
        return deny
    u = User.objects.filter(pk=request.data.get("user_id")).first()
    if not u:
        return _err("Utilisateur introuvable.")
    notify(u, "account", {"message": str(request.data.get("body", ""))[:500]}, ("app", "email"))
    audit(request, "notify.user", "user", u.pk)
    return Response({"ok": True})


BROADCAST_MAX = 5000
SEGMENTS = {
    "all": "Tous les comptes",
    "active": "Actifs (connectés depuis 30 jours)",
    "inactive": "Inactifs (pas de connexion depuis 30 jours)",
    "paying": "Abonnés payants",
    "free": "Sans abonnement",
    "trial": "En essai",
    "expiring": "Abonnement qui finit dans 7 jours",
    "family_owners": "Créateurs de famille",
    "new": "Inscrits depuis 7 jours",
}


def _audience(data):
    """Les comptes visés par un envoi groupé : une liste choisie, ou un groupe (segment, formule, pays)."""
    from .platform_models import Subscription
    now = timezone.now()
    qs = User.objects.filter(is_active=True, admin_membership__isnull=True)
    ids = data.get("user_ids")
    if isinstance(ids, list) and ids:
        return qs.filter(pk__in=[int(i) for i in ids if str(i).isdigit()][:BROADCAST_MAX])
    seg = str(data.get("segment") or "all")
    live = ["active", "trialing", "grace"]
    if seg == "active":
        qs = qs.filter(last_login__gte=now - timedelta(days=30))
    elif seg == "inactive":
        qs = qs.filter(Q(last_login__lt=now - timedelta(days=30)) | Q(last_login__isnull=True))
    elif seg == "paying":
        qs = qs.filter(subscriptions__status__in=["active", "grace"], subscriptions__source="paid")
    elif seg == "free":
        qs = qs.exclude(subscriptions__status__in=live)
    elif seg == "trial":
        qs = qs.filter(subscriptions__status="trialing")
    elif seg == "expiring":
        qs = qs.filter(subscriptions__status__in=live, subscriptions__current_period_end__gte=now, subscriptions__current_period_end__lte=now + timedelta(days=7))
    elif seg == "family_owners":
        qs = qs.filter(families_owned__isnull=False)
    elif seg == "new":
        qs = qs.filter(date_joined__gte=now - timedelta(days=7))
    elif seg != "all":
        return None
    plan = str(data.get("plan") or "").strip()
    if plan:
        qs = qs.filter(subscriptions__plan__code=plan, subscriptions__status__in=live)
    country = str(data.get("country") or "").strip().upper()
    if country:
        qs = qs.filter(profile__country_id=country)
    _ = Subscription  # le modèle est lié par subscriptions__
    return qs.distinct()


def _deliver_all(user_ids, ctx, channels):
    for u in User.objects.filter(pk__in=user_ids):
        notify(u, "broadcast", ctx, channels)


@api_view(["GET", "POST"])
def pilot_broadcast(request):
    """Envoi à un, plusieurs ou un groupe d'utilisateurs : dans l'application, par e-mail ou SMS (selon leurs préférences)."""
    _, deny = guard(request, "notifications.view" if request.method == "GET" else "notifications.send")
    if deny:
        return deny
    if request.method == "GET":
        rows = AuditLog.objects.filter(action="notify.broadcast").select_related("actor").order_by("-at")[:30]
        return Response({
            "segments": [{"code": k, "label": v} for k, v in SEGMENTS.items()],
            "history": [{"id": a.id, "at": a.at, "by": (a.actor.email or a.actor.username) if a.actor_id else "", **(a.after or {})} for a in rows],
        })
    data = request.data
    qs = _audience(data)
    if qs is None:
        return _err("Groupe inconnu.")
    count = qs.count()
    if request.data.get("dry_run"):
        return Response({"count": count})
    title = str(data.get("title") or "").strip()[:120]
    body = str(data.get("body") or "").strip()[:1000]
    channels = tuple(c for c in (data.get("channels") or ["app"]) if c in ("app", "email", "sms"))
    if not title or not body:
        return _err("Écris un titre et un message.")
    if not channels:
        return _err("Choisis au moins un canal.")
    if not count:
        return _err("Personne ne correspond à ce choix.")
    if count > BROADCAST_MAX:
        return _err(f"Trop de destinataires ({count}). Limite : {BROADCAST_MAX} par envoi.")
    ids = list(qs.values_list("pk", flat=True))
    ctx = {"title": title, "message": body}
    audience = "liste" if data.get("user_ids") else str(data.get("segment") or "all")
    audit(request, "notify.broadcast", "users", "", after={"title": title, "body": body[:200], "count": count, "channels": list(channels), "audience": audience, "plan": str(data.get("plan") or ""), "country": str(data.get("country") or "")})
    if count <= 50 and "email" not in channels and "sms" not in channels:
        _deliver_all(ids, ctx, channels)
    else:
        # Les e-mails et SMS prennent du temps : l'envoi continue en arrière-plan, le suivi est dans « Envois ».
        import threading
        from django.db import connection

        def run():
            try:
                _deliver_all(ids, ctx, channels)
            finally:
                connection.close()
        threading.Thread(target=run, daemon=True).start()
    return Response({"ok": True, "count": count})


@api_view(["GET", "POST"])
def pilot_tickets(request):
    _, deny = guard(request, "support.view" if request.method == "GET" else "support.manage")
    if deny:
        return deny
    if request.method == "GET":
        qs = Ticket.objects.order_by("-updated_at")
        if request.query_params.get("status"):
            qs = qs.filter(status=request.query_params["status"])
        return Response({"tickets": [{"id": t.id, "email": t.requester_email, "category": t.category, "subject": t.subject, "status": t.status, "priority": t.priority, "assignee": t.assignee.email if t.assignee_id else "", "created_at": t.created_at, "updated_at": t.updated_at} for t in qs[:200]]})
    return _err("Utilise le détail d'un ticket.")


@api_view(["GET", "PATCH", "POST"])
def pilot_ticket(request, pk):
    _, deny = guard(request, "support.manage" if request.method != "GET" else "support.view")
    if deny:
        return deny
    t = Ticket.objects.filter(pk=pk).first()
    if not t:
        return _err("Introuvable.", 404)
    if request.method == "PATCH":
        before = t.status
        if "status" in request.data:
            t.status = str(request.data.get("status"))[:12]
        if "priority" in request.data:
            t.priority = str(request.data.get("priority"))[:8]
        if "assignee" in request.data:
            t.assignee = User.objects.filter(pk=request.data.get("assignee"), is_staff=True).first()
        t.save()
        audit(request, "ticket.update", "ticket", t.id, before={"status": before}, after={"status": t.status})
    if request.method == "POST":
        body = str(request.data.get("body", "")).strip()
        if len(body) < 1:
            return _err("Message vide.")
        TicketMessage.objects.create(ticket=t, author=request.user, sender="agent", internal=bool(request.data.get("internal")), body=body[:4000])
        if request.data.get("status"):
            t.status = str(request.data.get("status"))[:12]
            t.save(update_fields=["status", "updated_at"])
    msgs = [{"body": m.body, "internal": m.internal, "at": m.at, "author": m.author.email if m.author_id else ""} for m in t.messages.select_related("author")]
    return Response({"id": t.id, "subject": t.subject, "status": t.status, "priority": t.priority, "category": t.category, "email": t.requester_email, "messages": msgs})


@api_view(["GET"])
def pilot_roles(request):
    _, deny = guard(request, "roles.view")
    if deny:
        return deny
    staff = []
    now = timezone.now()
    # Les accès désactivés restent listés (en bas) pour pouvoir les rétablir.
    for m in AdminMembership.objects.select_related("role", "user").order_by("-active", "user__username"):
        pending = bool(m.enroll_hash and m.enroll_until and m.enroll_until > now and not m.totp_enabled)
        staff.append({"id": m.user_id, "email": m.user.email or m.user.username, "role": m.role.code, "role_name": m.role.name, "mfa": m.totp_enabled, "active": m.active,
                      "code_pending": pending, "code_until": m.enroll_until if pending else None})
    return Response({"roles": [{"code": r.code, "name": r.name, "permissions": r.permissions} for r in AdminRole.objects.all()], "staff": staff, "me": {"mfa": bool(getattr(request.user, "admin_membership", None) and request.user.admin_membership.totp_enabled), "require_mfa": config().require_admin_mfa}})


@api_view(["POST"])
def pilot_staff(request):
    _, deny = guard(request, "roles.manage")
    if deny:
        return deny
    from .identity import is_email, is_phone, normalize_login
    # Comme à la connexion : un e-mail ou un numéro (01 97 00 00 00), pour retrouver le compte créé dans l'application.
    email = normalize_login(str(request.data.get("email", "")))
    if not (is_email(email) or is_phone(email)):
        return _err("Donne un e-mail ou un numéro de téléphone valide.")
    role = AdminRole.objects.filter(code=request.data.get("role")).first()
    if not role:
        return _err("Rôle inconnu.")
    if role.code == "super" and not request.user.is_superuser:
        return _err("Seul un super administrateur attribue ce rôle.", 403)
    user = User.objects.filter(username=email).first()
    if not user:
        password = str(request.data.get("password", ""))
        user = User(username=email, email=email if is_email(email) else "", is_staff=True)
        try:
            password_validation.validate_password(password, user)
        except ValidationError as exc:
            return _err(" ".join(exc.messages))
        user.set_password(password)
        user.save()
        profile_of(user)
    user.is_staff = True
    user.save(update_fields=["is_staff"])
    member, _ = AdminMembership.objects.update_or_create(user=user, defaults={"role": role, "active": True})
    audit(request, "staff.grant", "user", user.pk, after={"role": role.code})
    body = {"id": user.id, "email": user.email or user.username, "role": role.code}
    if not member.totp_enabled:
        body.update(new_enroll_code(member))
    return Response(body, status=201)


@api_view(["PATCH"])
def pilot_staff_one(request, pk):
    _, deny = guard(request, "roles.manage")
    if deny:
        return deny
    m = AdminMembership.objects.select_related("role").filter(user_id=pk).first()
    if not m:
        return _err("Introuvable.", 404)
    if m.user_id == request.user.id and request.data.get("active") is False:
        return _err("Tu ne peux pas désactiver ton propre accès.")
    if "role" in request.data:
        role = AdminRole.objects.filter(code=request.data.get("role")).first()
        if not role:
            return _err("Rôle inconnu.")
        m.role = role
    if m.role.code == "super" and not request.user.is_superuser:
        return _err("Seul un super administrateur modifie ce compte.", 403)
    if "active" in request.data:
        m.active = bool(request.data.get("active"))
        # Rétablir un accès redonne aussi l'entrée au portail (is_staff), sinon le bouton ne servait à rien.
        m.user.is_staff = m.active
        m.user.save(update_fields=["is_staff"])
        if not m.active:
            # Couper l'accès annule aussi un code d'activation pas encore utilisé.
            m.enroll_hash = ""
            m.enroll_until = None
    body = {"ok": True}
    revoked = request.data.get("revoke_code") is True
    if revoked:
        # Code d'activation donné par erreur ou à la mauvaise personne : il ne marche plus, tout de suite.
        m.enroll_hash = ""
        m.enroll_until = None
    if request.data.get("reset_mfa") is True:
        # Appareil perdu ou changé : l'ancien code ne marche plus, la personne réactive avec un nouveau code.
        if m.user_id == request.user.id:
            return _err("Change ton propre appareil depuis « Double authentification ».")
        m.totp_enabled = False
        m.totp_enc = ""
        m.totp_pending_enc = ""
    m.save()
    if request.data.get("reset_mfa") is True or (request.data.get("new_code") is True and not m.totp_enabled):
        body.update(new_enroll_code(m))
    audit(request, "staff.update", "user", m.user_id, after={"role": m.role.code, "active": m.active, "reset_mfa": request.data.get("reset_mfa") is True, "new_code": "activation_code" in body, "revoke_code": revoked})
    return Response(body)


@api_view(["POST"])
def mfa_setup(request):
    if token_portal(request) != "admin":
        return wrong_portal(request, "admin", "Connexion au portail d'administration requise.")
    member = member_of(request.user)
    if not member:
        return _err("Accès réservé.", 403)
    secret = new_totp_secret()
    member.totp_pending_enc = seal(secret)
    member.save(update_fields=["totp_pending_enc"])
    email = request.user.email
    return Response({"secret": secret, "otpauth": otpauth_uri(email, secret), "need_current": member.totp_enabled})


@api_view(["POST"])
def mfa_confirm(request):
    portal = token_portal(request)
    if portal not in ("admin", "enroll"):
        return wrong_portal(request, "admin", "Connexion au portail d'administration requise.")
    member = member_of(request.user)
    if not member or not member.totp_pending_enc:
        return _err("Lance d'abord la configuration.")
    if member.totp_enabled:
        # Remplacer l'appareil demande aussi un code de l'ancien : un jeton volé ne suffit pas à s'installer.
        if not totp_ok(open_secret(member.totp_enc), "".join(ch for ch in str(request.data.get("current") or "") if ch.isdigit())):
            return _err("Saisis aussi un code de ton appareil actuel.", code="current")
    secret = open_secret(member.totp_pending_enc)
    if not totp_take(request.user, secret, request.data.get("code", "")):
        return _err("Code incorrect.")
    member.totp_enc = member.totp_pending_enc
    member.totp_pending_enc = ""
    member.totp_enabled = True
    member.enroll_hash = ""
    member.enroll_until = None
    member.save()
    audit(request, "mfa.enable", "user", request.user.pk)
    body = {"token": mfa_token_for(request.user), "mfa": True}
    if portal == "enroll":
        target = str(getattr(request, "auth", {}).get("target") or "admin")
        if target not in ("admin", "support") or not portal_allowed(member, target):
            return _err("Accès refusé.", 403)
        refresh = RefreshToken.for_user(request.user)
        refresh["portal"] = target
        body["access"] = str(refresh.access_token)
        body["refresh"] = str(refresh)
    return Response(body)


@api_view(["POST"])
def mfa_verify(request):
    if token_portal(request) != "admin":
        return wrong_portal(request, "admin", "Connexion au portail d'administration requise.")
    member = member_of(request.user)
    if not member or not member.totp_enabled:
        return _err("Double authentification inactive.")
    if not totp_take(request.user, open_secret(member.totp_enc), request.data.get("code", "")):
        return _err("Code incorrect.")
    return Response({"token": mfa_token_for(request.user)})


@api_view(["GET"])
def pilot_audit(request):
    _, deny = guard(request, "audit.view")
    if deny:
        return deny
    rows = [{"id": a.id, "actor": a.actor.email if a.actor_id else "", "action": a.action, "target_type": a.target_type, "target_id": a.target_id, "before": a.before, "after": a.after, "reason": a.reason, "ip": a.ip, "at": a.at} for a in AuditLog.objects.select_related("actor")[:400]]
    return Response({"entries": rows})


@api_view(["GET", "POST"])
def pilot_incidents(request):
    _, deny = guard(request, "incidents.view" if request.method == "GET" else "incidents.manage")
    if deny:
        return deny
    if request.method == "POST":
        inc = Incident.objects.create(title=str(request.data.get("title", ""))[:160], service=str(request.data.get("service", "api"))[:24], severity=str(request.data.get("severity", "warn"))[:8], detail=str(request.data.get("detail", ""))[:2000])
        audit(request, "incident.open", "incident", inc.id)
        return Response({"id": inc.id}, status=201)
    return Response({"incidents": [{"id": i.id, "title": i.title, "service": i.service, "severity": i.severity, "status": i.status, "detail": i.detail, "opened_at": i.opened_at, "resolved_at": i.resolved_at} for i in Incident.objects.order_by("-opened_at")[:100]]})


@api_view(["PATCH"])
def pilot_incident(request, pk):
    _, deny = guard(request, "incidents.manage")
    if deny:
        return deny
    inc = Incident.objects.filter(pk=pk).first()
    if not inc:
        return _err("Introuvable.", 404)
    inc.status = str(request.data.get("status", inc.status))[:12]
    if inc.status == "resolved":
        inc.resolved_at = timezone.now()
    inc.save()
    audit(request, "incident.update", "incident", inc.id, after={"status": inc.status})
    return Response({"status": inc.status})


@api_view(["GET", "POST"])
def pilot_checks(request):
    _, deny = guard(request, "incidents.view")
    if deny:
        return deny
    if request.method == "POST":
        run_checks()
    from .platform_models import ServiceCheck
    return Response({"checks": [{"service": c.service, "ok": c.ok, "detail": c.detail, "at": c.at} for c in ServiceCheck.objects.order_by("-at")[:40]]})


@api_view(["GET", "PUT"])
def pilot_settings(request):
    _, deny = guard(request, "settings.view" if request.method == "GET" else "settings.manage")
    if deny:
        return deny
    cfg = config()
    if request.method == "PUT":
        for field in ("name", "legal_name", "support_email", "support_whatsapp", "maintenance", "maintenance_message", "retention_days", "anonymize_after_days", "max_login_attempts", "lockout_minutes", "require_admin_mfa", "version_label", "announcement", "expiry_notice_days"):
            if field in request.data:
                setattr(cfg, field, request.data.get(field))
        cfg.save()
        audit(request, "settings.update", "settings", "1", after={"maintenance": cfg.maintenance, "require_admin_mfa": cfg.require_admin_mfa})
    legal = [{"id": d.id, "kind": d.kind, "version": d.version, "body": d.body, "active": d.active, "published_at": d.published_at} for d in LegalDoc.objects.order_by("-published_at")[:20]]
    return Response({"name": cfg.name, "legal_name": cfg.legal_name, "support_email": cfg.support_email, "support_whatsapp": cfg.support_whatsapp, "maintenance": cfg.maintenance, "maintenance_message": cfg.maintenance_message, "retention_days": cfg.retention_days, "anonymize_after_days": cfg.anonymize_after_days, "max_login_attempts": cfg.max_login_attempts, "lockout_minutes": cfg.lockout_minutes, "require_admin_mfa": cfg.require_admin_mfa, "version_label": cfg.version_label, "announcement": cfg.announcement, "expiry_notice_days": cfg.expiry_notice_days, "legal": legal})


@api_view(["POST"])
def pilot_legal(request):
    _, deny = guard(request, "settings.manage")
    if deny:
        return deny
    kind = str(request.data.get("kind", "terms"))
    if kind not in ("terms", "privacy"):
        return _err("Type de document inconnu.")
    LegalDoc.objects.filter(kind=kind, active=True).update(active=False)
    doc = LegalDoc.objects.create(kind=kind, version=str(request.data.get("version", "1"))[:20], body=str(request.data.get("body", "")), active=True)
    audit(request, "legal.publish", "legal", doc.id, after={"kind": kind, "version": doc.version})
    return Response({"id": doc.id}, status=201)


@api_view(["GET"])
def pilot_report(request, kind):
    export = request.query_params.get("export", "")
    _, deny = guard(request, "reports.export" if export else "reports.view")
    if deny:
        return deny
    rows = report_rows(kind, request.query_params)
    if rows is None:
        return _err("Rapport inconnu.", 404)
    fmt = export
    if fmt in ("csv", "excel"):
        buf = io.StringIO()
        buf.write("\ufeff")
        writer = csv.writer(buf, delimiter=";" if fmt == "excel" else ",")
        writer.writerows(rows)
        resp = HttpResponse(buf.getvalue(), content_type="application/vnd.ms-excel" if fmt == "excel" else "text/csv")
        resp["Content-Disposition"] = f'attachment; filename="finpilot-{kind}.{"xls" if fmt == "excel" else "csv"}"'
        return resp
    return Response({"columns": rows[0] if rows else [], "rows": rows[1:]})


@api_view(["GET", "POST"])
def pilot_backups(request):
    _, deny = guard(request, "backups.view")
    if deny:
        return deny
    if request.method == "POST":
        row = BackupRun.objects.create(started_at=timezone.now(), finished_at=timezone.now(), ok=bool(request.data.get("ok", True)), note=str(request.data.get("note", ""))[:300], verified_restore=bool(request.data.get("verified")))
        audit(request, "backup.record", "backup", row.id, after={"ok": row.ok})
    last = BackupRun.objects.order_by("-started_at").first()
    return Response({"last": {"at": last.started_at, "ok": last.ok, "note": last.note, "verified": last.verified_restore} if last else None, "runs": [{"at": b.started_at, "ok": b.ok, "note": b.note, "verified": b.verified_restore, "kind": b.kind} for b in BackupRun.objects.order_by("-started_at")[:30]]})


@api_view(["GET", "POST"])
def pilot_promos(request):
    _, deny = guard(request, "subscriptions.view" if request.method == "GET" else "subscriptions.manage")
    if deny:
        return deny
    if request.method == "POST":
        code = str(request.data.get("code", "")).strip().upper()[:32]
        if len(code) < 3:
            return _err("Code trop court.")
        promo = PromoCode.objects.create(code=code, percent=int(request.data.get("percent") or 0), amount_off=int(request.data.get("amount_off") or 0), currency=str(request.data.get("currency", ""))[:8], max_uses=int(request.data.get("max_uses") or 0), active=True, plan=Plan.objects.filter(code=request.data.get("plan")).first())
        audit(request, "promo.create", "promo", promo.code)
        return Response({"id": promo.id, "code": promo.code}, status=201)
    return Response({"promos": [_promo_row(p) for p in PromoCode.objects.order_by("-id")]})


def _promo_row(p):
    return {"id": p.id, "code": p.code, "percent": p.percent, "amount_off": p.amount_off, "currency": p.currency, "uses": p.uses, "max_uses": p.max_uses, "active": p.active, "plan": p.plan.code if p.plan_id else ""}


@api_view(["PATCH"])
def pilot_promo(request, pk):
    _, deny = guard(request, "subscriptions.manage")
    if deny:
        return deny
    promo = PromoCode.objects.filter(pk=pk).first()
    if not promo:
        return _err("Introuvable.", 404)
    if "active" in request.data:
        promo.active = bool(request.data.get("active"))
    if "percent" in request.data:
        promo.percent = int(request.data.get("percent") or 0)
    if "amount_off" in request.data:
        promo.amount_off = int(request.data.get("amount_off") or 0)
    if "max_uses" in request.data:
        promo.max_uses = int(request.data.get("max_uses") or 0)
    promo.save()
    audit(request, "promo.update", "promo", promo.code, after={"active": promo.active})
    return Response(_promo_row(promo))


@api_view(["PATCH"])
def pilot_requests(request, pk):
    _, deny = guard(request, "support.manage")
    if deny:
        return deny
    row = AccountRequest.objects.select_related("user").filter(pk=pk).first()
    if not row:
        return _err("Introuvable.", 404)
    if request.data.get("anonymize"):
        _, deny = guard(request, "users.delete")
        if deny:
            return deny
        if team_protected(request, row.user):
            return _err(TEAM_ONLY, 403, "perm")
    row.status = str(request.data.get("status", "resolved"))[:12]
    row.save(update_fields=["status"])
    if request.data.get("anonymize"):
        anonymize_user(row.user, str(request.data.get("reason", "Demande de suppression")))
    audit(request, "account_request.update", "user", row.user_id, after={"status": row.status})
    return Response({"ok": True})
