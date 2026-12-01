from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("sync", "0005_mailbox")]

    operations = [
        migrations.AddField(model_name="mailbox", name="smtp_user", field=models.CharField(blank=True, max_length=200)),
        migrations.AddField(model_name="mailbox", name="smtp_password", field=models.TextField(blank=True)),
    ]
