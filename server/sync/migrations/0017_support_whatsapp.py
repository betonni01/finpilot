from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("sync", "0016_family_limits"),
    ]

    operations = [
        migrations.AddField(model_name="platformconfig", name="support_whatsapp", field=models.CharField(blank=True, max_length=20)),
    ]
