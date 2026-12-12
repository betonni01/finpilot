"""Cagnotte de la famille (ou d'un groupe d'amis).

Les parents versent par FedaPay (MTN, Moov, Celtiis ou carte). Un membre paie un vendeur en donnant son numéro
Mobile Money : FINPILOT demande à FedaPay d'envoyer l'argent (payout). L'argent ne passe jamais par FINPILOT.

Garde-fous (choix de Beto, 7 déc 2026) : plafond par jour et par membre, accord d'un parent au-delà d'un montant,
blocage d'un membre à distance. Tant que FedaPay n'a pas donné son accord écrit, la cagnotte ne marche qu'en mode
test (FINPILOT_POT_LIVE reste à 0) : aucun vrai argent ne peut y entrer.
"""
import secrets

from django.conf import settings
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import card
from .card import CardError, start_checkout
from .hold import hold_message, hold_until
from .family import SUSPENDED, benin_number, day_start, family_of, limit_error, own_plan_has_family, period_of, spent_today
from .identity import display
from .platform_models import Family, FamilyMember, MoneyTx, PaymentProvider, PotSpend
from .platform_ops import MAX_AMOUNT, PROOF_BLOCKED, check_proof, ensure_catalog, fee_of, new_reference, notify, public_tx, settle, test_payments_allowed

POT_KIND = "family_pot"
# Montant réservé dans la cagnotte : la demande attend un parent, part, ou est partie.
HELD = ("awaiting", "sending", "sent")
MAX_SPENDS_PER_DAY = 30
MIN_SPEND = 100
PAYOUT_STATUS = {"sent": "sent", "failed": "failed"}


def _err(msg, status=400, **extra):
    return Response({"detail": msg, **extra}, status=status)


def pot_provider(fam):
    """Qui garde l'argent de cette famille, et si c'est du vrai argent. (None, None) : cagnotte pas encore ouverte."""
    ensure_catalog()
    fed = PaymentProvider.objects.filter(code="fedapay", active=True).first()
    ready = bool(fed and fed.secret_enc)
    if ready and fed.mode == "live" and getattr(settings, "FINPILOT_POT_LIVE", False):
        return fed, False
    if test_payments_allowed(fam.owner):
        if ready and fed.mode == "test":
            return fed, True
        sandbox = PaymentProvider.objects.filter(code="sandbox", active=True).first()
        if sandbox:
            return sandbox, True
    return None, None


NOT_XOF = "La cagnotte fonctionne en francs CFA. Le créateur de la famille doit choisir le FCFA comme devise dans « Réglages »."


def is_parent(fam, user) -> bool:
    return fam.owner_id == user.id or display(user) in (fam.managers or [])


def own_number(fam, user) -> str:
    """Numéro Mobile Money du membre, enregistré par un parent. « Transférer » ne peut envoyer nulle part ailleurs."""
    return (fam.wallets or {}).get(display(user), "")


def balance(fam, test: bool) -> int:
    ins = MoneyTx.objects.filter(kind=POT_KIND, group_ref=fam.pk, status="succeeded", created_at__gte=fam.created_at,
                                 provider__mode="test" if test else "live").aggregate(t=Sum("amount"))["t"] or 0
    outs = PotSpend.objects.filter(family=fam, test_mode=test, status__in=HELD).aggregate(t=Sum("amount"))["t"] or 0
    return ins - outs


def any_money(fam) -> bool:
    return balance(fam, True) > 0 or balance(fam, False) > 0


def _spend_row(s: PotSpend, full_phone: bool):
    phone = s.phone if full_phone else s.phone[:4] + "•••" + s.phone[-4:]
    return {"id": s.id, "kind": s.kind, "author": display(s.author), "amount": s.amount, "phone": phone, "label": s.label, "status": s.status,
            "test_mode": s.test_mode, "error": s.error, "created_at": s.created_at, "updated_at": s.updated_at,
            "decided_by": display(s.decided_by) if s.decided_by_id else ""}


def _in_row(tx: MoneyTx):
    return {"reference": tx.reference, "author": tx.payer_email or (display(tx.user) if tx.user_id else ""), "amount": tx.amount,
            "status": tx.status, "test_mode": bool(tx.provider_id and tx.provider.mode == "test"), "created_at": tx.created_at}


def _parents(fam):
    users = [fam.owner]
    for m in FamilyMember.objects.select_related("user").filter(family=fam, status="active", email__in=fam.managers or []):
        if m.user_id:
            users.append(m.user)
    return users


