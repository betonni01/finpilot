from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('sync', '0027_family_suspended'),
    ]

    operations = [
        migrations.AddField(
            model_name='subscription',
            name='extra_seats',
            field=models.PositiveSmallIntegerField(default=0),
        ),
    ]
