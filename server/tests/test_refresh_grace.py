"""Une réponse de renouvellement perdue ne doit pas déconnecter la personne (bogue « reconnecte-toi » sur les offres)."""
import pytest
from rest_framework.test import APIClient

PWD = "Un mot de passe solide 42"


def login(email):
    APIClient().post("/api/auth/register/", {"email": email, "password": PWD}, format="json")
    return APIClient().post("/api/auth/token/", {"username": email, "password": PWD}, format="json").data


def refresh(tok):
    return APIClient().post("/api/auth/token/refresh/", {"refresh": tok}, format="json")


@pytest.mark.django_db
def test_lost_refresh_response_is_forgiven_once():
    t = login("perdu@x.fr")
    first = refresh(t["refresh"])
    assert first.status_code == 200
    # La réponse s'est perdue : l'app renvoie l'ancien jeton. Il passe une fois, puis plus jamais.
    again = refresh(t["refresh"])
    assert again.status_code == 200 and again.data["refresh"] != t["refresh"]
    assert refresh(t["refresh"]).status_code == 401
    assert refresh(again.data["refresh"]).status_code == 200
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {again.data['access']}")
    assert c.get("/api/billing/me/").status_code == 200


@pytest.mark.django_db
def test_no_grace_after_sessions_closed(settings):
    t = login("ferme@x.fr")
    first = refresh(t["refresh"])
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {first.data['access']}")
    assert c.post("/api/auth/logout-all/", {}, format="json").status_code in (200, 204)
    assert refresh(t["refresh"]).status_code == 401
    assert refresh(first.data["refresh"]).status_code == 401
    assert refresh("pas-un-jeton").status_code == 401
