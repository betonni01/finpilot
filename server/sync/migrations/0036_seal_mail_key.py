"""Chiffre la clé d'envoi des e-mails déjà enregistrée en clair (Mailbox.brevo_key)."""
from django.db import migrations


def seal_existing(apps, schema_editor):
    from sync.mailer import seal_key
    Mailbox = apps.get_model("sync", "Mailbox")
    for box in Mailbox.objects.all():
        raw = (box.brevo_key or "").strip()
        if raw and not raw.startswith("enc:"):
            box.brevo_key = seal_key(raw)
            box.save(update_fields=["brevo_key"])


class Migration(migrations.Migration):
    dependencies = [("sync", "0035_escalation")]
    operations = [migrations.RunPython(seal_existing, migrations.RunPython.noop)]
