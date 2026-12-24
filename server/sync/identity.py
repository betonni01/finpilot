"""Identifiant de connexion : adresse e-mail ou numéro de téléphone (Bénin par défaut)."""
import base64
import hashlib
import re

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PHONE_RE = re.compile(r"^\+\d{8,15}$")
AUTH_ITER = 100_000


def normalize_login(value: str) -> str:
    """Même règle que l'application (src/sync/identity.ts) : e-mail en minuscules, téléphone au format +229…"""
    s = str(value or "").strip().lower()
    if "@" in s:
        return s
    digits = re.sub(r"[\s.\-()/]", "", s)
    if digits.startswith("00"):
        digits = "+" + digits[2:]
    if not digits.startswith("+") and digits.isdigit():
        if len(digits) == 10 and digits.startswith("01"):
            digits = "+229" + digits
        elif len(digits) == 8:
            digits = "+22901" + digits
        else:
            digits = "+" + digits
    return digits


def is_email(login: str) -> bool:
    """Adresse valide au sens de Django (pas de balises ni de caractères qui pourraient piéger un écran ou un e-mail)."""
    if not EMAIL_RE.match(login) or len(login) > 200:
        return False
    from django.core.exceptions import ValidationError
    from django.core.validators import validate_email
    try:
        validate_email(login)
    except ValidationError:
        return False
    return True


def is_phone(login: str) -> bool:
    return bool(PHONE_RE.match(login))


def new_phone_error(raw: str) -> str:
    """Contrôle plus strict à la création d'un compte : un numéro mal tapé (un chiffre en trop ou en moins)
    donnait « +0… », un compte que la personne ne retrouvait plus en tapant son vrai numéro."""
    s = re.sub(r"[\s.\-()/]", "", str(raw or "").strip())
    if "@" in s:
        return ""
    if s.isdigit() and not s.startswith("00") and not (len(s) == 10 and s.startswith("01")) and len(s) != 8:
        return "Un numéro béninois a 10 chiffres et commence par 01 (ex. 01 97 12 34 56). Pour un autre pays, commence par + et l'indicatif."
    login = normalize_login(raw)
    if is_phone(login) and (login.startswith("+0") or (login.startswith("+229") and len(login) != 14)):
        return "Ce numéro n'est pas complet ou a un chiffre en trop. Exemple : 01 97 12 34 56."
    return ""


def auth_secret(password: str, login: str) -> str:
    """Ce que l'application envoie à la place du mot de passe : le serveur ne reçoit jamais le mot de passe lui-même,
    qui protège aussi la clé de chiffrement des données."""
    raw = hashlib.pbkdf2_hmac("sha256", password.encode(), f"finpilot-auth|{login}".encode(), AUTH_ITER, 32)
    return base64.b64encode(raw).decode()


def display(user) -> str:
    return user.email or user.username
