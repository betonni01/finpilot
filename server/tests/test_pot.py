"""Cagnotte famille : versements, paiement d'un vendeur, plafond du jour, accord d'un parent, blocage."""
import pytest
from rest_framework.test import APIClient

from sync import card
from sync.platform_models import PaymentProvider, PotSpend
from sync.platform_ops import ensure_catalog
from sync.secrets import seal

PWD = "Un mot de passe solide 42"
FID = "famille-pot-0123456789"
VENDEUR = "0197123456"


def reg(email):
    r = APIClient().post("/api/auth/register/", {"email": email, "password": PWD}, format="json")
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
    return c


def make_family():
    reg("admin@x.fr")
    papa, maman, kid = reg("papa@x.fr"), reg("maman@x.fr"), reg("enfant@x.fr")
    sub = papa.post("/api/billing/subscribe/", {"plan": "famille", "cycle": "monthly", "country": "BJ", "phone": "+22901971234", "method": "sandbox"}, format="json")
    papa.post(f"/api/payments/{sub.data['payment']['reference']}/simulate/")
    assert papa.post("/api/family/", {"id": FID, "name": "Maison", "payload": "QUJD", "currency": "XOF"}, format="json").status_code == 201
    for who, c in (("maman@x.fr", maman), ("enfant@x.fr", kid)):
        papa.post("/api/family/members/", {"email": who}, format="json")
        assert c.post("/api/family/join/", {"id": FID}, format="json").status_code == 200
    return papa, maman, kid


def topup_sandbox(c, amount):
    r = c.post("/api/family/pot/topup/", {"amount": amount}, format="json")
    assert r.status_code == 201, r.data
    assert r.data["test_mode"] is True and r.data["redirect_url"] == ""
    c.post(f"/api/payments/{r.data['payment']['reference']}/simulate/")


@pytest.mark.django_db
def test_pot_sandbox_flow():
    papa, maman, kid = make_family()
    stranger = reg("autre@x.fr")
    assert stranger.get("/api/family/pot/").status_code == 404

    topup_sandbox(papa, 3000)
    topup_sandbox(maman, 2000)
    st = kid.get("/api/family/pot/").data
    assert st["open"] and st["balance"] == 5000 and st["parent"] is False and len(st["deposits"]) == 2

    # Réglages : maman gère avec papa ; plafond 2 000 F par jour pour l'enfant, accord au-delà de 1 000 F.
    assert kid.put("/api/family/", {"approve_above": 0}, format="json").status_code == 403
    assert papa.put("/api/family/", {"managers": ["maman@x.fr"], "limits": {"enfant@x.fr": 2000}}, format="json").status_code == 200
    assert maman.put("/api/family/", {"approve_above": 1000}, format="json").status_code == 200
    assert maman.put("/api/family/", {"managers": []}, format="json").status_code == 403

    assert kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 500, "phone": "12"}, format="json").status_code == 400
    assert kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 500, "phone": "+22507123456"}, format="json").status_code == 400

    s = kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 300, "phone": VENDEUR, "label": "Bouillie"}, format="json")
    assert s.status_code == 201 and s.data["status"] == "sent" and s.data["phone"] == "+2290197123456"
    again = kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 300, "phone": VENDEUR, "idempotency": "k1"}, format="json")
    assert again.status_code == 201
    assert kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 300, "phone": VENDEUR, "idempotency": "k1"}, format="json").status_code == 200

    big = kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 1200, "phone": VENDEUR}, format="json")
    assert big.status_code == 201 and big.data["status"] == "awaiting"
    st = kid.get("/api/family/pot/").data
    assert st["balance"] == 5000 - 300 - 300 - 1200 and st["left_today"] == 200
    over = kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 300, "phone": VENDEUR}, format="json")
    assert over.status_code == 409 and over.data["code"] == "daily_limit" and over.data["left"] == 200

    assert kid.post(f"/api/family/pot/spend/{big.data['id']}/", {"action": "accept", "proof": PWD}, format="json").status_code == 403
    ok = maman.post(f"/api/family/pot/spend/{big.data['id']}/", {"action": "accept", "proof": PWD}, format="json")
    assert ok.status_code == 200 and ok.data["status"] == "sent" and ok.data["decided_by"] == "maman@x.fr"
    assert papa.post(f"/api/family/pot/spend/{big.data['id']}/", {"action": "refuse"}, format="json").status_code == 409

    # Le vendeur n'est visible en entier que par les parents et l'auteur.
    papa.put("/api/family/", {"limits": {}}, format="json")
    seen = [x["phone"] for x in maman.get("/api/family/pot/").data["spends"]]
    assert all(p == "+2290197123456" for p in seen)

    # Demande refusée : l'argent revient dans la cagnotte.
    r = kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 1500, "phone": VENDEUR}, format="json")
    before = papa.get("/api/family/pot/").data["balance"]
    papa.post(f"/api/family/pot/spend/{r.data['id']}/", {"action": "refuse"}, format="json")
    assert papa.get("/api/family/pot/").data["balance"] == before + 1500

    # Pas assez d'argent ; un parent n'a pas besoin d'accord.
    poor = papa.post("/api/family/pot/spend/", {"proof": PWD, "amount": 999999, "phone": VENDEUR}, format="json")
    assert poor.status_code == 409 and poor.data["code"] == "balance"
    assert papa.post("/api/family/pot/spend/", {"proof": PWD, "amount": 1500, "phone": VENDEUR}, format="json").data["status"] == "sent"

    # Téléphone volé : un parent bloque l'enfant à distance.
    assert maman.put("/api/family/", {"blocked": ["enfant@x.fr"]}, format="json").status_code == 200
    blocked = kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 100, "phone": VENDEUR}, format="json")
    assert blocked.status_code == 403 and blocked.data["code"] == "blocked"
    assert maman.put("/api/family/", {"blocked": ["maman@x.fr"]}, format="json").status_code == 403

    # Pas de suppression de la famille tant qu'il reste de l'argent.
    assert papa.get("/api/family/pot/").data["balance"] > 0
    assert papa.delete("/api/family/").status_code == 409


