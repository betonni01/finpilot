"""Envoi du code de mot de passe à l'adresse du compte qui le demande."""
import json
import logging
import re
import smtplib
import urllib.error
import urllib.request
from email.message import EmailMessage

from django.conf import settings
from django.core.mail import send_mail

log = logging.getLogger(__name__)


def _saved():
    from .models import Mailbox
    try:
        return Mailbox.objects.filter(pk=1).first()
    except Exception:
        return None


def _smtp_ready(box) -> bool:
    return bool(box and box.smtp_user and box.smtp_password and box.from_email)


def mail_enabled() -> bool:
    if settings.EMAIL_HOST or settings.BREVO_API_KEY:
        return True
    box = _saved()
    return _smtp_ready(box) or bool(box and box.brevo_key and box.from_email)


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
    return (box.brevo_key or "").strip() if box else ""


def explain_mail_error(exc: Exception) -> str:
    text = str(exc).lower()
    if any(s in text for s in ("535", "authentic", "unauthorized", "401", "invalid login")):
        return "Brevo a refusé l'identifiant ou la clé. Utilise le login SMTP et la clé SMTP de Brevo, pas le mot de passe du site."
    if any(s in text for s in ("sender", "not valid", "from address", "not verified")):
        return "L'adresse d'expédition n'est pas validée dans Brevo. Ouvre Senders, valide-la, puis réessaie."
    if any(s in text for s in ("not yet activated", "account_under_validation", "permission_denied")):
        return "Le compte Brevo n'est pas encore activé. Termine la validation demandée par Brevo, puis réessaie."
    return "L'e-mail n'a pas pu être envoyé. Réessaie dans un moment."


def _send_smtp(to: str, subject: str, body: str):
    box = _saved()
    name, email = _sender()
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = f"{name} <{email}>"
    msg["To"] = to
    msg.set_content(body)
    with smtplib.SMTP("smtp-relay.brevo.com", 587, timeout=20) as server:
        server.starttls()
        server.login(box.smtp_user.strip(), box.smtp_password.strip())
        server.send_message(msg)


def _send_api(to: str, subject: str, body: str, key: str):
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
        detail = e.read().decode(errors="replace")[:300]
        log.warning("envoi Brevo refusé (%s)", e.code)
        raise OSError(detail or "envoi impossible") from e


def deliver(to: str, subject: str, body: str):
    box = _saved()
    if _smtp_ready(box) and not settings.EMAIL_HOST:
        _send_smtp(to, subject, body)
        return
    key = _brevo_key()
    if key and not settings.EMAIL_HOST:
        _send_api(to, subject, body, key)
        return
    send_mail(subject, body, settings.DEFAULT_FROM_EMAIL, [to], fail_silently=False)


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
