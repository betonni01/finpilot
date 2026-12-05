from django.db import migrations


def forward(apps, schema_editor):
    Provider = apps.get_model("sync", "PaymentProvider")
    PayMethod = apps.get_model("sync", "PayMethod")
    Country = apps.get_model("sync", "Country")
    if not Country.objects.exists():
        return  # base neuve : le catalogue complet est créé au premier appel
    provider, _ = Provider.objects.get_or_create(code="fedapay", defaults={
        "name": "FedaPay (carte bancaire)", "mode": "test", "active": False, "countries": [], "fee_percent": "3.00", "fee_fixed": 0,
    })
    for country in Country.objects.all():
        PayMethod.objects.get_or_create(country=country, code="card", defaults={"label": "Carte bancaire", "provider": provider, "active": True})


class Migration(migrations.Migration):
    dependencies = [("sync", "0010_tontine_members")]
    operations = [migrations.RunPython(forward, migrations.RunPython.noop)]
