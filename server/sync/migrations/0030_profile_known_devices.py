from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('sync', '0029_groupes'),
    ]

    operations = [
        migrations.AddField(
            model_name='profile',
            name='known_devices',
            field=models.JSONField(blank=True, default=list),
        ),
    ]
