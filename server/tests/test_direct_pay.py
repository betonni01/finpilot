"""Paiement direct des formules (Mobile Money), jours déjà payés déduits, rappel de fin d'essai (Beto, 24 déc 2026)."""
from datetime import timedelta

import pytest
from django.utils import timezone

from sync.models import Notice
from sync.platform_models import AuditLog, MoneyTx, OutboundMessage, Plan, PlatformConfig, Subscription
from sync.platform_ops import refresh_states
from tests.test_platform import PWD, _admin_bootstrap, auth, portal, reg  # noqa: F401

ACC = {"mtn": {"phone": "01 97 00 00 01", "name": "MINIYI TECHNOLOGIES"}}
BUY = {"plan": "essentiel", "cycle": "monthly", "country": "BJ", "phone": "01 96 11 22 33", "method": "direct-mtn"}


def setup():
    reg("admin@x.fr")
    admin = portal("admin@x.fr")
    assert admin.put("/api/pilotage/pay-accounts/", {"accounts": ACC, "password": PWD}, format="json").status_code == 200
    return admin, auth(reg("ami@x.fr"))


def buy(c, **kw):
    return c.post("/api/billing/subscribe/", {**BUY, **kw}, format="json")


def sent(c, r, sms="MP2412.1030.A12345"):
    return c.post(f"/api/payments/{r.data['payment']['reference']}/sent/", {"sms_ref": sms}, format="json")


def check(admin, r, accept=True, reason=""):
    return admin.post(f"/api/pilotage/payments/{r.data['payment']['reference']}/", {"action": "verify", "accept": accept, "reason": reason}, format="json")


def sub_of(email="ami@x.fr"):
    return Subscription.objects.get(user__username=email)


def paid_sub(plan, cycle, price, days):
    s = sub_of()
    s.plan, s.cycle, s.price_amount, s.source, s.status = Plan.objects.get(code=plan), cycle, price, "paid", "active"
    s.current_period_end = timezone.now() + timedelta(days=days)
    s.save()
    return s


@pytest.mark.django_db
def test_direct_payment_from_start_to_active():
    admin, user = setup()
    cat = user.get("/api/billing/catalog/?country=BJ").data
    assert cat["direct"] == [{"operator": "mtn", "label": "MTN MoMo", "phone": "+2290197000001", "name": "MINIYI TECHNOLOGIES"}]
    assert not any(m["code"].startswith("direct") for m in cat["methods"])
    assert user.get("/api/billing/catalog/?country=CI").data["direct"] == []

    assert buy(user, phone="12").status_code == 400
    assert buy(user, method="direct-moov").status_code == 400
    r = buy(user)
    assert r.status_code == 201, r.data
    assert r.data["payment"]["amount"] == 500 and r.data["payment"]["direct"]["phone"] == "+2290197000001"
    assert sub_of().plan.code == "decouverte"
    # On ne peut ni simuler, ni valider soi-même, ni envoyer une fausse référence.
    ref = r.data["payment"]["reference"]
    assert user.post(f"/api/payments/{ref}/simulate/").status_code == 403
    assert sent(user, r, "abc").status_code == 400
    assert auth(reg("autre@x.fr")).post(f"/api/payments/{ref}/sent/", {"sms_ref": "1234567890"}, format="json").status_code == 400
    ok = sent(user, r)
    assert ok.status_code == 200 and ok.data["status"] == "declared" and ok.data["provider_ref"] == "MP24121030A12345"
    assert sub_of().plan.code == "decouverte"
    assert OutboundMessage.objects.filter(user__username="admin@x.fr", kind="account", body__contains="Paiement à vérifier").exists()
    again = buy(user)
    assert again.status_code == 409 and "vérification" in again.data["detail"]

    row = admin.get("/api/pilotage/payments/?status=declared").data["payments"][0]
    assert row["sender"] == "+2290196112233" and row["email"] == "ami@x.fr"
    assert check(admin, r).data["status"] == "succeeded"
    s = sub_of()
    assert (s.plan.code, s.status, s.source) == ("essentiel", "active", "paid")
    assert user.get(f"/api/payments/{ref}/receipt/").status_code == 200


@pytest.mark.django_db
def test_reference_cannot_be_reused_and_refusal_is_in_french():
    admin, user = setup()
    r = buy(user)
    sent(user, r)
    other = auth(reg("ruse@x.fr"))
    r2 = buy(other)
    assert sent(other, r2, "mp2412 1030 a12345").status_code == 400  # la même, tapée autrement
    assert sent(other, r2, "9999999999").status_code == 200
    assert check(admin, r2, False, "Aucun argent reçu").data["status"] == "failed"
    n = Notice.objects.filter(user__username="ruse@x.fr", title__startswith="Paiement").latest("id")
    assert "refusé : Aucun argent reçu" in n.body
    assert sub_of("ruse@x.fr").plan.code == "decouverte"
    assert buy(other).status_code == 201  # peut recommencer


@pytest.mark.django_db
def test_old_declare_route_cannot_name_a_subscription():
    _, user = setup()
    r = user.post("/api/payments/declare/", {"kind": "subscription", "amount": 500}, format="json")
    assert r.status_code == 400


@pytest.mark.django_db
def test_new_direct_replaces_the_unfinished_one_and_old_ones_close():
    _, user = setup()
    a = buy(user)
    b = buy(user, plan="pro")
    assert sent(user, a).status_code == 400
    MoneyTx.objects.filter(reference=b.data["payment"]["reference"]).update(created_at=timezone.now() - timedelta(days=8))
    refresh_states()
    assert set(MoneyTx.objects.values_list("status", flat=True)) == {"cancelled"}


