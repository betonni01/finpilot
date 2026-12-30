"""Paramètres du serveur FINPILOT. Tout se configure par variables d'environnement."""
import os
from datetime import timedelta
from pathlib import Path

import dj_database_url
from corsheaders.defaults import default_headers

BASE_DIR = Path(__file__).resolve().parent.parent


def env_bool(name: str, default: bool = False) -> bool:
    return os.environ.get(name, str(default)).lower() in ("1", "true", "yes", "on")


def env_list(name: str, default: str = "") -> list[str]:
    return [x.strip() for x in os.environ.get(name, default).split(",") if x.strip()]


DEBUG = env_bool("DJANGO_DEBUG", False)
import sys  # noqa: E402

_TESTING = "pytest" in sys.modules or "test" in sys.argv
SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY") or ("dev-insecure-key-for-local-tests-only-0123456789" if DEBUG or _TESTING else "")
if not SECRET_KEY:
    raise RuntimeError("DJANGO_SECRET_KEY doit être défini en production.")

ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1")
_render_host = os.environ.get("RENDER_EXTERNAL_HOSTNAME", "")
if _render_host and _render_host not in ALLOWED_HOSTS:
    ALLOWED_HOSTS.append(_render_host)
CSRF_TRUSTED_ORIGINS = env_list("DJANGO_CSRF_TRUSTED_ORIGINS")

INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "rest_framework",
    "rest_framework_simplejwt.token_blacklist",
    "corsheaders",
    "sync",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "sync.middleware.BodyLimitMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
]

ROOT_URLCONF = "finpilot_server.urls"
WSGI_APPLICATION = "finpilot_server.wsgi.application"
TEMPLATES: list = []

DATABASES = {
    "default": dj_database_url.config(default=f"sqlite:///{BASE_DIR / 'db.sqlite3'}", conn_max_age=60)
}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 10}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "fr-fr"
TIME_ZONE = "Europe/Paris"
USE_TZ = True

# Les documents justificatifs voyagent dans la synchro : on accepte des requêtes plus grosses.
DATA_UPLOAD_MAX_MEMORY_SIZE = int(os.environ.get("FINPILOT_MAX_REQUEST_MB", "40")) * 1024 * 1024

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["sync.auth.SessionAwareJWTAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["sync.auth.SafeJSONParser", "rest_framework.parsers.FormParser", "rest_framework.parsers.MultiPartParser"],
    "DEFAULT_THROTTLE_RATES": {"auth": os.environ.get("FINPILOT_AUTH_RATE", "10/min"), "user": "600/min",
                               # Visiteurs non connectés (pages publiques, renouvellement de session) : par adresse IP. Large, car au Bénin
                               # beaucoup de téléphones sortent par la même adresse de l'opérateur.
                               "anon": os.environ.get("FINPILOT_ANON_RATE", "300/min")},
    "DEFAULT_THROTTLE_CLASSES": ["rest_framework.throttling.AnonRateThrottle", "rest_framework.throttling.UserRateThrottle"],
    "EXCEPTION_HANDLER": "rest_framework.views.exception_handler",
    # Nombre de relais devant l'API (Render : 2, Cloudflare puis Render ; Docker avec Caddy : 1).
    # L'adresse du client est lue à cette position en partant de la fin de X-Forwarded-For, que le client ne peut pas falsifier.
    # Render ajoute la variable RENDER : sans FINPILOT_PROXIES, on prend 2 relais (Cloudflare puis Render),
    # sinon toutes les connexions sembleraient venir de la même adresse (limites d'essais partagées).
    "NUM_PROXIES": int(os.environ.get("FINPILOT_PROXIES", "2" if os.environ.get("RENDER") else "0")),
}

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=15),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=int(os.environ.get("FINPILOT_SESSION_DAYS", "30"))),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "UPDATE_LAST_LOGIN": True,
}

CORS_ALLOWED_ORIGINS = env_list("FINPILOT_CORS_ORIGINS")
# Site du service client MINIYI (équipe) : il parle au même serveur que l'application et l'administration.
FINPILOT_DESK_URL = os.environ.get("FINPILOT_DESK_URL", "https://miniyi-support.web.app").rstrip("/")
if CORS_ALLOWED_ORIGINS and FINPILOT_DESK_URL and FINPILOT_DESK_URL not in CORS_ALLOWED_ORIGINS:
    CORS_ALLOWED_ORIGINS.append(FINPILOT_DESK_URL)
# Adresses du domaine miniyi.bj, acceptées en plus de celles de Render pendant (et après) le déménagement.
MINIYI_ORIGINS = ["https://finpilot.miniyi.bj", "https://admin-finpilot.miniyi.bj", "https://support.miniyi.bj",
                  "https://miniyi-support.web.app"]  # ancienne adresse du service client, toujours ouverte
