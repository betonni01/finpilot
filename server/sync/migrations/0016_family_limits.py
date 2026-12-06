from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("sync", "0015_board_sealed"),
    ]

    operations = [
        migrations.AddField(model_name="family", name="limits", field=models.JSONField(blank=True, default=dict)),
        migrations.AddField(model_name="familyentry", name="kind", field=models.CharField(blank=True, default="", max_length=10)),
        migrations.AddField(model_name="familyentry", name="spend", field=models.BigIntegerField(default=0)),
    ]