@pytest.mark.django_db
def test_direct_never_for_a_tontine():
    _, user = setup()
    paid_sub("essentiel", "monthly", 500, 20)
    r = user.post("/api/payments/", {"kind": "tontine", "amount": 5000, "currency": "XOF", "country": "BJ", "method": "direct-mtn", "phone": "0196112233"}, format="json")
    assert r.status_code == 400


@pytest.mark.django_db
def test_only_super_admin_with_password_changes_the_numbers():
    admin, user = setup()
    url = "/api/pilotage/pay-accounts/"
    assert admin.put(url, {"accounts": {}, "password": "faux"}, format="json").status_code == 400
    bad = {"mtn": {"phone": "0197", "name": "X"}}
    assert admin.put(url, {"accounts": bad, "password": PWD}, format="json").status_code == 400
    assert admin.put(url, {"accounts": {"mtn": {"phone": "0197000001"}}, "password": PWD}, format="json").status_code == 400
    assert user.get(url).status_code == 403
    assert PlatformConfig.objects.get(pk=1).pay_accounts["mtn"]["phone"] == "+2290197000001"
    assert AuditLog.objects.filter(action="pay_accounts.update").count() == 1
    from sync.platform_models import AdminMembership, AdminRole
    AdminMembership.objects.filter(user__username="admin@x.fr").update(role=AdminRole.objects.get(code="admin"))
    assert admin.get(url).data["can_edit"] is False
    assert admin.put(url, {"accounts": ACC, "password": PWD}, format="json").status_code == 403


@pytest.mark.django_db
def test_paid_days_are_deducted_on_upgrade():
    admin, user = setup()
    paid_sub("essentiel", "monthly", 500, 15)
    credit = user.get("/api/billing/me/").data["credit"]
    assert 235 <= credit <= 268  # la moitié de 500 F, selon la longueur du mois
    r = buy(user, plan="pro")
    assert r.data["payment"]["amount"] == 800 - credit
    sent(user, r)
    check(admin, r)
    s = sub_of()
    assert s.plan.code == "pro" and s.price_amount == 800
    assert 27 <= (s.current_period_end - timezone.now()).days <= 31
    # Remboursé : seule la part payée est retirée, la valeur des anciens jours reste.
    admin.post(f"/api/pilotage/payments/{r.data['payment']['reference']}/", {"action": "refund"}, format="json")
    s.refresh_from_db()
    assert s.status == "active" and 7 <= (s.current_period_end - timezone.now()).days <= 11


@pytest.mark.django_db
def test_credit_covers_everything():
    _, user = setup()
    paid_sub("essentiel", "yearly", 5000, 292)  # vaut 4 000 F, soit 5 mois de Pro
    r = buy(user, plan="pro")
    assert r.status_code == 201 and "payment" not in r.data
    s = sub_of()
    assert s.plan.code == "pro" and s.price_amount == 800
    assert 145 <= (s.current_period_end - timezone.now()).days <= 157
    assert not MoneyTx.objects.exists()


@pytest.mark.django_db
def test_same_credit_does_not_count_twice():
    admin, user = setup()
    paid_sub("essentiel", "monthly", 500, 28)
    first = buy(user, plan="pro", method="sandbox")
    second = buy(user, plan="pro")
    user.post(f"/api/payments/{first.data['payment']['reference']}/simulate/")
    end1 = sub_of().current_period_end
    sent(user, second)
    check(admin, second)
    added = (sub_of().current_period_end - end1).days
    assert added < 20  # moins d'un mois : seulement ce qui a été payé


@pytest.mark.django_db
def test_no_credit_for_trial_gift_or_same_plan():
    _, user = setup()
    s = paid_sub("essentiel", "monthly", 500, 15)
    assert buy(user).data["payment"]["amount"] == 500  # même formule : on prolonge
    for source, status in (("grant", "active"), ("trial", "trialing")):
        s.source, s.status = source, status
        s.save()
        assert user.get("/api/billing/me/").data["credit"] == 0
        assert buy(user, plan="pro").data["payment"]["amount"] == 800


@pytest.mark.django_db
def test_paid_subscription_is_not_replaced_by_a_trial():
    _, user = setup()
    paid_sub("essentiel", "yearly", 5000, 200)
    assert "payment" in buy(user, trial=True).data
    assert sub_of().source == "paid"


@pytest.mark.django_db
def test_trial_reminder_once_two_days_before_then_pay_keeps_days():
    admin, user = setup()
    assert buy(user, trial=True).data["trial"] is True
    s = sub_of()
    told = lambda: Notice.objects.filter(user=s.user, title="Ton essai se termine bientôt")
    refresh_states()
    assert not told().exists()
    s.current_period_end = timezone.now() + timedelta(days=1, hours=20)
    s.save()
    refresh_states()
    refresh_states()
    assert told().count() == 1 and told().get().path == "/abonnement?payer=1"
    assert "Essentiel" in told().get().body and "T" not in told().get().body.split("le ")[-1][:10]
    r = buy(user)
    sent(user, r)
    check(admin, r)
    s.refresh_from_db()
    assert s.status == "active" and (s.current_period_end - timezone.now()).days >= 29  # essai restant + 1 mois


@pytest.mark.django_db
def test_seats_by_direct_payment():
    admin, user = setup()
    paid_sub("famille", "monthly", 1200, 20)
    r = user.post("/api/billing/seats/", {"people": 7, "phone": "0196112233", "method": "direct-mtn"}, format="json")
    assert r.status_code == 201 and r.data["payment"]["amount"] == 100
    sent(user, r)
    check(admin, r)
    assert sub_of().extra_seats == 2
