"""
Le serveur ne voit jamais les données financières en clair : chaque enregistrement arrive
chiffré par l'application (AES-256-GCM, clé connue des seuls appareils de l'utilisateur).
Il ne connaît que le nom de table, l'identifiant, la date de modification et le contenu chiffré.
"""
from django.conf import settings
from django.db import models


class Vault(models.Model):
    """Clé de données enveloppée par la phrase secrète (dérivation PBKDF2 côté client)."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="vault")
    kdf_salt = models.CharField(max_length=64, blank=True)
    kdf_iter = models.PositiveIntegerField(default=600_000)
    wrapped_key = models.TextField(blank=True)
    seq = models.BigIntegerField(default=0)  # compteur de versions propre à l'utilisateur
    usage_bytes = models.BigIntegerField(default=0)  # volume chiffré stocké (quota)
    updated_at = models.DateTimeField(auto_now=True)
    # Les jetons d'accès émis avant ce moment sont refusés (changement de mot de passe, « déconnecter partout »).
    tokens_after = models.DateTimeField(null=True, blank=True)


class SyncRecord(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="records")
    table = models.CharField(max_length=40)
    key = models.CharField(max_length=128)
    seq = models.BigIntegerField(db_index=True)
    updated_at = models.BigIntegerField(help_text="horodatage client en millisecondes")
    deleted = models.BooleanField(default=False)
    payload = models.TextField(blank=True)
    device = models.CharField(max_length=64, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "table", "key"], name="uniq_user_table_key")]
        indexes = [models.Index(fields=["user", "seq"])]

    def as_dict(self):
        return {"table": self.table, "key": self.key, "seq": self.seq, "updated_at": self.updated_at, "deleted": self.deleted, "payload": self.payload, "device": self.device}


class PushSubscription(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="push_subscriptions")
    endpoint = models.URLField(max_length=1000, unique=True)
    p256dh = models.CharField(max_length=200)
    auth = models.CharField(max_length=100)
    device = models.CharField(max_length=64, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class Reminder(models.Model):
    """Rappel programmé par l'application. Le texte est choisi côté client (générique par défaut)."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="reminders")
    device = models.CharField(max_length=64, blank=True)
    key = models.CharField(max_length=200)
    fire_at = models.DateTimeField(db_index=True)
    title = models.CharField(max_length=120)
    body = models.CharField(max_length=500, blank=True)
    sent_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "key"], name="uniq_reminder")]


class Invite(models.Model):
    """Code d'invitation à créer un compte (mode d'inscription « invite »)."""
    code = models.CharField(max_length=32, unique=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="invites")
    note = models.CharField(max_length=120, blank=True)
    max_uses = models.PositiveIntegerField(default=1)
    uses = models.PositiveIntegerField(default=0)
    expires_at = models.DateTimeField(null=True, blank=True)
    revoked = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    def is_valid(self):
        from django.utils import timezone
        return not self.revoked and self.uses < self.max_uses and (self.expires_at is None or self.expires_at > timezone.now())

    def as_dict(self):
        return {"id": self.id, "code": self.code, "note": self.note, "max_uses": self.max_uses, "uses": self.uses, "expires_at": self.expires_at, "revoked": self.revoked, "valid": self.is_valid(), "created_at": self.created_at}


class SharedBoard(models.Model):
    """Grille publiée (tontine ou dette). Le serveur ne stocke que le chiffré : la clé reste dans le lien, jamais ici."""
    id = models.CharField(max_length=64, primary_key=True)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="shared_boards")
    # organizer pour une tontine, debtor ou creditor pour une dette.
    owner_seat = models.CharField(max_length=40, default="organizer")
    payload = models.TextField()
    updated_at = models.DateTimeField(auto_now=True)


class BoardClaim(models.Model):
    """Un compte se désigne comme un participant, ou comme l'autre côté d'une dette."""
    board = models.ForeignKey(SharedBoard, on_delete=models.CASCADE, related_name="claims")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="board_claims")
    seat = models.CharField(max_length=64)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["board", "user"], name="one_claim_user"),
            models.UniqueConstraint(fields=["board", "seat"], name="one_claim_seat"),
        ]


class BoardWatch(models.Model):
    """Compte qui a ouvert le lien : il reçoit les notifications, sans voir les montants."""
    board = models.ForeignKey(SharedBoard, on_delete=models.CASCADE, related_name="watches")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="board_watches")

    class Meta:
        constraints = [models.UniqueConstraint(fields=["board", "user"], name="one_watch")]


