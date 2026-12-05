from django.db import migrations

# Formules adaptées au Bénin (décembre 2026). Copie figée : ne pas importer platform_ops ici.
PLANS = [
    ("decouverte", "Free", "Revenus, dépenses, budget et épargne de base. Historique des 3 derniers mois.", 0, 3, 0, {"cotisations": 1, "participants": 10, "history_months": 3}, (0, 0), (0, 0)),
    ("essentiel", "Essentiel", "Historique complet, dettes, simulations, 5 tontines et Mobile Money.", 7, 5, 1, {"cotisations": 5, "participants": 20}, (500, 5000), (100, 1000)),
    ("pro", "Pro", "Pour commerçants et tontiniers : tontines sans limite, exports, outils avancés.", 0, 7, 2, {}, (800, 8000), (150, 1500)),
    ("famille", "Famille", "Tout Pro pour 5 personnes, avec un budget commun.", 0, 7, 3, {"members": 5}, (1200, 12000), (200, 2000)),
]
FREE = ["dashboard", "transactions", "budgets", "savings", "projects", "analyses", "documents", "assistant", "voice", "sync", "cotisations"]
ESSENTIEL = FREE + ["debts", "simulations", "history_full", "sharing", "reminders", "mobile_money"]
PRO = ESSENTIEL + ["budget_advanced", "stats_advanced", "goals_advanced", "export", "support_priority"]
FEATURES = {"decouverte": FREE, "essentiel": ESSENTIEL, "pro": PRO, "famille": PRO + ["family"]}
NEW_FLAGS = [("simulations", "Simulations"), ("history_full", "Historique complet"), ("budget_advanced", "Budget avancé"),
             ("stats_advanced", "Statistiques avancées"), ("goals_advanced", "Objectifs avancés"), ("family", "Gestion familiale")]


def forward(apps, schema_editor):
    Plan = apps.get_model("sync", "Plan")
    PlanPrice = apps.get_model("sync", "PlanPrice")
    Provider = apps.get_model("sync", "PaymentProvider")
    PayMethod = apps.get_model("sync", "PayMethod")
    Country = apps.get_model("sync", "Country")
    FeatureFlag = apps.get_model("sync", "FeatureFlag")
    if not Plan.objects.exists():
        return  # base neuve : le catalogue complet est créé au premier appel
    for code, name, desc, trial, grace, sort, limits, xof, eur in PLANS:
        plan, _ = Plan.objects.update_or_create(code=code, defaults={
            "name": name, "description": desc, "trial_days": trial, "grace_days": grace, "sort": sort,
            "features": FEATURES[code], "limits": limits, "active": True,
        })
        for cycle, amount in (("monthly", xof[0]), ("yearly", xof[1])):
            for cur in ("XOF", "XAF"):
                PlanPrice.objects.update_or_create(plan=plan, country="", cycle=cycle, currency=cur, defaults={"amount": amount, "active": True})
        for cycle, amount in (("monthly", eur[0]), ("yearly", eur[1])):
            PlanPrice.objects.update_or_create(plan=plan, country="FR", cycle=cycle, currency="EUR", defaults={"amount": amount, "active": True})
    for code, name in NEW_FLAGS:
        FeatureFlag.objects.get_or_create(code=code, defaults={"name": name, "enabled": True, "rollout": "on"})
    provider, _ = Provider.objects.get_or_create(code="celtiis", defaults={
        "name": "Celtiis Cash", "mode": "test", "active": False, "countries": [], "fee_percent": "1.50", "fee_fixed": 0,
    })
    bj = Country.objects.filter(pk="BJ").first()
    if bj:
        PayMethod.objects.get_or_create(country=bj, code="celtiis", defaults={"label": "Celtiis Cash", "provider": provider, "active": True})


class Migration(migrations.Migration):
    dependencies = [("sync", "0007_platform")]
    operations = [migrations.RunPython(forward, migrations.RunPython.noop)]
