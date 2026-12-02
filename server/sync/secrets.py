"""Chiffrement réversible des secrets de prestataires. La valeur en clair ne sort jamais de l'API."""
import base64
import hashlib
import hmac
import secrets

from django.conf import settings


def _master() -> bytes:
    return hashlib.sha256(b"finpilot-secret-v1:" + settings.SECRET_KEY.encode()).digest()


def _stream(key: bytes, nonce: bytes, n: int) -> bytes:
    out = b""
    counter = 0
    while len(out) < n:
        out += hmac.new(key, nonce + counter.to_bytes(4, "big"), hashlib.sha256).digest()
        counter += 1
    return out[:n]


def seal(plain: str) -> str:
    if not plain:
        return ""
    key = _master()
    nonce = secrets.token_bytes(16)
    data = plain.encode()
    ct = bytes(a ^ b for a, b in zip(data, _stream(key, nonce, len(data))))
    mac = hmac.new(key, nonce + ct, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(nonce + mac + ct).decode()


def open_secret(blob: str) -> str:
    if not blob:
        return ""
    try:
        raw = base64.urlsafe_b64decode(blob.encode())
        nonce, mac, ct = raw[:16], raw[16:48], raw[48:]
        key = _master()
        if not hmac.compare_digest(mac, hmac.new(key, nonce + ct, hashlib.sha256).digest()):
            return ""
        return bytes(a ^ b for a, b in zip(ct, _stream(key, nonce, len(ct)))).decode()
    except Exception:
        return ""


def hint(plain: str) -> str:
    plain = plain.strip()
    if len(plain) < 4:
        return ""
    return "…" + plain[-4:]