def _payout(s: PotSpend):
    """Donne l'ordre d'envoi. Mode test FINPILOT : l'envoi est simulé tout de suite."""
    if s.provider.code != "fedapay":
        s.status, s.provider_ref = "sent", "TEST-" + secrets.token_hex(4).upper()
        s.save(update_fields=["status", "provider_ref", "updated_at"])
        return
    try:
        created = card._unwrap(card._call(s.provider, "POST", "/payouts", {
            "amount": s.amount, "currency": {"iso": "XOF"}, "description": (s.label or "Cagnotte FINPILOT")[:120],
            "customer": {"firstname": "Vendeur", "lastname": "FINPILOT", "phone_number": {"number": s.phone, "country": "bj"}},
            "custom_metadata": {"pot_spend": s.id},
        }))
        if not created.get("id"):
            raise CardError("FedaPay n'a pas créé l'envoi.")
        s.provider_ref = str(created["id"])
        s.save(update_fields=["provider_ref", "updated_at"])
        card._call(s.provider, "PUT", "/payouts/start", {"payouts": [{"id": int(created["id"])}]})
    except (CardError, ValueError, TypeError) as e:
        if s.provider_ref:
            # L'envoi existe déjà chez FedaPay : il est peut-être parti. On ne rend pas l'argent à la cagnotte
            # (sinon il pourrait être dépensé deux fois) ; son vrai statut est relu plus tard.
            s.error = str(e)[:200]
            s.save(update_fields=["error", "updated_at"])
            return
        # Envoi non parti : l'argent redevient disponible dans la cagnotte.
        s.status, s.error = "failed", str(e)[:200]
        s.save(update_fields=["status", "error", "updated_at"])
        return
    refresh_spend(s)


def refresh_spend(s: PotSpend):
    if s.status != "sending" or not s.provider_ref or not s.provider_id or s.provider.code != "fedapay":
        return s
    try:
        data = card._unwrap(card._call(s.provider, "GET", f"/payouts/{s.provider_ref}"))
    except CardError:
        return s
    mapped = PAYOUT_STATUS.get(str(data.get("status", "")).lower())
    if mapped:
        s.status = mapped
        if mapped == "failed":
            s.error = f"FedaPay n'a pas pu envoyer l'argent ({data.get('last_error_code') or 'erreur'})."[:200]
        s.save(update_fields=["status", "error", "updated_at"])
    return s


def _state(fam, user):
    provider, test = pot_provider(fam)
    t = bool(test) if provider else True
    for s in PotSpend.objects.select_related("provider").filter(family=fam, status="sending", provider__code="fedapay")[:5]:
        refresh_spend(s)
    # Retour de la page FedaPay : on redemande le statut des versements encore en attente.
    for tx in MoneyTx.objects.select_related("provider").filter(kind=POT_KIND, group_ref=fam.pk, status="pending", provider__code="fedapay")[:5]:
        try:
            card.refresh(tx)
        except CardError:
            pass
    parent = is_parent(fam, user)
    spends = PotSpend.objects.select_related("author", "decided_by").filter(family=fam, created_at__gte=fam.created_at).order_by("-id")[:100]
    ins = MoneyTx.objects.select_related("provider", "user").filter(kind=POT_KIND, group_ref=fam.pk, created_at__gte=fam.created_at).exclude(status="pending").order_by("-id")[:100]
    limit = int((fam.limits or {}).get(display(user), 0) or 0)
    return {
        "open": bool(provider), "test_mode": t, "currency_ok": fam.currency == "XOF", "balance": balance(fam, t), "parent": parent,
        "managers": fam.managers or [], "blocked": fam.blocked or [], "approve_above": fam.approve_above,
        "me_blocked": display(user) in (fam.blocked or []), "suspended": bool(fam.suspended_at),
        "hold_until": hold_until(user),
        "my_number": own_number(fam, user),
        "wallets": (fam.wallets or {}) if parent else {},
        "vendors": fam.vendors or [], "vendors_only": fam.vendors_only,
        "limit": limit, "limit_period": period_of(fam, user),
        "left_today": max(0, limit - spent_today(fam, user)) if limit else None,
        "spends": [_spend_row(s, parent or s.author_id == user.id) for s in spends],
        "deposits": [_in_row(x) for x in ins],
    }


@api_view(["GET"])
def pot(request):
    fam, _ = family_of(request.user)
    if not fam:
        return _err("Aucune famille.", 404)
    return Response(_state(fam, request.user))