class BoardSignature(models.Model):
    """Signature d'une ligne. Le serveur garde l'empreinte, pas le montant."""
    board = models.ForeignKey(SharedBoard, on_delete=models.CASCADE, related_name="signatures")
    kind = models.CharField(max_length=16)
    ref = models.CharField(max_length=160)
    role = models.CharField(max_length=16)
    signer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="board_signatures")
    digest = models.CharField(max_length=64)
    # Détail chiffré avec la clé du lien (montant, opérateur, référence Mobile Money) : illisible pour le serveur.
    sealed = models.TextField(blank=True, default="")
    signed_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["board", "ref", "role"], name="one_signature")]


class Notice(models.Model):
    """Message dans le compte. Le texte ne contient pas de montant."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notices")
    board_id = models.CharField(max_length=64)
    title = models.CharField(max_length=120)
    body = models.CharField(max_length=300)
    path = models.CharField(max_length=40)
    created_at = models.DateTimeField(auto_now_add=True)
    read_at = models.DateTimeField(null=True, blank=True)


class PasswordReset(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="password_resets")
    code_hash = models.CharField(max_length=200)
    expires_at = models.DateTimeField()
    used = models.BooleanField(default=False)
    attempts = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)


class Mailbox(models.Model):
    """Un seul expéditeur pour toute l'application. Chaque code part vers l'e-mail du compte qui le demande."""
    id = models.PositiveSmallIntegerField(primary_key=True, default=1)
    from_email = models.CharField(max_length=200, blank=True)
    brevo_key = models.TextField(blank=True)
    smtp_user = models.CharField(max_length=200, blank=True)
    smtp_password = models.TextField(blank=True)
    # Boîte Gmail du service client lue toutes les 10 minutes (IMAP, mot de passe d'application chiffré « enc: »).
    imap_user = models.CharField(max_length=200, blank=True)
    imap_password = models.TextField(blank=True)
    imap_checked_at = models.DateTimeField(null=True, blank=True)
    imap_error = models.CharField(max_length=300, blank=True)


class LegacyPassword(models.Model):
    """Compte créé avant la connexion simplifiée : le serveur connaît encore le mot de passe lui-même, pas son dérivé.
    Seuls ces comptes peuvent demander à l'application d'envoyer le mot de passe tel quel, une fois, pour passer au dérivé."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="legacy_password")


# Modèles commerciaux et d'administration. Le coffre chiffré n'est pas lu ici.
from .platform_models import *  # noqa: E402,F401,F403


class AccountKey(models.Model):
    """Clé publique « boîte aux lettres » d'un compte : les autres l'utilisent pour lui chiffrer une invitation.
    La clé privée reste dans les données chiffrées du compte, jamais ici."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="account_key")
    public = models.TextField()
    updated_at = models.DateTimeField(auto_now=True)


class InboxItem(models.Model):
    """Invitation chiffrée pour un compte (tontine ou dette). Le serveur ne sait ni qui l'envoie à quel tableau, ni ce qu'elle dit."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="inbox")
    sender = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    sealed = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)


class TrustContact(models.Model):
    """Contact de confiance d'une personne (mode Sortie). Rien ne part vers lui avant son accord, canal par canal."""
    owner = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="trust_contact")
    # Prénom de la personne tel que son contact le connaît : c'est lui qui apparaît dans l'alerte.
    my_name = models.CharField(max_length=40)
    name = models.CharField(max_length=40)
    phone = models.CharField(max_length=20)
    email = models.CharField(max_length=200, blank=True)
    nonce = models.CharField(max_length=32)  # change avec le contact : les anciens liens ne servent plus
    app_user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="trusted_by")
    app_at = models.DateTimeField(null=True, blank=True)
    email_at = models.DateTimeField(null=True, blank=True)
    whatsapp_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class EmergencyAlert(models.Model):
    """Alerte d'urgence. La position est effacée après quelques jours (voir alerts.purge)."""
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="alerts")
    key = models.CharField(max_length=64)  # choisie par le téléphone : un nouvel essai ne crée pas une 2e alerte
    app_user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="alerts_received")
    ticket = models.ForeignKey("sync.Ticket", null=True, blank=True, on_delete=models.SET_NULL, related_name="alerts")
    status = models.CharField(max_length=8, default="active")  # active | mistake | safe
    lat = models.FloatField(null=True, blank=True)
    lon = models.FloatField(null=True, blank=True)
    accuracy = models.FloatField(null=True, blank=True)
    located_at = models.DateTimeField(null=True, blank=True)
    presses = models.PositiveIntegerField(default=1)
    # Ce qui est vraiment parti, canal par canal : {"email": {"state": "sent" | "sending" | "failed" | "off", …}}
    channels = models.JSONField(default=dict)
    tries = models.PositiveIntegerField(default=0)
    notified_at = models.DateTimeField(null=True, blank=True)
    seen_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    closed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["owner", "key"], name="uniq_alert_key")]
        indexes = [models.Index(fields=["owner", "status"])]