if CORS_ALLOWED_ORIGINS:
    CORS_ALLOWED_ORIGINS += [o for o in MINIYI_ORIGINS if o not in CORS_ALLOWED_ORIGINS]
CORS_ALLOW_ALL_ORIGINS = DEBUG and not CORS_ALLOWED_ORIGINS
CORS_ALLOW_HEADERS = list(default_headers) + ["x-finpilot-mfa"]

# Inscription : "open" (libre, pour les essais), "invite" (code requis) ou "closed". Le tout premier compte devient administrateur.
FINPILOT_REGISTRATION = os.environ.get("FINPILOT_REGISTRATION", "open").lower()
FINPILOT_QUOTA_MB = int(os.environ.get("FINPILOT_QUOTA_MB", "250"))
# Contre les faux comptes en masse : comptes créés par adresse internet et par jour (assez large : au Bénin, beaucoup
# de téléphones partagent la même adresse chez l'opérateur), et pour toute la plateforme par heure.
FINPILOT_SIGNUPS_PER_IP_DAY = int(os.environ.get("FINPILOT_SIGNUPS_PER_IP_DAY", "20"))
FINPILOT_SIGNUPS_PER_HOUR = int(os.environ.get("FINPILOT_SIGNUPS_PER_HOUR", "300"))
FINPILOT_PUBLIC_URL = os.environ.get("FINPILOT_PUBLIC_URL", "")
# Adresse publique de cette API, pour les liens envoyés par e-mail (Render la donne lui-même).
FINPILOT_API_URL = os.environ.get("FINPILOT_API_URL") or os.environ.get("RENDER_EXTERNAL_URL", "")
# Clé secrète du réveil externe (/api/tick/) : rappels, expirations, serveur gardé éveillé. Vide = désactivé.
FINPILOT_TICK_KEY = os.environ.get("FINPILOT_TICK_KEY", "")
# Sur une base vide, seul ce compte (e-mail ou numéro) devient administrateur à l'inscription. Vide : personne.
FINPILOT_BOOTSTRAP_ADMIN = os.environ.get("FINPILOT_BOOTSTRAP_ADMIN", "").strip()
# Clé à saisir pour activer la double authentification d'un administrateur (preuve d'accès au serveur, en plus du mot de passe).
FINPILOT_ADMIN_ENROLL_KEY = os.environ.get("FINPILOT_ADMIN_ENROLL_KEY", "").strip()
# Paiements en mode test (bouton « Confirmer le paiement test ») : ouverts en développement, réservés à l'équipe en production.
FINPILOT_TEST_PAYMENTS = os.environ.get("FINPILOT_TEST_PAYMENTS", "1" if DEBUG else "0") == "1"
# Cagnotte famille avec du vrai argent : seulement après l'accord écrit de FedaPay (sinon mode test uniquement).
FINPILOT_POT_LIVE = os.environ.get("FINPILOT_POT_LIVE", "0") == "1"

# Courriel (facultatif) : pour envoyer les codes de réinitialisation de mot de passe
EMAIL_HOST = os.environ.get("EMAIL_HOST", "")
EMAIL_PORT = int(os.environ.get("EMAIL_PORT", "587"))
EMAIL_HOST_USER = os.environ.get("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = os.environ.get("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = env_bool("EMAIL_USE_TLS", True)
DEFAULT_FROM_EMAIL = os.environ.get("DEFAULT_FROM_EMAIL", "FINPILOT <no-reply@localhost>")
EMAIL_BACKEND = "django.core.mail.backends.smtp.EmailBackend" if EMAIL_HOST else "django.core.mail.backends.locmem.EmailBackend"
# Clé Resend (re_…) : un expéditeur pour toute l'application. Chaque code part vers l'e-mail du compte.
RESEND_API_KEY = os.environ.get("RESEND_API_KEY", "")
BREVO_API_KEY = os.environ.get("BREVO_API_KEY", "")

VAPID_PUBLIC_KEY = os.environ.get("VAPID_PUBLIC_KEY", "")
VAPID_PRIVATE_KEY = os.environ.get("VAPID_PRIVATE_KEY", "")
VAPID_SUBJECT = os.environ.get("VAPID_SUBJECT", "mailto:admin@example.com")

SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_CONTENT_TYPE_NOSNIFF = True
if not DEBUG:
    SECURE_HSTS_SECONDS = 31536000

LOGGING = {
    "version": 1,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": os.environ.get("DJANGO_LOG_LEVEL", "INFO")},
}