@api_view(["POST"])
def topup(request):
    """Verser dans la cagnotte : page de paiement FedaPay (MTN, Moov, Celtiis, carte), ou paiement test."""
    user = request.user
    fam, _ = family_of(user)
    if not fam:
        return _err("Aucune famille.", 404)
    if not own_plan_has_family(fam.owner):
        return _err("La formule Famille du créateur n'est plus active.", 403)
    if fam.suspended_at:
        return _err(SUSPENDED, 423, code="suspended")
    provider, test = pot_provider(fam)
    if not provider:
        return _err("La cagnotte n'est pas encore ouverte : FINPILOT attend l'accord de son partenaire de paiement.", 403)
    if fam.currency != "XOF":
        return _err(NOT_XOF, 409, code="currency")
    try:
        amount = int(request.data.get("amount"))
    except (TypeError, ValueError):
        return _err("Montant invalide.")
    if not MIN_SPEND <= amount <= MAX_AMOUNT:
        return _err(f"Le versement doit faire au moins {MIN_SPEND} F.")
    idem = str(request.data.get("idempotency", ""))[:64]
    if idem:
        prev = MoneyTx.objects.select_related("provider").filter(user=user, idempotency_key=idem, kind=POT_KIND).first()
        if prev:
            return Response({"payment": public_tx(prev), "redirect_url": ""}, status=200)
    tx = MoneyTx.objects.create(
        reference=new_reference(), user=user, payer_email=display(user), kind=POT_KIND, fund="group", status="pending",
        amount=amount, fee=fee_of(provider, amount), currency="XOF", country="BJ", provider=provider,
        method_code="card" if provider.code == "fedapay" else "sandbox", label=f"Cagnotte · {fam.name}"[:80],
        group_ref=fam.pk, idempotency_key=idem,
    )
    url = ""
    if provider.code == "fedapay":
        try:
            url = start_checkout(tx, request.build_absolute_uri("/"), str(request.data.get("return_to", "")))
        except CardError as e:
            settle(tx, "failed", reason=str(e))
            return _err(str(e), 502)
    return Response({"payment": public_tx(tx), "redirect_url": url, "test_mode": test}, status=201)


@api_view(["POST"])
def spend(request):
    """Payer un vendeur depuis la cagnotte : son numéro Mobile Money et le montant."""
    user = request.user
    fam, _ = family_of(user)
    if not fam:
        return _err("Aucune famille.", 404)
    if not own_plan_has_family(fam.owner):
        return _err("La formule Famille du créateur n'est plus active.", 403)
    provider, test = pot_provider(fam)
    if not provider:
        return _err("La cagnotte n'est pas encore ouverte : FINPILOT attend l'accord de son partenaire de paiement.", 403)
    if fam.currency != "XOF":
        return _err(NOT_XOF, 409, code="currency")
    try:
        amount = int(request.data.get("amount"))
    except (TypeError, ValueError):
        return _err("Montant invalide.")
    if isinstance(request.data.get("amount"), bool) or not MIN_SPEND <= amount <= MAX_AMOUNT:
        return _err(f"Le montant doit faire au moins {MIN_SPEND} F.")
    if fam.suspended_at:
        return _err(SUSPENDED, 423, code="suspended")
    held = hold_until(user)
    if held:
        return _err(hold_message(held), 423, code="hold")
    kind = str(request.data.get("kind", "achat"))
    if kind not in ("achat", "transfert"):
        return _err("Type de paiement invalide.")
    if kind == "transfert":
        # Vers le numéro enregistré par un parent seulement : un voleur ne peut pas détourner l'argent ailleurs.
        phone = own_number(fam, user)
        if not phone:
            return _err("Aucun numéro Mobile Money n'est enregistré pour toi. Demande à un parent de l'ajouter dans « Sécurité ».", code="no_number")
    else:
        phone = benin_number(request.data.get("phone", ""))
        if not phone:
            return _err("Numéro du vendeur invalide. Donne un numéro du Bénin à 10 chiffres (01…).")
        if fam.vendors_only and phone not in {v["phone"] for v in fam.vendors or []}:
            return _err("Ce vendeur n'est pas dans la liste autorisée par tes parents.", 403, code="vendor")
    # Empreinte ou phrase secrète : appuyer sur le bouton ne suffit pas, même avec le téléphone et le coffre ouverts.
    proof = check_proof(request, request.data.get("proof", ""))
    if proof != "ok":
        return _err(PROOF_BLOCKED if proof == "blocked" else "Mot de passe du compte incorrect.", 429 if proof == "blocked" else 403, code="proof")
    label = str(request.data.get("label", ""))[:80] or ("Retrait en espèces" if kind == "transfert" else "")
    idem = str(request.data.get("idempotency", ""))[:64]
    with transaction.atomic():
        # Verrou sur la famille : deux paiements envoyés en même temps ne passent pas tous les deux.
        fam = Family.objects.select_for_update().get(pk=fam.pk)
        if idem:
            prev = PotSpend.objects.select_related("author", "decided_by").filter(family=fam, author=user, idempotency_key=idem).first()
            if prev:
                return Response(_spend_row(prev, True), status=200)
        if fam.suspended_at:
            return _err(SUSPENDED, 423, code="suspended")
        if display(user) in (fam.blocked or []):
            return _err("Un parent a bloqué tes paiements depuis la cagnotte. Demande-lui de te débloquer.", 403, code="blocked")
        if PotSpend.objects.filter(family=fam, author=user, created_at__gte=day_start()).count() >= MAX_SPENDS_PER_DAY:
            return _err("Trop de paiements aujourd'hui. Réessaie demain.", 429)
        limit = int((fam.limits or {}).get(display(user), 0) or 0)
        if limit > 0:
            left = limit - spent_today(fam, user)
            if amount > left:
                return limit_error(fam, user, limit, left, "paiement")
        available = balance(fam, test)
        if amount > available:
            return _err("La cagnotte n'a pas assez d'argent pour ce paiement.", 409, code="balance", balance=available)
        needs_ok = fam.approve_above > 0 and amount > fam.approve_above and not is_parent(fam, user)
        s = PotSpend.objects.create(family=fam, author=user, amount=amount, phone=phone, label=label, kind=kind, test_mode=test,
                                    provider=provider, status="awaiting" if needs_ok else "sending", idempotency_key=idem)
    if needs_ok:
        for p in _parents(fam):
            notify(p, "account", {"message": f"{display(user)} demande un paiement depuis la cagnotte. Ouvre Famille pour accepter ou refuser."})
    else:
        _payout(s)
        s.refresh_from_db()
    return Response(_spend_row(s, True), status=201)


