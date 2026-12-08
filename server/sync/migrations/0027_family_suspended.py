from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('sync', '0026_profile_pot_hold'),
    ]

    operations = [
        migrations.AddField(
            model_name='family',
            name='suspended_at',
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name='family',
            name='suspended_by',
            field=models.CharField(blank=True, default='', max_length=254),
        ),
    ]