@pytest.mark.django_db
def test_pot_closed_without_test_rights(settings):
    papa, _, kid = make_family()
    settings.FINPILOT_TEST_PAYMENTS = False
    assert papa.get("/api/family/pot/").data["open"] is False
    assert papa.post("/api/family/pot/topup/", {"amount": 1000}, format="json").status_code == 403
    assert kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 100, "phone": VENDEUR}, format="json").status_code == 403


@pytest.fixture
def fedapay(monkeypatch):
    ensure_catalog()
    p = PaymentProvider.objects.get(code="fedapay")
    p.active, p.secret_enc, p.mode = True, seal("sk_sandbox_test"), "test"
    p.save()
    state = {"tx": "pending", "payout": "pending", "calls": []}

    def fake(provider, method, path, body=None):
        state["calls"].append((method, path, body))
        if method == "POST" and path == "/transactions":
            state["amount"] = body["amount"]
            return {"v1/transaction": {"id": 4242, "status": "pending"}}
        if path.endswith("/token"):
            return {"token": "tok", "url": "https://sandbox-process.fedapay.com/tok"}
        if path.startswith("/transactions/"):
            return {"v1/transaction": {"id": 4242, "status": state["tx"], "amount": state["amount"], "currency": {"iso": "XOF"}}}
        if method == "POST" and path == "/payouts":
            return {"id": 77, "status": "pending"}
        if path == "/payouts/start":
            return [{"id": 77, "status": "started"}]
        if path == "/payouts/77":
            return {"id": 77, "status": state["payout"], "last_error_code": "invalid_number" if state["payout"] == "failed" else None}
        raise AssertionError(path)
    monkeypatch.setattr(card, "_call", fake)
    return state


