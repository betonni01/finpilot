"""Envoi de SMS (codes de vérification). Le fournisseur se choisit par variables d'environnement :
FINPILOT_SMS_PROVIDER = console (par défaut : rien ne part, journal seulement) | twilio | plivo
FINPILOT_SMS_ID, FINPILOT_SMS_TOKEN : identifiants du fournisseur ; FINPILOT_SMS_FROM : expéditeur (ex. FINPILOT)."""
import base64
import json
import logging
import os
import re
import urllib.parse
import urllib.request

log = logging.getLogger("finpilot.sms")
TIMEOUT = 15


class SmsError(OSError):
    pass


def provider() -> str:
    return os.environ.get("FINPILOT_SMS_PROVIDER", "console").strip().lower() or "console"


def sms_enabled() -> bool:
    """Vrai seulement si un vrai fournisseur est réglé avec ses identifiants."""
    return provider() != "console" and bool(os.environ.get("FINPILOT_SMS_ID")) and bool(os.environ.get("FINPILOT_SMS_TOKEN"))


def redact(text: str) -> str:
    """Ce qu'on garde en base : jamais le code lui-même (le support voit la liste des messages)."""
    return re.sub(r"\d{4,}", "••••••", text or "")


def _post(url: str, data: bytes, headers: dict) -> dict:
    headers = {"User-Agent": "FinPilot/1.1 (+https://finpilot-pilotage.web.app)", **headers}  # sinon Cloudflare : erreur 1010
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as res:  # noqa: S310 (adresses fixes ci-dessous)
            return json.loads(res.read() or b"{}")
    except Exception as exc:  # réseau, 4xx, 5xx
        raise SmsError(f"Envoi SMS refusé : {type(exc).__name__}") from None


def send_sms(to: str, text: str) -> str:
    """Envoie le SMS et renvoie l'identifiant du fournisseur. Lève SmsError en cas d'échec."""
    if not re.fullmatch(r"\+\d{8,15}", to or ""):
        raise SmsError("Numéro invalide.")
    name, sid, token = provider(), os.environ.get("FINPILOT_SMS_ID", ""), os.environ.get("FINPILOT_SMS_TOKEN", "")
    sender = os.environ.get("FINPILOT_SMS_FROM", "FINPILOT")[:11]
    if name == "console" or not sid or not token:
        log.info("SMS simulé vers %s : %s", to[:-4] + "••••", redact(text))
        return "console"
    auth = "Basic " + base64.b64encode(f"{sid}:{token}".encode()).decode()
    if name == "twilio":
        data = urllib.parse.urlencode({"To": to, "From": sender, "Body": text}).encode()
        out = _post(f"https://api.twilio.com/2010-04-01/Accounts/{urllib.parse.quote(sid)}/Messages.json", data,
                    {"Authorization": auth, "Content-Type": "application/x-www-form-urlencoded"})
        return str(out.get("sid", ""))
    if name == "plivo":
        data = json.dumps({"src": sender, "dst": to.lstrip("+"), "text": text}).encode()
        out = _post(f"https://api.plivo.com/v1/Account/{urllib.parse.quote(sid)}/Message/", data,
                    {"Authorization": auth, "Content-Type": "application/json"})
        return str((out.get("message_uuid") or [""])[0])
    raise SmsError("Fournisseur SMS inconnu.")
