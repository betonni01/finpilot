"""Remplace en base l'ancien message de bienvenue (« Ton compte FINPILOT est créé… Vérifie cette adresse »),
faux pour un compte par numéro. ensure_catalog ne réécrit les modèles qu'à la première installation : le
nouveau texte n'était donc jamais arrivé en ligne. Un texte modifié à la main dans l'admin n'est pas touché."""
from django.db import migrations

SUBJECT = "Bienvenue sur FinPilot"
BODY = ("Bonjour,\nTon compte est prêt. Commence par indiquer combien tu as sur tes comptes. "
        "Garde bien ton mot de passe : il protège aussi tes données.")


def fix(apps, schema_editor):
    T = apps.get_model("sync", "NotifTemplate")
    for row in T.objects.filter(kind="signup"):
        if row.subject in ("Bienvenue sur FINPILOT", "Ton compte FINPILOT est créé") or "Vérifie cette adresse" in (row.body or ""):
            row.subject, row.body = SUBJECT, BODY
            row.save(update_fields=["subject", "body"])


class Migration(migrations.Migration):
    dependencies = [("sync", "0038_products_contact")]
    operations = [migrations.RunPython(fix, migrations.RunPython.noop)]
