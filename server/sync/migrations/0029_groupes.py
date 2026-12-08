from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion

# Formule Groupes (Beto, 8 déc 2026) : jusqu'à 3 familles ou groupes pour un compte, 1 500 F par mois.
GROUPES = ("groupes", "Groupes", "Tout Famille, pour 3 familles ou groupes : ta maison, celle des parents, une association.", 0, 7, 4,
           {"members": 5, "families": 3}, (1500, 15000), (230, 2300))
FAMILLE = ["dashboard", "transactions", "budgets", "savings", "projects", "analyses", "documents", "assistant", "voice", "sync", "cotisations",
           "debts", "simulations", "history_full", "sharing", "reminders", "mobile_money",
           "budget_advanced", "stats_advanced", "goals_advanced", "export", "support_priority", "family"]


def forward(apps, schema_editor):
    Plan = apps.get_model("sync", "Plan")
    PlanPrice = apps.get_model("sync", "PlanPrice")
    if not Plan.objects.exists():
        return  # base neuve : le catalogue complet est créé au premier appel
    code, name, desc, trial, grace, sort, limits, xof, eur = GROUPES
    fam = Plan.objects.filter(code="famille").first()
    plan, _ = Plan.objects.update_or_create(code=code, defaults={
        "name": name, "description": desc, "trial_days": trial, "grace_days": grace, "sort": sort,
        "features": (fam.features if fam else FAMILLE), "limits": limits, "active": True,
    })
    for cycle, amount in (("monthly", xof[0]), ("yearly", xof[1])):
        for cur in ("XOF", "XAF"):
            PlanPrice.objects.update_or_create(plan=plan, country="", cycle=cycle, currency=cur, defaults={"amount": amount, "active": True})
    for cycle, amount in (("monthly", eur[0]), ("yearly", eur[1])):
        PlanPrice.objects.update_or_create(plan=plan, country="FR", cycle=cycle, currency="EUR", defaults={"amount": amount, "active": True})


class Migration(migrations.Migration):

    dependencies = [
        ('sync', '0028_subscription_extra_seats'),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.AlterField(
            model_name='family',
            name='owner',
            field=models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='families_owned', to=settings.AUTH_USER_MODEL),
        ),
        migrations.AddField(
            model_name='profile',
            name='active_family',
            field=models.CharField(blank=True, default='', max_length=64),
        ),
        migrations.RunPython(forward, migrations.RunPython.noop),
    ]
