"""Donne le droit « escalations.manage » (page Transmissions) aux rôles déjà en base : ensure_catalog ne les
réécrit qu'à la première installation. Ajout seulement : un droit retiré à la main dans l'admin n'est pas touché ailleurs."""
from django.db import migrations

ADD = {
    "super": ["escalations.manage"],
    "admin": ["escalations.manage"],
    "technique": ["escalations.manage", "users.view", "users.suspend", "users.note"],
}


def grant(apps, schema_editor):
    Role = apps.get_model("sync", "AdminRole")
    for code, extra in ADD.items():
        for r in Role.objects.filter(code=code):
            perms = list(r.permissions or [])
            missing = [p for p in extra if p not in perms]
            if missing:
                r.permissions = perms + missing
                r.save(update_fields=["permissions"])


class Migration(migrations.Migration):
    dependencies = [("sync", "0036_seal_mail_key")]
    operations = [migrations.RunPython(grant, migrations.RunPython.noop)]
