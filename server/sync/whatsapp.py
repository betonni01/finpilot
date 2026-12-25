"""Envoi automatique par WhatsApp (API officielle de Meta). ÉTEINT tant que FINPILOT_WA_ENABLED ne vaut pas 1.

Il faut un compte WhatsApp professionnel, un numéro réservé à MINIYI, un moyen de paiement chez Meta et deux modèles de
message approuvés (catégorie utilitaire, langue fr), chacun avec un bouton lien dont l'adresse finit par {{1}} :
- alerte : « Alerte d'urgence : {{1}} demande de l'aide… » ; bouton : <API>/api/alerts/v/{{1}}
- fin d'alerte : « Nouvelle de {{1}} : {{2}} » ; même bouton.
Variables : FINPILOT_WA_ENABLED, FINPILOT_WA_TOKEN, FINPILOT_WA_PHONE_ID, FINPILOT_WA_TEMPLATE, FINPILOT_WA_TEMPLATE_END,
FINPILOT_WA_VERSION. Mode d'emploi : deploy/WHATSAPP.md."""
import json
import os
import re
import urllib.error
import urllib.request

TIMEOUT = 15


class WhatsAppError(OSError):
    pass


def _env(name, default=""):
    return os.environ.get(f"FINPILOT_WA_{name}", default).strip()


def enabled() -> bool:
    return _env("ENABLED") == "1" and all(_env(k) for k in ("TOKEN", "PHONE_ID", "TEMPLATE", "TEMPLATE_END"))


def send(to: str, end: bool, params: list, link: str) -> str:
    """Remet le message à WhatsApp et renvoie son identifiant. « Remis » ne veut pas dire « lu »."""
    if not enabled():
        raise WhatsAppError("WhatsApp n'est pas activé.")
    if not re.fullmatch(r"\+\d{8,15}", to or ""):
        raise WhatsAppError("Numéro invalide.")
    payload = {
        "messaging_product": "whatsapp", "to": to.lstrip("+"), "type": "template",
        "template": {
            "name": _env("TEMPLATE_END" if end else "TEMPLATE"), "language": {"code": "fr"},
            "components": [
                {"type": "body", "parameters": [{"type": "text", "text": str(p)} for p in params]},
                {"type": "button", "sub_type": "url", "index": "0", "parameters": [{"type": "text", "text": link}]},
            ],
        },
    }
    version = re.sub(r"[^v0-9.]", "", _env("VERSION", "v24.0"))
    req = urllib.request.Request(
        f"https://graph.facebook.com/{version}/{re.sub(r'[^0-9]', '', _env('PHONE_ID'))}/messages", data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {_env('TOKEN')}", "Content-Type": "application/json", "User-Agent": "FinPilot/1.1"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as res:
            out = json.loads(res.read() or b"{}")
    except urllib.error.HTTPError as exc:
        raise WhatsAppError(f"WhatsApp a refusé l'envoi ({exc.code}).") from None
    except Exception as exc:
        raise WhatsAppError(f"WhatsApp injoignable ({type(exc).__name__}).") from None
    mid = ((out.get("messages") or [{}])[0]).get("id", "")
    if not mid:
        raise WhatsAppError("WhatsApp n'a pas confirmé l'envoi.")
    return mid
