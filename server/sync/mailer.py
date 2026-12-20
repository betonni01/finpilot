"""Envoi du code de mot de passe à l'adresse du compte qui le demande, via Resend."""
import json
import logging
import re
import urllib.error
import urllib.request

from django.conf import settings
from django.core.mail import send_mail

log = logging.getLogger(__name__)


def _saved():
    from .models import Mailbox
    try:
        return Mailbox.objects.filter(pk=1).first()
    except Exception:
        return None


def resend_key() -> str:
    for raw in (getattr(settings, "RESEND_API_KEY", ""), settings.BREVO_API_KEY):
        key = (raw or "").strip()
        if key.startswith("re_"):
            return key
    box = _saved()
    key = (box.brevo_key or "").strip() if box else ""
    return key if key.startswith("re_") else ""


def mail_enabled() -> bool:
    if settings.EMAIL_HOST or resend_key():
        return True
    return False


def _sender():
    box = _saved()
    raw = (box.from_email if box and box.from_email else "") or settings.DEFAULT_FROM_EMAIL or "FINPILOT <no-reply@localhost>"
    match = re.match(r"\s*(.*)<([^>]+)>\s*$", raw)
    if match:
        return (match.group(1).strip().strip('"') or "FINPILOT"), match.group(2).strip()
    return "FINPILOT", raw.strip()


def explain_mail_error(exc: Exception) -> str:
    text = str(exc).lower()
    if "1010" in text:
        return "Le service d'envoi a refusé la connexion du serveur (erreur 1010). Mets le serveur à jour puis réessaie."
    if any(s in text for s in ("401", "403", "invalid api", "api key", "unauthorized")):
        return "Resend a refusé la clé. Dans Resend, ouvre API Keys et colle une clé qui commence par re_."
    if any(s in text for s in ("domain", "not verified", "from", "sender")):
        return "L'adresse d'expédition doit appartenir à un domaine ajouté dans Resend. Copie les enregistrements DNS indiqués, puis réessaie."
    if "only send" in text or "testing" in text:
        return "Cette clé ne peut écrire qu'à toi. Ajoute ton domaine dans Resend pour écrire à tes amis."
    return "L'e-mail n'a pas pu être envoyé. Réessaie dans un moment."


def _send_resend(to: str, subject: str, body: str, key: str):
    name, email = _sender()
    payload = json.dumps({
        "from": f"{name} <{email}>",
        "to": [to],
        "subject": subject,
        "text": body,
    }).encode()
    req = urllib.request.Request(
        "https://api.resend.com/emails",
        data=payload,
        # Sans User-Agent, Cloudflare (devant api.resend.com) refuse « Python-urllib » : « error code: 1010 ».
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json", "User-Agent": "FinPilot/1.1 (+https://finpilot-pilotage.web.app)"},
    )
    try:
        urllib.request.urlopen(req, timeout=20)
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")[:300]
        log.warning("envoi Resend refusé (%s)", e.code)
        raise OSError(detail or "envoi impossible") from e


def deliver(to: str, subject: str, body: str):
    if settings.EMAIL_HOST:
        send_mail(subject, body, settings.DEFAULT_FROM_EMAIL, [to], fail_silently=False)
        return
    key = resend_key()
    if not key:
        raise OSError("expéditeur manquant")
    _send_resend(to, subject, body, key)


def send_reset_code(to: str, code: str, hours: int = 1):
    """Envoie le code à cette adresse, et à aucune autre."""
    duree = f"{hours} heure" if hours == 1 else f"{hours} heures"
    url = settings.FINPILOT_PUBLIC_URL
    deliver(to, "FINPILOT : code de réinitialisation", (
        f"Ton code de réinitialisation FINPILOT est : {code}\n"
        f"Il est valable {duree}.\n"
        + (f"Application : {url}\n" if url else "")
        + "\nCe code change seulement le mot de passe de ce compte. "
        "Tes données restent déchiffrables avec ta phrase secrète.\n"
        "Si tu n'as rien demandé, ignore ce message."
    ))


def send_test(to: str):
    deliver(to, "FINPILOT : essai d'envoi", "Ceci est un essai. Aucun mot de passe n'a été changé.\nSi tu lis ce message, les codes de mot de passe peuvent partir.")
