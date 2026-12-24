"""2e réveil sans clé : garde le serveur éveillé et fait le travail régulier au plus une fois toutes les 9 minutes."""
import pytest
from django.core.cache import cache
from rest_framework.test import APIClient


@pytest.mark.django_db
def test_wake_runs_at_most_once_per_window(monkeypatch, settings):
    c = APIClient()
    c.get("/api/health/")  # charge l'appli avant d'importer le module (sinon import circulaire de DRF)
    from sync import tick
    cache.clear()
    runs = []
    monkeypatch.setattr(tick, "run_tick", lambda: runs.append(1) or {})
    assert c.get("/api/wake/").data == {"ok": True, "ran": True}
    assert c.get("/api/wake/").data == {"ok": True, "ran": False}
    assert len(runs) == 1
    # Un passage de cron-job.org (avec la clé) compte aussi : le réveil ne refait pas le travail.
    cache.clear()
    settings.FINPILOT_TICK_KEY = "k" * 32
    assert c.post("/api/tick/", HTTP_X_TICK_KEY="k" * 32).status_code == 200
    assert c.get("/api/wake/").data["ran"] is False
    cache.clear()
