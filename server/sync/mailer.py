"""Envoi des e-mails de l'application : Brevo (clé xkeysib-…), Resend (clé re_…) ou SMTP.

Brevo accepte un expéditeur Gmail vérifié par un simple clic dans un e-mail, sans nom de domaine :
c'est la voie tant que le domaine n'est pas acheté. Resend exige un domaine vérifié."""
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


def seal_key(plain: str) -> str:
    """La clé d'envoi est gardée chiffrée en base (clé dérivée de SECRET_KEY, qui n'est que sur Render)."""
    from .secrets import seal
    return "enc:" + seal(plain) if plain else ""


def open_key(raw: str) -> str:
    raw = (raw or "").strip()
    if raw.startswith("enc:"):
        from .secrets import open_secret
        return open_secret(raw[4:])
    return raw  # ancienne valeur en clair, rechiffrée par la migration 0036


def saved_key(box) -> str:
    return open_key(box.brevo_key if box else "")


UA = "FinPilot/1.1 (+https://finpilot-pilotage.web.app)"


def _keys():
    box = _saved()
    raw = [getattr(settings, "RESEND_API_KEY", ""), settings.BREVO_API_KEY, saved_key(box)]
    return [(k or "").strip() for k in raw if (k or "").strip()]


def brevo_key() -> str:
    # La clé enregistrée dans l'admin passe avant celle de Render : c'est la plus récente.
    for key in reversed(_keys()):
        if key.startswith("xkeysib-"):
            return key
    return ""


def resend_key() -> str:
    for raw in (getattr(settings, "RESEND_API_KEY", ""), settings.BREVO_API_KEY):
        key = (raw or "").strip()
        if key.startswith("re_"):
            return key
    box = _saved()
    key = saved_key(box)
    return key if key.startswith("re_") else ""


def mail_enabled() -> bool:
    return bool(settings.EMAIL_HOST or brevo_key() or resend_key())


def _sender():
    box = _saved()
    raw = (box.from_email if box and box.from_email else "") or settings.DEFAULT_FROM_EMAIL or "FINPILOT <no-reply@localhost>"
    match = re.match(r"\s*(.*)<([^>]+)>\s*$", raw)
    if match:
        return (match.group(1).strip().strip('"') or "FINPILOT"), match.group(2).strip()
    return "FINPILOT", raw.strip()


def explain_mail_error(exc: Exception) -> str:
    text = str(exc).lower()
    if "brevo" in text:
        if "sender" in text or "expéditeur" in text:
            return "Brevo ne connaît pas cette adresse d'expédition. Dans Brevo, ouvre Expéditeurs, ajoute-la et clique le lien reçu par e-mail."
        if "unauthorized" in text or "key" in text or "401" in text:
            return "Brevo a refusé la clé. Dans Brevo, ouvre SMTP et API, onglet Clés API, et colle une clé qui commence par xkeysib-."
        if "injoignable" in text:
            return "Le serveur n'a pas pu joindre Brevo. Réessaie dans un moment."
        if "not yet activated" in text or "activated" in text:
            return "Le compte Brevo n'est pas encore activé pour l'envoi. Termine l'inscription chez Brevo (profil, téléphone)."
        return "Brevo n'a pas pu envoyer l'e-mail. Réessaie dans un moment."
    if "domain is not verified" in text or ("gmail.com" in text and "domain" in text):
        return "Resend refuse les adresses Gmail sans nom de domaine. Passe par Brevo (gratuit) : colle une clé Brevo xkeysib- dans Paramètres › Envoi des e-mails."
    if "1010" in text:
        return "Le service d'envoi a refusé la connexion du serveur (erreur 1010). Mets le serveur à jour puis réessaie."
    if any(s in text for s in ("401", "403", "invalid api", "api key", "unauthorized")):
        return "Resend a refusé la clé. Dans Resend, ouvre API Keys et colle une clé qui commence par re_."
    if any(s in text for s in ("domain", "not verified", "from", "sender")):
        return "L'adresse d'expédition doit appartenir à un domaine ajouté dans Resend. Copie les enregistrements DNS indiqués, puis réessaie."
    if "only send" in text or "testing" in text:
        return "Cette clé ne peut écrire qu'à toi. Ajoute ton domaine dans Resend pour écrire à tes amis."
    return "L'e-mail n'a pas pu être envoyé. Réessaie dans un moment."


def _reply_to() -> str:
    """Les réponses des clients vont dans la boîte Gmail lue par le service client, si elle est réglée."""
    box = _saved()
    return (box.imap_user or "").strip() if box else ""


def mail_error_text(exc: Exception) -> str:
    """Pour le suivi des envois : l'explication en clair, puis la réponse brute du service (raccourcie)."""
    raw = str(exc).strip()
    return f"{explain_mail_error(exc)} ({raw[:140]})"[:300] if raw else explain_mail_error(exc)


def _send_resend(to: str, subject: str, body: str, key: str, from_name: str = ""):
    name, email = _sender()
    name = from_name or name
    payload = json.dumps({
        "from": f"{name} <{email}>",
        "to": [to],
        "subject": subject,
        "text": body,
        **({"reply_to": _reply_to()} if _reply_to() else {}),
    }).encode()
    req = urllib.request.Request(
        "https://api.resend.com/emails",
        data=payload,
        # Sans User-Agent, Cloudflare (devant api.resend.com) refuse « Python-urllib » : « error code: 1010 ».
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json", "User-Agent": UA},
    )
    try:
        urllib.request.urlopen(req, timeout=20)
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")[:300]
        log.warning("envoi Resend refusé (%s)", e.code)
        raise OSError(detail or "envoi impossible") from e


def _send_brevo(to: str, subject: str, body: str, key: str, from_name: str = ""):
    name, email = _sender()
    name = from_name or name
    payload = json.dumps({
        "sender": {"name": name, "email": email},
        "to": [{"email": to}],
        "subject": subject,
        "textContent": body,
        **({"replyTo": {"email": _reply_to()}} if _reply_to() else {}),
    }).encode()
    req = urllib.request.Request(
        "https://api.brevo.com/v3/smtp/email",
        data=payload,
        headers={"api-key": key, "Content-Type": "application/json", "Accept": "application/json", "User-Agent": UA},
    )
    try:
        urllib.request.urlopen(req, timeout=20)
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")[:300]
        log.warning("envoi Brevo refusé (%s)", e.code)
        raise OSError(f"Brevo {e.code} {detail}".strip()) from e
    except urllib.error.URLError as e:
        # Réseau : le message parle de Brevo, pas d'une clé Resend.
        raise OSError(f"Brevo injoignable : {e.reason}") from e


def deliver(to: str, subject: str, body: str, from_name: str = ""):
    """from_name : nom affiché de l'expéditeur (ex. « Service client MINIYI » pour les autres applis)."""
    if settings.EMAIL_HOST:
        send_mail(subject, body, settings.DEFAULT_FROM_EMAIL, [to], fail_silently=False)
        return
    key = brevo_key()
    if key:
        _send_brevo(to, subject, body, key, from_name)
        return
    key = resend_key()
    if not key:
        raise OSError("expéditeur manquant")
    _send_resend(to, subject, body, key, from_name)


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
