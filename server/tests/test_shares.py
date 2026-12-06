import pytest
from rest_framework.test import APIClient

from tests.conftest import give_plan

PWD = "Un mot de passe solide 42"
SID = "abcdefghijklmnopqrstuv"


def auth_user(email):
    c = APIClient()
    r = c.post("/api/auth/register/", {"email": email, "password": PWD, "invite": ""}, format="json")
    assert r.status_code == 201
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
    return c


@pytest.fixture
def open_reg(settings):
    settings.FINPILOT_REGISTRATION = "open"


@pytest.mark.django_db
def test_only_the_owner_can_publish_and_anyone_logged_in_can_read(open_reg):
    owner = auth_user("orga@x.fr")
    member = auth_user("membre@x.fr")
    give_plan("orga@x.fr")
    give_plan("membre@x.fr")
    stranger = APIClient()

    assert stranger.get(f"/api/shares/{SID}/").status_code == 401
    assert member.put(f"/api/shares/{SID}/", {"payload": "Y2lwaGVy"}, format="json").status_code == 200
    # le membre a créé le sien : l'organisateur ne peut pas l'écraser
    assert owner.put(f"/api/shares/{SID}/", {"payload": "YXV0cmU="}, format="json").status_code == 403

    own = "Zm9sbG93"
    assert owner.put("/api/shares/zzzzzzzzzzzzzzzz/", {"payload": own}, format="json").status_code == 200
    got = member.get("/api/shares/zzzzzzzzzzzzzzzz/")
    assert got.status_code == 200 and got.data["payload"] == own
    assert member.delete("/api/shares/zzzzzzzzzzzzzzzz/").status_code == 403
    assert owner.delete("/api/shares/zzzzzzzzzzzzzzzz/").status_code == 204
    assert member.get("/api/shares/zzzzzzzzzzzzzzzz/").status_code == 404


@pytest.mark.django_db
def test_rejects_a_short_id_and_a_huge_payload(open_reg):
    owner = auth_user("orga2@x.fr")
    assert owner.put("/api/shares/court/", {"payload": "YQ=="}, format="json").status_code == 400
    assert owner.put(f"/api/shares/{SID}/", {"payload": "A" * 150_001}, format="json").status_code == 400


@pytest.mark.django_db
def test_free_cannot_start_a_shared_board_but_members_join_free(open_reg):
    free = auth_user("free@x.fr")
    r = free.put(f"/api/shares/{SID}/", {"payload": "Y2lwaGVy"}, format="json")
    assert r.status_code == 403 and r.data["code"] == "plan_required" and r.data["feature"] == "sharing"
    orga = auth_user("orga3@x.fr")
    give_plan("orga3@x.fr")
    assert orga.put(f"/api/shares/{SID}/", {"payload": "Y2lwaGVy"}, format="json").status_code == 200
    assert free.post(f"/api/shares/{SID}/claim/", {"seat": "p1"}, format="json").status_code == 200
    # Rappels : la formule Free n'en programme pas.
    r = free.post("/api/push/reminders/", {"reminders": []}, format="json")
    assert r.data["scheduled"] == 0 and r.data["plan_required"] is True


@pytest.mark.django_db
def test_board_and_member_limits_follow_the_organizer_plan(open_reg):
    orga = auth_user("orga4@x.fr")
    give_plan("orga4@x.fr")  # Essentiel : 5 tontines, 20 membres
    for i in range(5):
        assert orga.put(f"/api/shares/{'t' * 15}{i}/", {"payload": "YQ=="}, format="json").status_code == 200
    r = orga.put(f"/api/shares/{'t' * 15}9/", {"payload": "YQ=="}, format="json")
    assert r.status_code == 403 and r.data["limit"] == "cotisations"
    # un suivi existant se met toujours à jour
    assert orga.put(f"/api/shares/{'t' * 15}0/", {"payload": "Yg=="}, format="json").status_code == 200
    # une dette ne compte pas comme une tontine
    assert orga.put(f"/api/shares/{'d' * 16}/", {"payload": "YQ==", "owner_seat": "creditor"}, format="json").status_code == 200
    board = f"{'t' * 15}0"
    from sync.models import BoardClaim, SharedBoard
    from django.contrib.auth import get_user_model
    row = SharedBoard.objects.get(pk=board)
    User = get_user_model()
    for i in range(20):
        BoardClaim.objects.create(board=row, user=User.objects.create_user(f"m{i}", f"m{i}@x.fr"), seat=f"s{i}")
    late = auth_user("late@x.fr")
    r = late.post(f"/api/shares/{board}/claim/", {"seat": "s99"}, format="json")
    assert r.status_code == 403 and r.data["limit"] == "participants"
