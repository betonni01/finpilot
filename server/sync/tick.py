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


@api_view(["GET", "POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([])
def tick(request):
    if not _key_ok(request):
        return Response({"detail": "Introuvable."}, status=404)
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
    # Contrôles techniques : une fois par heure au plus.
    if cache.add("finpilot-tick-checks", 1, timeout=3600):
        run_checks()
        done["checks"] = True
    return Response({"ok": True, **done})