@pytest.mark.django_db
def test_pot_fedapay_sandbox(fedapay):
    papa, _, kid = make_family()
    r = papa.post("/api/family/pot/topup/", {"amount": 5000, "return_to": "http://localhost:4173/"}, format="json")
    assert r.status_code == 201 and r.data["redirect_url"].startswith("https://sandbox-process.fedapay.com/")
    assert papa.get("/api/family/pot/").data["balance"] == 0
    fedapay["tx"] = "approved"
    papa.get(f"/api/payments/{r.data['payment']['reference']}/")
    assert kid.get("/api/family/pot/").data["balance"] == 5000

    s = kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 1000, "phone": VENDEUR, "label": "Cahier"}, format="json")
    assert s.status_code == 201 and s.data["status"] == "sending"
    body = next(b for m, p, b in fedapay["calls"] if p == "/payouts")
    assert body["amount"] == 1000 and body["currency"] == {"iso": "XOF"} and body["customer"]["phone_number"] == {"number": "+2290197123456", "country": "bj"}
    assert ("PUT", "/payouts/start", {"payouts": [{"id": 77}]}) in fedapay["calls"]
    fedapay["payout"] = "sent"
    st = kid.get("/api/family/pot/").data
    assert st["spends"][0]["status"] == "sent" and st["balance"] == 4000

    # Envoi refusé par FedaPay (ex. numéro Celtiis) : l'argent redevient disponible.
    fedapay["payout"] = "failed"
    f = kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 700, "phone": VENDEUR}, format="json")
    assert f.data["status"] == "failed" and "invalid_number" in f.data["error"]
    assert kid.get("/api/family/pot/").data["balance"] == 4000
    assert PotSpend.objects.filter(status="sent").count() == 1


@pytest.mark.django_db
def test_pot_live_needs_switch(fedapay, settings):
    papa, _, _ = make_family()
    p = PaymentProvider.objects.get(code="fedapay")
    p.mode = "live"
    p.save()
    settings.FINPILOT_TEST_PAYMENTS = False
    assert papa.get("/api/family/pot/").data["open"] is False
    settings.FINPILOT_POT_LIVE = True
    st = papa.get("/api/family/pot/").data
    assert st["open"] is True and st["test_mode"] is False


@pytest.mark.django_db
def test_pot_transfer_to_own_number():
    papa, _, kid = make_family()
    topup_sandbox(papa, 3000)
    papa.put("/api/family/", {"limits": {"enfant@x.fr": 2000}}, format="json")
    # Aucun numéro enregistré par un parent : impossible de transférer.
    r = kid.post("/api/family/pot/spend/", {"proof": PWD, "kind": "transfert", "amount": 500}, format="json")
    assert r.status_code == 400 and r.data["code"] == "no_number"
    assert kid.put("/api/family/", {"wallets": {"enfant@x.fr": "0166554433"}}, format="json").status_code == 403
    assert papa.put("/api/family/", {"wallets": {"enfant@x.fr": "12"}}, format="json").status_code == 400
    assert papa.put("/api/family/", {"wallets": {"enfant@x.fr": "0166554433"}}, format="json").status_code == 200
    # Le numéro donné est ignoré : l'argent va toujours au numéro enregistré par le parent.
    t = kid.post("/api/family/pot/spend/", {"proof": PWD, "kind": "transfert", "amount": 1500, "phone": "0197123456"}, format="json")
    assert t.status_code == 201 and t.data["kind"] == "transfert" and t.data["phone"] == "+2290166554433" and t.data["status"] == "sent"
    st = kid.get("/api/family/pot/").data
    assert st["my_number"] == "+2290166554433" and st["left_today"] == 500 and st["balance"] == 1500
    assert kid.post("/api/family/pot/spend/", {"proof": PWD, "kind": "transfert", "amount": 600}, format="json").data["code"] == "daily_limit"
    assert kid.post("/api/family/pot/spend/", {"proof": PWD, "kind": "vol", "amount": 100}, format="json").status_code == 400


