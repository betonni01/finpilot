"""L'administration n'accepte que le jeton émis par le portail, pas celui de l'application."""
from rest_framework.permissions import BasePermission

from .platform_ops import token_portal


class IsAdminPortal(BasePermission):
    message = "Connexion au portail d'administration requise."

    def has_permission(self, request, view):
        user = request.user
        return bool(user and user.is_authenticated and user.is_staff and token_portal(request) == "admin")
