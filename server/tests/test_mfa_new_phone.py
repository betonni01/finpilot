"""Migration 0042 : seul le compte visé perd son ancien appareil, et l'entrée demande encore le code d'activation."""
import hashlib
from importlib import import_module

import pytest
from django.apps import apps
from django.contrib.auth.models import User
from rest_framework.test import APIClient

from sync.platform_models import AdminMembership, AdminRole, AuditLog
from sync.platform_ops import ensure_catalog

PWD = "Motdepasse-Test-42"


@pytest.mark.django_db
def test_only_the_chosen_account(monkeypatch, settings):
    settings.FINPILOT_ADMIN_ENROLL_KEY = "cle-test"
    ensure_catalog()
    mod = import_module("sync.migrations.0042_mfa_new_phone")
    role = AdminRole.objects.get(code="super")
    rows = {}
    for name in ("moi@x.fr", "autre@x.fr"):
        u = User.objects.create_user(name, email=name, password=PWD, is_staff=True)
        AdminMembership.objects.filter(user=u).delete()
        rows[name] = AdminMembership.objects.create(user=u, role=role, totp_enabled=True, totp_enc="ancien")
    monkeypatch.setattr(mod, "ACCOUNT", hashlib.sha256(b"moi@x.fr").hexdigest())
    mod.forward(apps, None)
    for m in rows.values():
        m.refresh_from_db()
    assert (rows["moi@x.fr"].totp_enabled, rows["moi@x.fr"].totp_enc) == (False, "")
    assert (rows["autre@x.fr"].totp_enabled, rows["autre@x.fr"].totp_enc) == (True, "ancien")
    assert AuditLog.objects.filter(target_id=str(rows["moi@x.fr"].user_id), after__reset_mfa=True).count() == 1

    login = lambda **k: APIClient().post("/api/pilotage/login/", {"username": "moi@x.fr", "password": PWD, **k}, format="json")
    assert login().json()["need_enroll_key"] is True
    assert login(enroll_key="faux").status_code == 401
    assert login(enroll_key="cle-test").json()["otpauth"].startswith("otpauth://")