@pytest.mark.django_db
def test_pot_needs_proof_and_allowed_vendor():
    papa, maman, kid = make_family()
    topup_sandbox(papa, 3000)
    # Le cousin qui a le téléphone et le coffre de l'enfant, mais pas sa phrase secrète : rien ne part.
    r = kid.post("/api/family/pot/spend/", {"amount": 500, "phone": VENDEUR}, format="json")
    assert r.status_code == 403 and r.data["code"] == "proof"
    assert kid.post("/api/family/pot/spend/", {"proof": "mauvaise", "amount": 500, "phone": VENDEUR}, format="json").status_code == 403
    for _ in range(10):
        kid.post("/api/family/pot/spend/", {"proof": "mauvaise", "amount": 500, "phone": VENDEUR}, format="json")
    assert kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 500, "phone": VENDEUR}, format="json").status_code == 429
    assert kid.get("/api/family/pot/").data["balance"] == 3000

    # Vendeurs autorisés seulement.
    assert papa.put("/api/family/", {"vendors": [{"phone": "0155443322", "name": "Maman Bouillie"}], "vendors_only": True}, format="json").status_code == 200
    no = papa.post("/api/family/pot/spend/", {"proof": PWD, "amount": 500, "phone": VENDEUR}, format="json")
    assert no.status_code == 403 and no.data["code"] == "vendor"
    ok = papa.post("/api/family/pot/spend/", {"proof": PWD, "amount": 500, "phone": "01 55 44 33 22"}, format="json")
    assert ok.status_code == 201 and ok.data["status"] == "sent"
    st = maman.get("/api/family/pot/").data
    assert st["vendors_only"] and st["vendors"][0]["name"] == "Maman Bouillie"

    # Un parent doit aussi prouver qui il est pour accepter une demande.
    papa.put("/api/family/", {"approve_above": 100, "vendors_only": False}, format="json")
    from django.core.cache import cache
    from sync.platform_models import LoginAttempt
    LoginAttempt.objects.all().delete()
    cache.clear()
    req = kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 400, "phone": VENDEUR}, format="json")
    assert req.data["status"] == "awaiting"
    assert maman.post(f"/api/family/pot/spend/{req.data['id']}/", {"action": "accept"}, format="json").status_code == 403
    assert papa.post(f"/api/family/pot/spend/{req.data['id']}/", {"action": "accept", "proof": PWD}, format="json").data["status"] == "sent"


def test_period_start_benin():
    from datetime import datetime, timezone as tz
    from sync.family import period_start
    # Dimanche 6 déc 2026 à 23 h 30 UTC = lundi 7 déc 0 h 30 au Bénin.
    now = datetime(2026, 12, 6, 23, 30, tzinfo=tz.utc)
    assert period_start("day", now).isoformat() == "2026-12-07T00:00:00+01:00"
    assert period_start("week", now).isoformat() == "2026-12-07T00:00:00+01:00"
    assert period_start("month", now).isoformat() == "2026-12-01T00:00:00+01:00"
    assert period_start("week", datetime(2026, 12, 13, 12, tzinfo=tz.utc)).isoformat() == "2026-12-07T00:00:00+01:00"


@pytest.mark.django_db
def test_pot_monthly_limit():
    from datetime import timedelta
    from sync.family import day_start, period_start
    papa, _, kid = make_family()
    topup_sandbox(papa, 9000)
    assert papa.put("/api/family/", {"limits": {"enfant@x.fr": 5000}, "limit_periods": {"enfant@x.fr": "year"}}, format="json").status_code == 400
    assert papa.put("/api/family/", {"limit_periods": {"inconnu@x.fr": "month"}}, format="json").status_code == 400
    assert kid.put("/api/family/", {"limit_periods": {"enfant@x.fr": "month"}}, format="json").status_code == 403
    r = papa.put("/api/family/", {"limits": {"enfant@x.fr": 5000}, "limit_periods": {"enfant@x.fr": "month"}}, format="json")
    assert r.status_code == 200 and r.data["limit_periods"] == {"enfant@x.fr": "month"}
    s = kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 3000, "phone": VENDEUR}, format="json")
    assert s.status_code == 201
    # Paiement fait au début du mois : il compte encore pour le plafond du mois.
    PotSpend.objects.filter(pk=s.data["id"]).update(created_at=period_start("month") + timedelta(minutes=1))
    st = kid.get("/api/family/pot/").data
    assert st["limit_period"] == "month" and st["left_today"] == 2000
    over = kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 2500, "phone": VENDEUR}, format="json")
    assert over.status_code == 409 and over.data["period"] == "month" and "du mois" in over.data["detail"]
    # Avec un plafond par jour, ce paiement d'un autre jour ne compterait plus.
    if day_start() > period_start("month"):
        papa.put("/api/family/", {"limit_periods": {}}, format="json")
        assert kid.get("/api/family/pot/").data["left_today"] == 5000


