"""Pause de sécurité de la cagnotte : carte SIM volée ou mot de passe pris sur un faux site.

Le pirate se connecte depuis un autre appareil : pendant 24 h (48 h après un mot de passe réinitialisé
par code), ce compte ne peut ni sortir d'argent de la cagnotte ni changer ses règles, et les autres
parents sont prévenus pour avoir le temps de le bloquer.
"""
from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from sync.models import Notice
from sync.platform_models import PotSpend, Profile
from tests.test_pot import PWD, VENDEUR, make_family, topup_sandbox


def login(email, password=PWD):
    r = APIClient().post("/api/auth/token/", {"username": email, "password": password}, format="json")
    assert r.status_code == 200, r.data
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
    return c


def end_hold(email):
    Profile.objects.filter(user__username=email).update(pot_hold_until=timezone.now() - timedelta(seconds=1))


@pytest.mark.django_db
def test_new_login_pauses_the_pot_and_warns_the_other_parent():
    papa, maman, kid = make_family()
    topup_sandbox(maman, 5000)
    assert papa.put("/api/family/", {"managers": ["maman@x.fr"]}, format="json").status_code == 200

    pirate = login("papa@x.fr")  # le mot de passe de papa, tapé sur un autre téléphone
    st = pirate.get("/api/family/pot/").data
    assert st["hold_until"] is not None
    r = pirate.post("/api/family/pot/spend/", {"proof": PWD, "amount": 3000, "phone": VENDEUR}, format="json")
    assert r.status_code == 423 and r.data["code"] == "hold"
    assert not PotSpend.objects.exists()
    # Il ne peut pas non plus changer les numéros ni les règles, ni débloquer quelqu'un.
    assert pirate.put("/api/family/", {"wallets": {"papa@x.fr": "0197000099"}}, format="json").status_code == 423
    assert pirate.put("/api/family/", {"approve_above": 0, "limits": {"enfant@x.fr": 900000}}, format="json").status_code == 423
    # Bloquer reste possible (c'est une protection), débloquer non.
    assert pirate.put("/api/family/", {"blocked": ["enfant@x.fr"]}, format="json").status_code == 200
    assert pirate.put("/api/family/", {"blocked": []}, format="json").status_code == 423
    # Le budget de la maison (chiffré) se modifie toujours.
    assert pirate.put("/api/family/", {"payload": "QUJDRA"}, format="json").status_code == 200

    # Maman est prévenue, et peut payer et bloquer le compte de papa.
    assert Notice.objects.filter(user__username="maman@x.fr", body__contains="nouvel appareil").exists()
    assert maman.post("/api/family/pot/spend/", {"proof": PWD, "amount": 500, "phone": VENDEUR}, format="json").status_code == 201

    # Le délai passé, papa paie normalement.
    end_hold("papa@x.fr")
    assert pirate.get("/api/family/pot/").data["hold_until"] is None
    assert pirate.post("/api/family/pot/spend/", {"proof": PWD, "amount": 500, "phone": VENDEUR}, format="json").status_code == 201


@pytest.mark.django_db
def test_paused_parent_cannot_accept_a_request():
    papa, maman, kid = make_family()
    topup_sandbox(papa, 5000)
    assert papa.put("/api/family/", {"approve_above": 1000}, format="json").status_code == 200
    big = kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 2000, "phone": VENDEUR}, format="json")
    assert big.data["status"] == "awaiting"
    pirate = login("papa@x.fr")
    r = pirate.post(f"/api/family/pot/spend/{big.data['id']}/", {"action": "accept", "proof": PWD}, format="json")
    assert r.status_code == 423
    assert pirate.post(f"/api/family/pot/spend/{big.data['id']}/", {"action": "refuse"}, format="json").status_code == 200


@pytest.mark.django_db
def test_password_reset_by_code_pauses_for_48_hours():
    from sync.accounts import _create_reset
    from django.contrib.auth import get_user_model
    papa, maman, kid = make_family()
    assert papa.put("/api/family/", {"managers": ["maman@x.fr"]}, format="json").status_code == 200
    user = get_user_model().objects.get(username="papa@x.fr")
    code = _create_reset(user)
    r = APIClient().post("/api/auth/password-reset/confirm/", {"email": "papa@x.fr", "code": code, "new_password": "Nouveau mot de passe 99"}, format="json")
    assert r.status_code == 200, r.data
    until = Profile.objects.get(user=user).pot_hold_until
    assert until > timezone.now() + timedelta(hours=47)
    assert Notice.objects.filter(user__username="maman@x.fr", body__contains="réinitialisé").exists()


@pytest.mark.django_db
def test_signup_does_not_pause_the_pot():
    """Le compte créé sur le téléphone de l'enfant peut payer tout de suite : seule une connexion avec mot de passe déclenche la pause."""
    papa, maman, kid = make_family()
    topup_sandbox(papa, 5000)
    assert kid.get("/api/family/pot/").data["hold_until"] is None
    assert kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 500, "phone": VENDEUR}, format="json").status_code == 201


@pytest.mark.django_db
def test_logging_in_again_on_a_known_phone_does_not_pause():
    """Beto, 8 déc : se reconnecter sur son propre téléphone ne doit pas bloquer la cagnotte 24 h."""
    APIClient().post("/api/auth/register/", {"email": "papa@x.fr", "password": PWD, "device": "telephone-de-papa-0001"}, format="json")
    r = APIClient().post("/api/auth/token/", {"username": "papa@x.fr", "password": PWD, "device": "telephone-de-papa-0001"}, format="json")
    assert r.status_code == 200
    assert Profile.objects.get(user__username="papa@x.fr").pot_hold_until is None
    # Un autre appareil (SIM volée, faux site) : pause.
    APIClient().post("/api/auth/token/", {"username": "papa@x.fr", "password": PWD, "device": "telephone-du-pirate-99"}, format="json")
    assert Profile.objects.get(user__username="papa@x.fr").pot_hold_until is not None
    # Sans identifiant d'appareil (ancienne version de l'app) : pause aussi.
    end_hold("papa@x.fr")
    APIClient().post("/api/auth/token/", {"username": "papa@x.fr", "password": PWD}, format="json")
    assert Profile.objects.get(user__username="papa@x.fr").pot_hold_until > timezone.now()
