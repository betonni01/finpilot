from django.db import migrations, models

# Contacts du support fournis par Beto le 6 déc 2026 (provisoires, en attendant un e-mail pro).
# Ne remplit que les champs vides : une valeur déjà saisie dans l'admin est gardée.
WHATSAPP = "+2290152894353"
EMAIL = "alainntcha4@gmail.com"


def fill_contacts(apps, schema_editor):
    Cfg = apps.get_model("sync", "PlatformConfig")
    for cfg in Cfg.objects.all():
        changed = []
        if not cfg.support_whatsapp:
            cfg.support_whatsapp, changed = WHATSAPP, changed + ["support_whatsapp"]
        if not cfg.support_email:
            cfg.support_email, changed = EMAIL, changed + ["support_email"]
        if changed:
            cfg.save(update_fields=changed)


class Migration(migrations.Migration):

    dependencies = [
        ("sync", "0016_family_limits"),
    ]

    operations = [
        migrations.AddField(model_name="platformconfig", name="support_whatsapp", field=models.CharField(blank=True, max_length=20)),
        migrations.RunPython(fill_contacts, migrations.RunPython.noop),
    ]
