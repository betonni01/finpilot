import pytest
from rest_framework.test import APIClient


@pytest.mark.django_db
def test_legal_texts_public_and_filled():
    from sync.platform_models import LegalDoc
    from sync.platform_ops import config
    # ancienne phrase d'une ligne, comme en production : remplacée par le modèle complet
    LegalDoc.objects.create(kind="terms", version="1.0", body="L'usage de FINPILOT est personnel.", active=True)
    cfg = config()
    cfg.legal_name, cfg.support_email, cfg.support_whatsapp = "Société Test", "aide@test.bj", "+22901970000000"
    cfg.save()
    r = APIClient().get("/api/legal/terms/")
    assert r.status_code == 200 and r.data["version"] in ("2.0", "2.1")
    assert "Société Test" in r.data["body"] and "aide@test.bj" in r.data["body"] and "{{" not in r.data["body"]
    p = APIClient().get("/api/legal/privacy/")
    assert p.status_code == 200 and "APDP" in p.data["body"]
    assert APIClient().get("/api/legal/autre/").status_code == 404
    h = APIClient().get("/api/health/").data
    assert h["support_whatsapp"] == "+22901970000000"


@pytest.mark.django_db
def test_published_text_is_kept():
    from sync.platform_models import LegalDoc
    LegalDoc.objects.create(kind="privacy", version="3.1", body="Texte validé par notre juriste.", active=True)
    assert APIClient().get("/api/legal/privacy/").data["body"] == "Texte validé par notre juriste."
