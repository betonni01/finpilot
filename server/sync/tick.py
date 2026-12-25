"""Tâches régulières sans service payant : un réveil gratuit externe (par exemple cron-job.org) appelle
/api/tick/ toutes les 10 minutes. Cela envoie les rappels, fait expirer les abonnements à l'heure,
et garde le serveur gratuit de Render éveillé (il s'endort après 15 minutes sans visite)."""
import hmac
import logging

from django.conf import settings
from django.core.cache import cache
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

log = logging.getLogger(__name__)


def _key_ok(request) -> bool:
    expected = settings.FINPILOT_TICK_KEY
    given = request.headers.get("X-Tick-Key") or ""  # jamais dans l'adresse : elle finit dans les journaux
    return bool(expected) and len(expected) >= 24 and hmac.compare_digest(given.encode(), expected.encode())


def run_tick() -> dict:
    """Le travail régulier : rappels, abonnements terminés, e-mails reçus, contrôles (une fois par heure)."""
    done = {"reminders": 0, "subscriptions": False, "checks": False}
    if settings.VAPID_PRIVATE_KEY:
        from .management.commands.send_reminders import run_once
        try:
            done["reminders"] = run_once()
        except Exception:  # un rappel en échec ne doit pas bloquer le reste
            log.exception("Rappels : échec")
    from .platform_ops import refresh_states, run_checks
    refresh_states()
    done["subscriptions"] = True
    # E-mails reçus par le service client (boîte Gmail) : rangés comme des demandes.
    try:
        from .inbox_mail import poll
        done["mail"] = poll()
    except Exception:
        log.exception("Boîte du service client : échec")
    # Alertes d'urgence : relance ce qui n'est pas parti, efface les vieilles positions.
    try:
        from .alerts import retry_and_purge
        retry_and_purge()
    except Exception:
        log.exception("Alertes d'urgence : échec")
    # Contrôles techniques : une fois par heure au plus.
    if cache.add("finpilot-tick-checks", 1, timeout=3600):
        run_checks()
        done["checks"] = True
    return done


@api_view(["GET", "POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([])
def tick(request):
    if not _key_ok(request):
        return Response({"detail": "Introuvable."}, status=404)
    cache.set("finpilot-wake", 1, timeout=WAKE_EVERY)  # le 2e réveil n'a pas besoin de refaire le travail
    return Response({"ok": True, **run_tick()})


WAKE_EVERY = 9 * 60


@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([])
def wake(request):
    """2e réveil, sans clé (GitHub Actions toutes les 5 à 10 min, voir .github/workflows/reveil.yml) : garde le serveur
    éveillé et fait le travail régulier au plus une fois toutes les 9 minutes, même si cron-job.org s'arrête.
    N'importe qui peut l'appeler : au pire, le travail tourne une fois par 9 min, comme prévu ; rien n'est renvoyé."""
    ran = bool(cache.add("finpilot-wake", 1, timeout=WAKE_EVERY))
    if ran:
        try:
            run_tick()
        except Exception:
            log.exception("Réveil : échec")
    return Response({"ok": True, "ran": ran})
