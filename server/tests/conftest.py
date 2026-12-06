import pytest
from django.core.cache import cache


@pytest.fixture(autouse=True)
def _reset_throttles(settings):
    cache.clear()
    settings.FINPILOT_REGISTRATION = "open"  # les tests de synchro créent plusieurs comptes librement
    settings.FINPILOT_TEST_PAYMENTS = True  # paiements simulés, comme en développement
    yield


def give_plan(email, code="essentiel"):
    """Donne une formule active à un compte de test (comme un don depuis l'admin)."""
    from datetime import timedelta
    from django.contrib.auth import get_user_model
    from django.utils import timezone
    from sync.platform_models import Plan, Subscription
    from sync.platform_ops import ensure_catalog
    ensure_catalog()
    user = get_user_model().objects.get(email=email)
    Subscription.objects.create(user=user, plan=Plan.objects.get(code=code), status="active", source="grant",
                                started_at=timezone.now(), current_period_end=timezone.now() + timedelta(days=30))
    return user
