"""Paiement par carte (Visa, Mastercard, cartes MTN et autres cartes prépayées) via la page de paiement FedaPay.

Le client est envoyé sur la page sécurisée de FedaPay : FINPILOT ne voit jamais le numéro de carte.
Le statut n'est jamais lu dans la notification reçue : on le redemande à FedaPay avec la clé secrète.
"""
import json
import re
from urllib import error, request as urlreq
from urllib.parse import urlencode

from django.conf import settings

from .platform_models import MoneyTx
from .secrets import open_secret

CARD_PROVIDER = "fedapay"
BASES = {"test": "https://sandbox-api.fedapay.com/v1", "live": "https://api.fedapay.com/v1"}
STATUS = {"approved": "succeeded", "transferred": "succeeded", "declined": "failed", "canceled": "cancelled", "refunded": "refunded"}


class CardError(Exception):
    pass


def _call(provider, method: str, path: str, body: dict | None = None) -> dict:
    """Appel à l'API FedaPay. Remplacé dans les tests."""
    key = open_secret(provider.secret_enc)
    if not key:
        raise CardError("La clé secrète FedaPay n'est pas encore enregistrée dans l'administration.")
    data = json.dumps(body).encode() if body is not None else None
    req = urlreq.Request(BASES.get(provider.mode, BASES["test"]) + path, data=data, method=method,
                         headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json", "Accept": "application/json",
                                  "User-Agent": "FinPilot/1.1 (+https://finpilot-pilotage.web.app)"})  # sinon Cloudflare : erreur 1010
    try:
        with urlreq.urlopen(req, timeout=20) as res:
            return json.loads(res.read() or b"{}")
    except error.HTTPError as e:
        raise CardError(f"FedaPay a refusé la demande ({e.code}).") from e
    except (error.URLError, TimeoutError) as e:
        raise CardError("FedaPay est injoignable pour le moment. Réessaie dans un instant.") from e


def _unwrap(data: dict) -> dict:
    # L'API renvoie l'objet seul, ou sous une clé du type "v1/transaction".
    if "id" in data:
        return data
    for v in data.values():
        if isinstance(v, dict) and "id" in v:
            return v
    return data


def app_url_ok(url: str) -> bool:
    if not re.fullmatch(r"https?://[^\s#?]+", url or ""):
        return False
    allowed = [o.rstrip("/") for o in getattr(settings, "CORS_ALLOWED_ORIGINS", [])]
    origin = "/".join(url.split("/")[:3])
    return settings.DEBUG or origin in allowed


def start_checkout(tx: MoneyTx, api_base: str, app_url: str) -> str:
    """Crée la transaction chez FedaPay et renvoie l'adresse de la page de paiement."""
    back = f"{api_base.rstrip('/')}/api/payments/{tx.reference}/return/?" + urlencode({"to": app_url if app_url_ok(app_url) else ""})
    created = _unwrap(_call(tx.provider, "POST", "/transactions", {
        "description": (tx.label or "FINPILOT")[:120],
        "amount": tx.amount,
        "currency": {"iso": tx.currency},
        "callback_url": back,
        "customer": {"email": tx.payer_email} if tx.payer_email else None,
        "custom_metadata": {"reference": tx.reference},
    }))
    if not created.get("id"):
        raise CardError("FedaPay n'a pas créé la transaction.")
    tx.provider_ref = str(created["id"])
    tx.save(update_fields=["provider_ref"])
    token = _call(tx.provider, "POST", f"/transactions/{created['id']}/token", {})
    url = token.get("url") or ""
    if not url.startswith("https://"):
        raise CardError("FedaPay n'a pas renvoyé de page de paiement.")
    return url


def refresh(tx: MoneyTx) -> MoneyTx:
    """Redemande le statut à FedaPay et met la transaction à jour."""
    from .platform_ops import settle
    if not tx.provider_ref or tx.status not in ("pending", "declared"):
        return tx
    data = _unwrap(_call(tx.provider, "GET", f"/transactions/{tx.provider_ref}"))
    mapped = STATUS.get(str(data.get("status", "")).lower())
    if mapped == "succeeded" and not _same_amount(tx, data):
        # Montant ou devise différents de ce qui était demandé : on n'active rien, l'équipe vérifie.
        return tx
    if mapped and mapped != "refunded":
        settle(tx, mapped, provider_ref=tx.provider_ref)
        tx.refresh_from_db()
    return tx


def _same_amount(tx: MoneyTx, data: dict) -> bool:
    cur = data.get("currency")
    iso = cur.get("iso") if isinstance(cur, dict) else None
    try:
        amount_ok = int(float(data.get("amount"))) == int(tx.amount)
    except (TypeError, ValueError):
        return False
    return amount_ok and (iso is None or str(iso).upper() == tx.currency.upper())
