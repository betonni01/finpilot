"""Envoi des e-mails par Brevo : sans nom de domaine, une adresse Gmail vérifiée chez Brevo suffit."""
import json

import pytest

from sync import mailer


class _Ok:
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


@pytest.mark.django_db
def test_brevo_key_wins_and_sends_with_api_key_header(settings, monkeypatch):
    from sync.models import Mailbox
    settings.EMAIL_HOST = ""
    settings.RESEND_API_KEY = "re_ancienne"
    Mailbox.objects.update_or_create(pk=1, defaults={"from_email": "FINPILOT <finpilot.app@gmail.com>", "brevo_key": "xkeysib-test"})
    seen = {}

    def fake(req, timeout=0):
        seen["url"], seen["headers"], seen["body"] = req.full_url, dict(req.header_items()), json.loads(req.data)
        return _Ok()

    monkeypatch.setattr(mailer.urllib.request, "urlopen", fake)
    assert mailer.mail_enabled()
    mailer.deliver("ami@outlook.com", "Bienvenue", "Bonjour")
    assert seen["url"] == "https://api.brevo.com/v3/smtp/email"
    assert seen["headers"]["Api-key"] == "xkeysib-test" and "User-agent" in seen["headers"]
    assert seen["body"]["sender"] == {"name": "FINPILOT", "email": "finpilot.app@gmail.com"}
    assert seen["body"]["to"] == [{"email": "ami@outlook.com"}] and "replyTo" not in seen["body"]
    Mailbox.objects.filter(pk=1).update(imap_user="miniyi.support@gmail.com")
    mailer.deliver("ami@outlook.com", "Bienvenue", "Bonjour", from_name="Service client MINIYI")
    assert seen["body"]["replyTo"] == {"email": "miniyi.support@gmail.com"} and seen["body"]["sender"]["name"] == "Service client MINIYI"


def test_errors_are_explained_in_french():
    gmail = OSError('{"message":"The gmail.com domain is not verified. Please, add and verify your domain on https://resend.com/domains","statusCode":403}')
    assert "Brevo" in mailer.explain_mail_error(gmail)
    assert "Expéditeurs" in mailer.explain_mail_error(OSError('Brevo 400 {"code":"invalid_parameter","message":"Sender is invalid / inactive"}'))
    assert "Brevo a refusé la clé" in mailer.explain_mail_error(OSError('Brevo 401 {"code":"unauthorized","message":"Key not found"}'))
    assert mailer.mail_error_text(gmail).startswith("Resend refuse")
