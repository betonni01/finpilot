"""Envoi du code de mot de passe à l'adresse du compte qui le demande."""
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


def mail_enabled() -> bool:
    if settings.EMAIL_HOST or settings.BREVO_API_KEY:
        return True
    box = _saved()
    return bool(box and box.brevo_key and box.from_email)


def _sender():
    box = _saved()
    raw = (box.from_email if box and box.from_email else "") or settings.DEFAULT_FROM_EMAIL or "FINPILOT <no-reply@localhost>"
    match = re.match(r"\s*(.*)<([^>]+)>\s*$", raw)
    if match:
        return (match.group(1).strip().strip('"') or "FINPILOT"), match.group(2).strip()
    return "FINPILOT", raw.strip()


def _brevo_key():
    if settings.BREVO_API_KEY:
        return settings.BREVO_API_KEY
    box = _saved()
    return box.brevo_key if box else ""


def send_reset_code(to: str, code: str, hours: int = 1):
    """Envoie le code à cette adresse, et à aucune autre."""
    duree = f"{hours} heure" if hours == 1 else f"{hours} heures"
    subject = "FINPILOT : code de réinitialisation"
    url = settings.FINPILOT_PUBLIC_URL
    body = (
        f"Ton code de réinitialisation FINPILOT est : {code}\n"
        f"Il est valable {duree}.\n"
        + (f"Application : {url}\n" if url else "")
        + "\nCe code change seulement le mot de passe de ce compte. "
        "Tes données restent déchiffrables avec ta phrase secrète.\n"
        "Si tu n'as rien demandé, ignore ce message."
    )
    key = _brevo_key()
    if key and not settings.EMAIL_HOST:
        name, email = _sender()
        payload = json.dumps({
            "sender": {"name": name, "email": email},
            "to": [{"email": to}],
            "subject": subject,
            "textContent": body,
        }).encode()
        req = urllib.request.Request(
            "https://api.brevo.com/v3/smtp/email",
            data=payload,
            headers={"api-key": key, "Content-Type": "application/json", "accept": "application/json"},
        )
        try:
            urllib.request.urlopen(req, timeout=20)
        except urllib.error.HTTPError as e:
            log.warning("envoi Brevo refusé (%s)", e.code)
            raise OSError("envoi impossible") from e
        return
    send_mail(subject, body, settings.DEFAULT_FROM_EMAIL, [to], fail_silently=False)