@pytest.mark.django_db
def test_other_parent_sets_limits_when_allowed():
    papa, maman, kid = make_family()
    lim = {"papa@x.fr": 0, "maman@x.fr": 0, "enfant@x.fr": 2000}
    # Sans le droit : refusé, même si maman gère la cagnotte.
    papa.put("/api/family/", {"managers": ["maman@x.fr"]}, format="json")
    assert maman.put("/api/family/", {"limits": lim}, format="json").status_code == 403
    assert maman.put("/api/family/", {"limit_managers": ["maman@x.fr"]}, format="json").status_code == 403
    r = papa.put("/api/family/", {"limit_managers": ["maman@x.fr"]}, format="json")
    assert r.status_code == 200 and r.data["limit_managers"] == ["maman@x.fr"]
    me = maman.get("/api/family/").data["family"]
    assert me["can_set_limits"] is True and kid.get("/api/family/").data["family"]["can_set_limits"] is False
    # L'app renvoie tout le monde, avec « par jour » pour le créateur et pour elle : accepté tant que rien ne change pour eux.
    ok = maman.put("/api/family/", {"limits": lim, "limit_periods": {"papa@x.fr": "day", "maman@x.fr": "day", "enfant@x.fr": "week"}}, format="json")
    assert ok.status_code == 200 and ok.data["limits"] == {"enfant@x.fr": 2000} and ok.data["limit_periods"] == {"enfant@x.fr": "week"}
    # Ni son propre plafond, ni celui du créateur ; et rien d'autre que les plafonds.
    assert maman.put("/api/family/", {"limits": {**lim, "maman@x.fr": 500}}, format="json").status_code == 403
    assert maman.put("/api/family/", {"limit_periods": {"papa@x.fr": "month"}}, format="json").status_code == 403
    assert maman.put("/api/family/", {"name": "X", "limits": lim}, format="json").status_code == 403
    assert kid.put("/api/family/", {"limits": {"enfant@x.fr": 0}}, format="json").status_code == 403
    # Le créateur retire maman des parents : le droit part avec.
    papa.put("/api/family/", {"managers": []}, format="json")
    assert maman.get("/api/family/").data["family"]["can_set_limits"] is False
    assert maman.put("/api/family/", {"limits": lim}, format="json").status_code == 403


@pytest.mark.django_db
def test_pot_needs_fcfa_family():
    papa, _, kid = make_family()
    assert papa.get("/api/family/").data["family"]["currency"] == "XOF"
    # Famille réglée en euros : les plafonds seraient en centimes d'euro, la cagnotte refuse.
    assert papa.put("/api/family/", {"currency": "EUR"}, format="json").status_code == 200
    assert kid.put("/api/family/", {"currency": "XOF"}, format="json").status_code == 403
    assert papa.put("/api/family/", {"currency": "euro"}, format="json").status_code == 400
    st = kid.get("/api/family/pot/").data
    assert st["currency_ok"] is False
    r = papa.post("/api/family/pot/topup/", {"amount": 1000}, format="json")
    assert r.status_code == 409 and r.data["code"] == "currency"
    assert kid.post("/api/family/pot/spend/", {"proof": PWD, "amount": 100, "phone": VENDEUR}, format="json").data["code"] == "currency"
    papa.put("/api/family/", {"currency": "XOF"}, format="json")
    topup_sandbox(papa, 1000)



@pytest.mark.django_db
def test_member_names_sealed():
    papa, _, kid = make_family()
    assert kid.put("/api/family/name/", {"name": "c2NlbGxl"}, format="json").status_code == 200
    assert papa.get("/api/family/").data["family"]["names"] == {"enfant@x.fr": "c2NlbGxl"}
    assert kid.put("/api/family/name/", {"name": "x" * 601}, format="json").status_code == 400
    # un membre retiré : son prénom part avec lui
    papa.delete("/api/family/members/", {"email": "enfant@x.fr"}, format="json")
    assert papa.get("/api/family/").data["family"]["names"] == {}
