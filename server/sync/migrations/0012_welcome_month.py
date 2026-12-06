from datetime import timedelta

from django.conf import settings
from django.db import migrations
from django.utils import timezone

# Lancement des formules : chaque compte déjà inscrit reçoit un mois d'Essentiel offert.
# Le cadeau se termine tout seul (pas de période de grâce, pas de prélèvement), puis le compte repasse en Free.
DAYS = 30


def forward(apps, schema_editor):
    User = apps.get_model(*settings.AUTH_USER_MODEL.split("."))
    Plan = apps.get_model("sync", "Plan")
    Subscription = apps.get_model("sync", "Subscription")
    SubscriptionEvent = apps.get_model("sync", "SubscriptionEvent")
    Notice = apps.get_model("sync", "Notice")
    plan = Plan.objects.filter(code="essentiel").first()
    if not plan:
        return
    now = timezone.now()
    end = now + timedelta(days=DAYS)
    for user in User.objects.filter(is_active=True, is_staff=False):
        if SubscriptionEvent.objects.filter(subscription__user=user, kind="welcome_gift").exists():
            continue
        sub = Subscription.objects.filter(user=user).exclude(status="cancelled").order_by("-id").first()
        if sub and sub.status in ("active", "trialing", "grace") and sub.plan.code != "decouverte":
            continue  # déjà sur une formule payante
        sub = sub or Subscription(user=user, payer_email=user.email, started_at=now)
        old = sub.status if sub.pk else ""
        sub.plan, sub.cycle, sub.status, sub.source = plan, "monthly", "active", "grant"
        sub.current_period_end, sub.grace_until, sub.cancel_at_period_end = end, None, True
        sub.price_amount = 0
        sub.save()
        SubscriptionEvent.objects.create(subscription=sub, kind="welcome_gift", old=old, new=plan.code, reason="Lancement des formules : un mois d'Essentiel offert.")
        Notice.objects.create(user=user, board_id="account", path="/abonnement",
                              title="Un mois d'Essentiel offert",
                              body=f"Merci d'utiliser FINPILOT ! Toutes les fonctions Essentiel sont ouvertes jusqu'au {end.date().strftime('%d/%m/%Y')}, sans rien payer.")


class Migration(migrations.Migration):
    dependencies = [("sync", "0011_card_payments"), migrations.swappable_dependency(settings.AUTH_USER_MODEL)]
    operations = [migrations.RunPython(forward, migrations.RunPython.noop)]
