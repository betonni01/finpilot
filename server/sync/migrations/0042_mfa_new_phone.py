"""Une seule fois, à la demande du propriétaire (25 déc 2026) : téléphone changé, double authentification à refaire.

Efface l'ancien appareil d'un seul compte de l'équipe. L'accès n'est pas ouvert pour autant : la connexion demande
encore le mot de passe ET le code d'activation (FINPILOT_ADMIN_ENROLL_KEY), puis affiche le nouveau QR code.
Le dépôt est public : le compte est désigné par une empreinte, pas par son adresse."""
import hashlib

from django.db import migrations

ACCOUNT = "13a1ddf4733f517b338aa8c2f2329ece9dbc4f9320a64ac82196aa28cca4c328"


def forward(apps, schema_editor):
    Membership = apps.get_model("sync", "AdminMembership")
    AuditLog = apps.get_model("sync", "AuditLog")
    for m in Membership.objects.select_related("user").filter(totp_enabled=True):
        if hashlib.sha256(m.user.username.encode()).hexdigest() != ACCOUNT:
            continue
        m.totp_enabled = False
        m.totp_enc = ""
        m.totp_pending_enc = ""
        m.save(update_fields=["totp_enabled", "totp_enc", "totp_pending_enc"])
        AuditLog.objects.create(action="staff.update", target_type="user", target_id=str(m.user_id),
                                after={"reset_mfa": True}, reason="Téléphone changé, demande du propriétaire")
        print("double authentification : 1 compte à réactiver")


class Migration(migrations.Migration):
    dependencies = [("sync", "0041_trust_alerts")]
    operations = [migrations.RunPython(forward, migrations.RunPython.noop)]
