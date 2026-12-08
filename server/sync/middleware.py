"""Garde-fous appliqués avant toute lecture du corps de la requête."""
import os

from django.http import JsonResponse

# Django ne borne pas la taille des fichiers envoyés (il les écrit sur le disque au fil de l'eau) :
# on refuse tout de suite une requête annoncée plus grosse que ce que l'API accepte vraiment
# (pièces d'une demande au service client : 40 Mo ; synchro : FINPILOT_MAX_REQUEST_MB).
MAX_BODY = int(os.environ.get("FINPILOT_MAX_BODY_MB", "48")) * 1024 * 1024


class BodyLimitMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        try:
            size = int(request.META.get("CONTENT_LENGTH") or 0)
        except ValueError:
            return JsonResponse({"detail": "Taille de requête illisible."}, status=400)
        if size > MAX_BODY:
            return JsonResponse({"detail": f"Envoi trop lourd (maximum {MAX_BODY // (1024 * 1024)} Mo)."}, status=413)
        return self.get_response(request)
