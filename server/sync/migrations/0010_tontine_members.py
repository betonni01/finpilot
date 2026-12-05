from django.db import migrations

# Nombre de membres par tontine : 10 en Free, 20 en Essentiel, sans limite à partir de Pro.
SEATS = {"decouverte": 10, "essentiel": 20}


def forward(apps, schema_editor):
    Plan = apps.get_model("sync", "Plan")
    for code, seats in SEATS.items():
        for plan in Plan.objects.filter(code=code):
            limits = dict(plan.limits or {})
            limits["participants"] = seats
            plan.limits = limits
            plan.save(update_fields=["limits"])


class Migration(migrations.Migration):
    dependencies = [("sync", "0009_family")]
    operations = [migrations.RunPython(forward, migrations.RunPython.noop)]
