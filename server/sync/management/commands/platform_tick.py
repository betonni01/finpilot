"""Fait avancer les abonnements, les alertes d'expiration et les contrôles techniques."""
from django.core.management.base import BaseCommand

from sync.platform_ops import refresh_states, run_checks


class Command(BaseCommand):
    help = "Met à jour les périodes de grâce et enregistre un contrôle technique."

    def handle(self, *args, **options):
        refresh_states()
        checks = run_checks()
        bad = [c.service for c in checks if not c.ok]
        self.stdout.write(self.style.WARNING("Contrôles en échec : " + ", ".join(bad)) if bad else self.style.SUCCESS("Contrôles techniques à jour."))
