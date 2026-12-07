import pytest
from rest_framework.test import APIClient

KEY = "k" * 32


@pytest.mark.django_db
def test_tick_needs_the_secret(settings):
    settings.FINPILOT_TICK_KEY = ""
    assert APIClient().post("/api/tick/", HTTP_X_TICK_KEY="").status_code == 404
    settings.FINPILOT_TICK_KEY = KEY
    assert APIClient().post("/api/tick/", HTTP_X_TICK_KEY="faux").status_code == 404
    r = APIClient().post("/api/tick/", HTTP_X_TICK_KEY=KEY)
    assert r.status_code == 200 and r.data["subscriptions"] is True
    # La clé dans l'adresse finirait dans les journaux : seule l'en-tête compte.
    assert APIClient().get(f"/api/tick/?key={KEY}").status_code == 404
    assert APIClient().get("/api/tick/", HTTP_X_TICK_KEY=KEY).status_code == 200


@pytest.mark.django_db
def test_tick_sends_due_reminders(settings, monkeypatch):
    from datetime import timedelta

    from django.contrib.auth import get_user_model
    from django.utils import timezone

    from sync.models import PushSubscription, Reminder
    settings.FINPILOT_TICK_KEY = KEY
    settings.VAPID_PRIVATE_KEY = "x"
    sent = []
    monkeypatch.setattr("pywebpush.webpush", lambda subscription_info, data, **kw: sent.append(__import__("json").loads(data)))
    u = get_user_model().objects.create_user("a@x.fr", "a@x.fr", "pw-pw-pw-pw")
    PushSubscription.objects.create(user=u, endpoint="https://fcm.googleapis.com/x", p256dh="p", auth="a")
    Reminder.objects.create(user=u, key="k1", title="Loyer demain", body="60 000 F", fire_at=timezone.now() - timedelta(minutes=1))
    r = APIClient().post("/api/tick/", HTTP_X_TICK_KEY=KEY)
    assert r.data["reminders"] == 1 and sent[0]["title"] == "Loyer demain"
