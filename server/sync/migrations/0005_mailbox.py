from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("sync", "0004_signatures")]

    operations = [
        migrations.CreateModel(
            name="Mailbox",
            fields=[
                ("id", models.PositiveSmallIntegerField(default=1, primary_key=True, serialize=False)),
                ("from_email", models.CharField(blank=True, max_length=200)),
                ("brevo_key", models.TextField(blank=True)),
            ],
        ),
    ]
