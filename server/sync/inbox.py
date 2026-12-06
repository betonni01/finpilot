"""Invitations entre comptes, par numéro de téléphone, sans jamais dire à l'expéditeur si le numéro est inscrit.

1. L'expéditeur demande la clé publique d'un numéro : il reçoit toujours une clé. C'est la vraie si le numéro est
   vérifié sur un compte qui a publié sa clé, sinon une clé leurre, stable pour ce numéro et impossible à distinguer.
2. Il chiffre l'invitation (lien du suivi, place) pour cette clé et l'envoie : la réponse est toujours la même.
   Le serveur la range dans la boîte du compte s'il existe, sinon il l'oublie.
L'expéditeur propose toujours aussi le lien à envoyer lui-même (WhatsApp, SMS)."""
import base64
import hashlib
import hmac
import json
import re

from django.conf import settings
from django.utils import timezone
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from .identity import is_phone, normalize_login
from .models import AccountKey, InboxItem, Notice

MAX_SEALED = 6000
B64URL = re.compile(r"^[A-Za-z0-9_-]{40,50}$")


class LookupThrottle(UserRateThrottle):
    """Chercher des numéros en masse ne sert à rien (clé leurre), mais on limite quand même."""
    rate = "120/hour"
    scope = "inbox"


def _b64u(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _jwk_ok(raw) -> str | None:
    """Clé publique ECDH P-256 au format JWK, sans rien d'autre."""
    try:
        k = json.loads(raw) if isinstance(raw, str) else raw
    except ValueError:
        return None
    if not isinstance(k, dict) or k.get("kty") != "EC" or k.get("crv") != "P-256" or "d" in k:
        return None
    x, y = k.get("x"), k.get("y")
    if not isinstance(x, str) or not isinstance(y, str) or not B64URL.match(x) or not B64URL.match(y):
        return None
    return json.dumps({"kty": "EC", "crv": "P-256", "x": x, "y": y}, separators=(",", ":"))


def decoy_key(phone: str) -> str:
    """Clé publique valide, la même à chaque demande pour ce numéro, dont personne n'a la clé privée utile."""
    from cryptography.hazmat.primitives.asymmetric import ec
    seed = hmac.new(settings.SECRET_KEY.encode(), f"finpilot-decoy|{phone}".encode(), hashlib.sha256).digest()
    n = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551
    priv = ec.derive_private_key(int.from_bytes(seed, "big") % (n - 1) + 1, ec.SECP256R1())
    nums = priv.public_key().public_numbers()
    return json.dumps({"kty": "EC", "crv": "P-256", "x": _b64u(nums.x.to_bytes(32, "big")), "y": _b64u(nums.y.to_bytes(32, "big"))}, separators=(",", ":"))


def _owner_of(phone: str):
    from .platform_models import Profile
    prof = Profile.objects.filter(phone=phone, phone_verified_at__isnull=False).select_related("user").first()
    if not prof or not prof.user.is_active:
        return None
    return prof.user


def _phone(raw) -> str | None:
    p = normalize_login(str(raw or ""))
    return p if is_phone(p) else None


@api_view(["GET", "PUT"])
def my_key(request):
    if request.method == "PUT":
        pub = _jwk_ok(request.data.get("public"))
        if not pub:
            return Response({"detail": "Clé invalide."}, status=400)
        AccountKey.objects.update_or_create(user=request.user, defaults={"public": pub})
    row = AccountKey.objects.filter(user=request.user).first()
    return Response({"public": json.loads(row.public) if row else None})


@api_view(["POST"])
@throttle_classes([LookupThrottle])
def lookup(request):
    phone = _phone(request.data.get("phone"))
    if not phone:
        return Response({"detail": "Numéro invalide."}, status=400)
    user = _owner_of(phone)
    row = AccountKey.objects.filter(user=user).first() if user and user.id != request.user.id else None
    return Response({"public": json.loads(row.public if row else decoy_key(phone))})


@api_view(["POST"])
@throttle_classes([LookupThrottle])
def send(request):
    phone = _phone(request.data.get("phone"))
    sealed = request.data.get("sealed")
    if not phone or not isinstance(sealed, str) or not sealed or len(sealed) > MAX_SEALED or not re.fullmatch(r"[A-Za-z0-9+/=]+", sealed):
        return Response({"detail": "Invitation invalide."}, status=400)
    user = _owner_of(phone)
    if user and user.id != request.user.id and AccountKey.objects.filter(user=user).exists():
        if InboxItem.objects.filter(user=user).count() < 200:
            InboxItem.objects.create(user=user, sender=request.user, sealed=sealed)
            Notice.objects.create(user=user, board_id="inbox", title="Nouvelle invitation",
                                  body="On t'invite à suivre une tontine ou une dette. Ouvre-la pour accepter.", path="/invitations")
    # Même réponse dans tous les cas : l'expéditeur n'apprend pas si le numéro est inscrit.
    return Response({"ok": True}, status=202)


@api_view(["GET"])
def inbox(request):
    rows = InboxItem.objects.filter(user=request.user).order_by("-created_at")[:100]
    return Response({"items": [{"id": r.id, "sealed": r.sealed, "at": r.created_at} for r in rows]})


@api_view(["DELETE"])
def inbox_item(request, pk):
    InboxItem.objects.filter(user=request.user, pk=pk).delete()
    if not InboxItem.objects.filter(user=request.user).exists():
        Notice.objects.filter(user=request.user, board_id="inbox", read_at__isnull=True).update(read_at=timezone.now())
    return Response(status=204)
