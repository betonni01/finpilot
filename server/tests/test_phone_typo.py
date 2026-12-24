"""Un numéro mal tapé à l'inscription (un chiffre en trop ou en moins) est refusé au lieu de créer un compte « +0… » introuvable."""
import pytest

from sync.identity import new_phone_error
from tests.test_platform import reg


def test_new_phone_error_rules():
    assert new_phone_error("01 68 77 92 916")
    assert new_phone_error("01 97 12 34 5")
    assert new_phone_error("+229 01 97 12 34 567")
    assert not new_phone_error("01 97 12 34 56")
    assert not new_phone_error("97 12 34 56")
    assert not new_phone_error("+225 07 07 07 07 07")
    assert not new_phone_error("awa@mail.bj")


@pytest.mark.django_db
def test_register_refuses_typo_number():
    r = reg("01 68 77 92 916")
    assert r.status_code == 400 and "10 chiffres" in str(r.data)
    assert reg("01 68 77 92 91").status_code == 201


@pytest.mark.django_db
def test_contact_refuses_incomplete_number():
    from rest_framework.test import APIClient
    c = APIClient()
    r = c.post("/api/contact/", {"name": "Awa", "phone": "01 97 12 34 5", "message": "Je ne retrouve plus mon compte."}, format="json")
    assert r.status_code == 400 and "pas complet" in r.data["detail"]
    r = c.post("/api/contact/", {"name": "Awa", "phone": "01 97 12 34 56", "message": "Je ne retrouve plus mon compte."}, format="json")
    assert r.status_code == 201
    from sync.platform_models import Ticket
    assert Ticket.objects.get(pk=r.data["id"]).requester_phone == "+2290197123456"


@pytest.mark.django_db
def test_signup_text_migration_replaces_old_welcome():
    from importlib import import_module
    from django.apps import apps
    from sync.platform_models import NotifTemplate
    NotifTemplate.objects.create(kind="signup", channel="app", subject="Ton compte FINPILOT est créé", body="Bonjour,\nTon compte {email} est créé. Vérifie cette adresse depuis l'application.")
    NotifTemplate.objects.create(kind="signup", channel="email", subject="Mon texte à moi", body="Écrit dans l'admin")
    import_module("sync.migrations.0039_signup_text").fix(apps, None)
    assert NotifTemplate.objects.get(channel="app", kind="signup").subject == "Bienvenue sur FinPilot"
    assert NotifTemplate.objects.get(channel="email", kind="signup").subject == "Mon texte à moi"
