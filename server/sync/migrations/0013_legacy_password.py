from django.conf import settings
from django.db import migrations, models


def mark_existing(apps, schema_editor):
    """Tous les comptes déjà présents ont été créés avec le mot de passe lui-même."""
    User = apps.get_model(*settings.AUTH_USER_MODEL.split("."))
    Legacy = apps.get_model("sync", "LegacyPassword")
    Legacy.objects.bulk_create([Legacy(user_id=pk) for pk in User.objects.values_list("pk", flat=True)], ignore_conflicts=True)


class Migration(migrations.Migration):
    dependencies = [
        ("sync", "0012_welcome_month"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="LegacyPassword",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("user", models.OneToOneField(on_delete=models.deletion.CASCADE, related_name="legacy_password", to=settings.AUTH_USER_MODEL)),
            ],
        ),
        migrations.RunPython(mark_existing, migrations.RunPython.noop),
    ]