@api_view(["POST"])
def spend_action(request, pk):
    """accept / refuse (un parent), cancel (l'auteur, tant qu'un parent n'a pas répondu), refresh (statut chez FedaPay)."""
    user = request.user
    fam, _ = family_of(user)
    s = PotSpend.objects.select_related("provider", "author").filter(family=fam, pk=pk).first() if fam else None
    if not s:
        return _err("Introuvable.", 404)
    action = str(request.data.get("action", ""))
    if action == "refresh":
        refresh_spend(s)
    elif action in ("accept", "refuse"):
        if not is_parent(fam, user):
            return _err("Seul un parent peut répondre à cette demande.", 403)
        if action == "accept" and display(user) in (fam.blocked or []):
            return _err("Ton compte est bloqué pour la cagnotte : tu ne peux pas accepter de paiement.", 403, code="blocked")
        if action == "accept" and fam.suspended_at:
            return _err(SUSPENDED, 423, code="suspended")
        held = hold_until(user) if action == "accept" else None
        if held:
            return _err(hold_message(held), 423, code="hold")
        if action == "accept":
            proof = check_proof(request, request.data.get("proof", ""))
            if proof != "ok":
                return _err(PROOF_BLOCKED if proof == "blocked" else "Mot de passe du compte incorrect.", 429 if proof == "blocked" else 403, code="proof")
        with transaction.atomic():
            locked = PotSpend.objects.select_for_update().get(pk=s.pk)
            if action == "accept" and Family.objects.filter(pk=fam.pk, suspended_at__isnull=False).exists():
                return _err(SUSPENDED, 423, code="suspended")
            if locked.status != "awaiting":
                return _err("Cette demande a déjà une réponse.", 409)
            locked.decided_by = user
            locked.status = "sending" if action == "accept" else "refused"
            locked.save(update_fields=["decided_by", "status", "updated_at"])
        s.refresh_from_db()
        if action == "accept":
            if not own_plan_has_family(fam.owner):
                s.status, s.error = "failed", "La formule Famille n'est plus active."
                s.save(update_fields=["status", "error", "updated_at"])
            else:
                _payout(s)
        notify(s.author, "account", {"message": f"Ta demande depuis la cagnotte est {'acceptée' if action == 'accept' else 'refusée'}."})
    elif action == "cancel":
        if s.author_id != user.id and not is_parent(fam, user):
            return _err("Seul l'auteur ou un parent peut annuler.", 403)
        updated = PotSpend.objects.filter(pk=s.pk, status="awaiting").update(status="cancelled", updated_at=timezone.now())
        if not updated:
            return _err("Seule une demande en attente peut être annulée.", 409)
    else:
        return _err("Action inconnue.")
    s.refresh_from_db()
    return Response(_spend_row(s, is_parent(fam, user) or s.author_id == user.id))

