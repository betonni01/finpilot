from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('sync', '0024_family_currency'),
    ]

    operations = [
        migrations.AddField(
            model_name='family',
            name='names',
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
