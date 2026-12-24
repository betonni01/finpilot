"""Abonnements, paiements, pays, rôles et journal du back-office.

Les fonds de tontine (fund=group) sont distincts du chiffre d'affaires FINPILOT (fund=platform).
Aucun mot de passe, code PIN ou contenu du coffre n'est stocké dans ces tables.
"""
from django.conf import settings
from django.db import models


class Country(models.Model):
    code = models.CharField(max_length=2, primary_key=True)
    name = models.CharField(max_length=80)
    currency = models.CharField(max_length=8)
    dial = models.CharField(max_length=8)
    languages = models.JSONField(default=list)
    date_format = models.CharField(max_length=20, default="DD/MM/YYYY")
    number_format = models.CharField(max_length=20, default="fr")
    active = models.BooleanField(default=True)
    billing_note = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["name"]


class PaymentProvider(models.Model):
    code = models.CharField(max_length=32, unique=True)
    name = models.CharField(max_length=80)
    mode = models.CharField(max_length=8, default="test")  # test | live
    active = models.BooleanField(default=False)
    countries = models.JSONField(default=list)
    secret_enc = models.TextField(blank=True)
    secret_hint = models.CharField(max_length=12, blank=True)
    webhook_enc = models.TextField(blank=True)
    webhook_hint = models.CharField(max_length=12, blank=True)
    fee_percent = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    fee_fixed = models.PositiveIntegerField(default=0)
    avg_confirm_seconds = models.PositiveIntegerField(default=60)
    updated_at = models.DateTimeField(auto_now=True)


class PayMethod(models.Model):
    country = models.ForeignKey(Country, on_delete=models.CASCADE, related_name="methods")
    provider = models.ForeignKey(PaymentProvider, on_delete=models.CASCADE, related_name="methods")
    code = models.CharField(max_length=32)
    label = models.CharField(max_length=80)
    active = models.BooleanField(default=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["country", "code"], name="uniq_method_country")]


class Plan(models.Model):
    code = models.CharField(max_length=32, unique=True)
    name = models.CharField(max_length=80)
    description = models.CharField(max_length=400, blank=True)
    active = models.BooleanField(default=True)
    trial_days = models.PositiveSmallIntegerField(default=0)
    grace_days = models.PositiveSmallIntegerField(default=3)
    features = models.JSONField(default=list)
    limits = models.JSONField(default=dict)
    sort = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["sort", "code"]


class PlanPrice(models.Model):
    plan = models.ForeignKey(Plan, on_delete=models.CASCADE, related_name="prices")
    country = models.CharField(max_length=2, blank=True, default="")
    cycle = models.CharField(max_length=8)  # monthly | yearly
    amount = models.PositiveIntegerField(default=0)
    currency = models.CharField(max_length=8)
    active = models.BooleanField(default=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["plan", "country", "cycle", "currency"], name="uniq_plan_price")]


class PromoCode(models.Model):
    code = models.CharField(max_length=32, unique=True)
    percent = models.PositiveSmallIntegerField(default=0)
    amount_off = models.PositiveIntegerField(default=0)
    currency = models.CharField(max_length=8, blank=True)
    plan = models.ForeignKey(Plan, null=True, blank=True, on_delete=models.SET_NULL)
    expires_at = models.DateTimeField(null=True, blank=True)
    max_uses = models.PositiveIntegerField(default=0)
    uses = models.PositiveIntegerField(default=0)
    active = models.BooleanField(default=True)


class FeatureFlag(models.Model):
    code = models.CharField(max_length=40, primary_key=True)
    name = models.CharField(max_length=80)
    description = models.CharField(max_length=240, blank=True)
    enabled = models.BooleanField(default=True)
    rollout = models.CharField(max_length=12, default="on")  # off | test | country | on
    countries = models.JSONField(default=list)
    unavailable_message = models.CharField(max_length=200, blank=True)


class Profile(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="profile")
    phone = models.CharField(max_length=24, blank=True)
    # Famille affichée en ce moment (le compte peut en avoir plusieurs) ; vide = la première.
    active_family = models.CharField(max_length=64, blank=True, default="")
    # Téléphones déjà connus (empreinte de l'identifiant d'appareil) : s'y reconnecter ne met pas la cagnotte en pause.
    known_devices = models.JSONField(default=list, blank=True)
    phone_verified_at = models.DateTimeField(null=True, blank=True)
    email_verified_at = models.DateTimeField(null=True, blank=True)
    country = models.ForeignKey(Country, null=True, blank=True, on_delete=models.SET_NULL)
    status = models.CharField(max_length=24, default="active")
    blocked_reason = models.CharField(max_length=300, blank=True)
    notify_email = models.BooleanField(default=True)
    notify_sms = models.BooleanField(default=False)
    notify_app = models.BooleanField(default=True)
    # Offres et promotions (prospection) : à part des notifications du compte. Dans l'application par défaut (on peut
    # couper) ; par e-mail ou SMS seulement si la personne l'a accepté (offers_at = date de l'accord).
    offers_app = models.BooleanField(default=True)
    offers_email = models.BooleanField(default=False)
    offers_sms = models.BooleanField(default=False)
    offers_at = models.DateTimeField(null=True, blank=True)
    last_ip = models.CharField(max_length=64, blank=True)
    last_ua = models.CharField(max_length=200, blank=True)
    pin_reset_until = models.DateTimeField(null=True, blank=True)
    # Cagnotte en pause pour ce compte jusqu'à cette date (nouvelle connexion, mot de passe changé) : voir sync/hold.py.
    pot_hold_until = models.DateTimeField(null=True, blank=True)
    trialed = models.BooleanField(default=False)


class Subscription(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="subscriptions")
    payer_email = models.CharField(max_length=200, blank=True)
    plan = models.ForeignKey(Plan, on_delete=models.PROTECT, related_name="subscriptions")
    cycle = models.CharField(max_length=8, default="monthly")
    status = models.CharField(max_length=16, default="active")
    country = models.CharField(max_length=2, blank=True)
    currency = models.CharField(max_length=8, default="XOF")
    price_amount = models.PositiveIntegerField(default=0)
    source = models.CharField(max_length=12, default="free")  # free | paid | grant | trial
    started_at = models.DateTimeField(null=True, blank=True)
    current_period_end = models.DateTimeField(null=True, blank=True)
    grace_until = models.DateTimeField(null=True, blank=True)
    cancel_at_period_end = models.BooleanField(default=False)
    # Formule Famille : personnes ajoutées au-delà des 5 comprises (50 F par mois chacune, choix de Beto, 8 déc 2026).
    extra_seats = models.PositiveSmallIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["status", "current_period_end"])]


class SubscriptionEvent(models.Model):
    subscription = models.ForeignKey(Subscription, on_delete=models.CASCADE, related_name="events")
    kind = models.CharField(max_length=32)
    old = models.CharField(max_length=80, blank=True)
    new = models.CharField(max_length=80, blank=True)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    reason = models.CharField(max_length=300, blank=True)
    at = models.DateTimeField(auto_now_add=True)


class MoneyTx(models.Model):
    reference = models.CharField(max_length=24, unique=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="money_txs")
    payer_email = models.CharField(max_length=200, blank=True)
    kind = models.CharField(max_length=16)  # subscription | tontine | contribution
    fund = models.CharField(max_length=12)  # platform | group
    status = models.CharField(max_length=16, default="pending")
    amount = models.PositiveIntegerField()
    fee = models.PositiveIntegerField(default=0)
    currency = models.CharField(max_length=8)
    country = models.CharField(max_length=2, blank=True)
    provider = models.ForeignKey(PaymentProvider, null=True, blank=True, on_delete=models.SET_NULL)
    method_code = models.CharField(max_length=32, blank=True)
    provider_ref = models.CharField(max_length=80, blank=True)
    phone = models.CharField(max_length=24, blank=True)
    label = models.CharField(max_length=80, blank=True)
    group_ref = models.CharField(max_length=64, blank=True)
    subscription = models.ForeignKey(Subscription, null=True, blank=True, on_delete=models.SET_NULL)
    plan = models.ForeignKey(Plan, null=True, blank=True, on_delete=models.SET_NULL)
    cycle = models.CharField(max_length=8, blank=True)
    duplicate_of = models.ForeignKey("self", null=True, blank=True, on_delete=models.SET_NULL)
    idempotency_key = models.CharField(max_length=64, blank=True)
    disputed = models.BooleanField(default=False)
    dispute_note = models.CharField(max_length=300, blank=True)
    declared = models.BooleanField(default=False)
    # Changement de formule : valeur des jours déjà payés, déduite du prix, et fin de la période d'où elle vient.
    credit = models.PositiveIntegerField(default=0)
    credit_end = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    confirmed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [
            models.Index(fields=["user", "created_at"]),
            models.Index(fields=["status", "created_at"]),
            models.Index(fields=["fund", "status"]),
        ]


class Receipt(models.Model):
    tx = models.OneToOneField(MoneyTx, on_delete=models.CASCADE, related_name="receipt")
    number = models.CharField(max_length=24, unique=True)
    issued_at = models.DateTimeField(auto_now_add=True)


class OutboundMessage(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    channel = models.CharField(max_length=8)  # email | sms | app
    kind = models.CharField(max_length=32)
    destination = models.CharField(max_length=200, blank=True)
    subject = models.CharField(max_length=160, blank=True)
    body = models.TextField(blank=True)
    status = models.CharField(max_length=12, default="queued")
    attempts = models.PositiveSmallIntegerField(default=0)
    error = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    sent_at = models.DateTimeField(null=True, blank=True)


class NotifTemplate(models.Model):
    kind = models.CharField(max_length=32)
    channel = models.CharField(max_length=8)
    subject = models.CharField(max_length=160, blank=True)
    body = models.TextField()
    active = models.BooleanField(default=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["kind", "channel"], name="uniq_template")]


class VerifyCode(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="verify_codes")
    purpose = models.CharField(max_length=24)
    code_hash = models.CharField(max_length=200)
    expires_at = models.DateTimeField()
    attempts = models.PositiveSmallIntegerField(default=0)
    used = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)


class DeviceSession(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="device_sessions")
    jti = models.CharField(max_length=64, unique=True)
    device = models.CharField(max_length=160, blank=True)
    ip = models.CharField(max_length=64, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_seen = models.DateTimeField(auto_now=True)
    revoked = models.BooleanField(default=False)


class LoginAttempt(models.Model):
    email = models.CharField(max_length=200, db_index=True)
    ok = models.BooleanField(default=False)
    ip = models.CharField(max_length=64, blank=True)
    at = models.DateTimeField(auto_now_add=True)


class AdminRole(models.Model):
    code = models.CharField(max_length=32, unique=True)
    name = models.CharField(max_length=80)
    permissions = models.JSONField(default=list)


class AdminMembership(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="admin_membership")
    role = models.ForeignKey(AdminRole, on_delete=models.PROTECT)
    active = models.BooleanField(default=True)
    totp_enc = models.TextField(blank=True)
    totp_pending_enc = models.TextField(blank=True)
    totp_enabled = models.BooleanField(default=False)
    # Code d'activation propre à ce compte (première connexion, ou appareil perdu) : empreinte seulement, valable 48 h.
    enroll_hash = models.CharField(max_length=64, blank=True)
    enroll_until = models.DateTimeField(null=True, blank=True)


class AuditLog(models.Model):
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="audit_actions")
    action = models.CharField(max_length=64)
    target_type = models.CharField(max_length=40, blank=True)
    target_id = models.CharField(max_length=64, blank=True)
    before = models.JSONField(null=True, blank=True)
    after = models.JSONField(null=True, blank=True)
    reason = models.CharField(max_length=300, blank=True)
    ip = models.CharField(max_length=64, blank=True)
    ua = models.CharField(max_length=200, blank=True)
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-at"]
        indexes = [models.Index(fields=["target_type", "target_id"])]


class Product(models.Model):
    """Produit de MINIYI TECHNOLOGIES servi par le service client (FinPilot, Miniyi Transport…)."""
    code = models.SlugField(max_length=32, primary_key=True)
    name = models.CharField(max_length=80)
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at"]


class Ticket(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="tickets")
    # Produit concerné : les demandes venant de l'application FinPilot sont « finpilot ».
    product = models.CharField(max_length=32, default="finpilot", db_index=True)
    # Demande venue sans compte FinPilot (page contact d'une appli MINIYI, e-mail) : nom et numéro donnés par la personne.
    requester_name = models.CharField(max_length=80, blank=True)
    requester_phone = models.CharField(max_length=32, blank=True)
    requester_email = models.CharField(max_length=200, blank=True)
    category = models.CharField(max_length=32, default="autre")
    subject = models.CharField(max_length=160)
    status = models.CharField(max_length=12, default="open")
    priority = models.CharField(max_length=8, default="normal")
    assignee = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="assigned_tickets")
    tx_reference = models.CharField(max_length=24, blank=True)
    # Service client MINIYI : urgence, canal d'arrivée, délais et dernier côté qui a écrit (« user » ou « agent »).
    urgent = models.BooleanField(default=False)
    channel = models.CharField(max_length=12, default="app")
    first_response_at = models.DateTimeField(null=True, blank=True)
    resolved_at = models.DateTimeField(null=True, blank=True)
    user_seen_at = models.DateTimeField(null=True, blank=True)
    last_from = models.CharField(max_length=8, default="user")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class TicketMessage(models.Model):
    ticket = models.ForeignKey(Ticket, on_delete=models.CASCADE, related_name="messages")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    internal = models.BooleanField(default=False)
    # text | voice | file | event (changement d'état, d'agent ou d'urgence, écrit par le serveur)
    kind = models.CharField(max_length=8, default="text")
    # Qui parle : « user » (écrit depuis l'application) ou « agent » (écrit depuis le service client), fixé à l'envoi.
    sender = models.CharField(max_length=8, blank=True, default="")
    body = models.TextField(blank=True)
    at = models.DateTimeField(auto_now_add=True)


class TicketFile(models.Model):
    """Pièce jointe ou message vocal d'une demande. Gardé en base tant qu'aucun stockage externe n'est réglé."""
    ticket = models.ForeignKey(Ticket, on_delete=models.CASCADE, related_name="files")
    message = models.ForeignKey(TicketMessage, on_delete=models.CASCADE, related_name="files")
    kind = models.CharField(max_length=8)  # image | video | audio | doc
    mime = models.CharField(max_length=60)
    name = models.CharField(max_length=120, blank=True)
    size = models.PositiveIntegerField(default=0)
    duration_ms = models.PositiveIntegerField(null=True, blank=True)
    storage = models.CharField(max_length=8, default="db")
    key = models.CharField(max_length=200, blank=True)
    data = models.BinaryField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class QuickReply(models.Model):
    title = models.CharField(max_length=80)
    body = models.TextField()
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)


class AccountRequest(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="account_requests")
    kind = models.CharField(max_length=16)  # deletion | closure
    status = models.CharField(max_length=12, default="open")
    note = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class UserNote(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="staff_notes")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    body = models.TextField()
    at = models.DateTimeField(auto_now_add=True)


class Incident(models.Model):
    title = models.CharField(max_length=160)
    service = models.CharField(max_length=24, default="api")
    severity = models.CharField(max_length=8, default="warn")
    status = models.CharField(max_length=12, default="open")
    detail = models.TextField(blank=True)
    opened_at = models.DateTimeField(auto_now_add=True)
    resolved_at = models.DateTimeField(null=True, blank=True)


class ServiceCheck(models.Model):
    service = models.CharField(max_length=24)
    ok = models.BooleanField(default=True)
    detail = models.CharField(max_length=300, blank=True)
    at = models.DateTimeField(auto_now_add=True)


class BackupRun(models.Model):
    started_at = models.DateTimeField()
    finished_at = models.DateTimeField(null=True, blank=True)
    ok = models.BooleanField(default=False)
    kind = models.CharField(max_length=24, default="database")
    note = models.CharField(max_length=300, blank=True)
    verified_restore = models.BooleanField(default=False)


class PlatformConfig(models.Model):
    id = models.PositiveSmallIntegerField(primary_key=True, default=1)
    name = models.CharField(max_length=80, default="FINPILOT")
    legal_name = models.CharField(max_length=160, blank=True)
    support_email = models.CharField(max_length=200, blank=True)
    # Numéro WhatsApp du support (format international, ex. +22901970000000), affiché dans « Aide et contact ».
    support_whatsapp = models.CharField(max_length=20, blank=True)
    maintenance = models.BooleanField(default=False)
    maintenance_message = models.CharField(max_length=300, blank=True)
    retention_days = models.PositiveIntegerField(default=365)
    anonymize_after_days = models.PositiveIntegerField(default=30)
    max_login_attempts = models.PositiveSmallIntegerField(default=8)
    lockout_minutes = models.PositiveSmallIntegerField(default=15)
    require_admin_mfa = models.BooleanField(default=False)
    version_label = models.CharField(max_length=40, default="1.1")
    announcement = models.CharField(max_length=300, blank=True)
    expiry_notice_days = models.PositiveSmallIntegerField(default=3)
    # Paiement direct des formules : comptes Mobile Money qui reçoivent l'argent, {"mtn": {"phone": "+229…", "name": "…"}}.
    pay_accounts = models.JSONField(default=dict, blank=True)


class LegalDoc(models.Model):
    kind = models.CharField(max_length=16)  # terms | privacy
    version = models.CharField(max_length=20)
    body = models.TextField()
    published_at = models.DateTimeField(auto_now_add=True)
    active = models.BooleanField(default=True)


class Family(models.Model):
    """Formule Famille : jusqu'à 5 comptes. Le budget commun est chiffré ; la clé circule dans le lien d'invitation."""
    id = models.CharField(max_length=64, primary_key=True)
    # Un compte peut créer plusieurs familles avec la formule Groupes (Beto, 8 déc 2026).
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="families_owned")
    name = models.CharField(max_length=80, default="Ma famille")
    payload = models.TextField(blank=True)
    # Plafond de dépense par jour et par membre (identifiant affiché → montant), fixé par le créateur. En clair pour que le serveur l'applique.
    limits = models.JSONField(default=dict, blank=True)
    # Devise de la famille (ex. XOF), en clair : les plafonds sont dans cette devise, et la cagnotte n'existe qu'en XOF.
    currency = models.CharField(max_length=8, blank=True, default="")
    # prénom de chaque membre, chiffré avec la clé de la famille : {identifiant: texte chiffré}
    names = models.JSONField(default=dict, blank=True)
    # Période du plafond de chaque membre : "day" (par défaut), "week" (lundi → dimanche) ou "month", à l'heure du Bénin.
    limit_periods = models.JSONField(default=dict, blank=True)
    # Cagnotte : qui gère avec le créateur (ex. la maman), qui est bloqué, et au-delà de quel montant un parent doit accepter.
    managers = models.JSONField(default=list, blank=True)
    # Parents (parmi managers) à qui le créateur donne le droit de régler les plafonds des autres membres.
    limit_managers = models.JSONField(default=list, blank=True)
    blocked = models.JSONField(default=list, blank=True)
    approve_above = models.BigIntegerField(default=0)
    # Numéros autorisés, réglés par un parent : le Mobile Money de chaque membre (seule destination de « Transférer »)
    # et, si vendors_only, la liste des vendeurs qu'on peut payer ({"phone", "name"}).
    wallets = models.JSONField(default=dict, blank=True)
    vendors = models.JSONField(default=list, blank=True)
    vendors_only = models.BooleanField(default=False)
    # Pause de toute la famille (incident) : plus aucun paiement, versement ni dépense tant qu'un parent ne relance pas.
    suspended_at = models.DateTimeField(null=True, blank=True)
    suspended_by = models.CharField(max_length=254, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)


class FamilyMember(models.Model):
    family = models.ForeignKey(Family, on_delete=models.CASCADE, related_name="members")
    email = models.EmailField()
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.CASCADE, related_name="family_memberships")
    status = models.CharField(max_length=12, default="pending")  # pending | active
    invited_at = models.DateTimeField(auto_now_add=True)
    joined_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        unique_together = [("family", "email")]


class FamilyEntry(models.Model):
    """Une ligne du budget commun (dépense ou apport), chiffrée de bout en bout."""
    family = models.ForeignKey(Family, on_delete=models.CASCADE, related_name="entries")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="family_entries")
    payload = models.TextField()
    # Nature et montant d'une dépense, en clair, pour que le serveur applique le plafond du jour (le libellé reste chiffré).
    kind = models.CharField(max_length=10, blank=True, default="")
    spend = models.BigIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)


class PotSpend(models.Model):
    """Paiement depuis la cagnotte de la famille vers le numéro Mobile Money d'un vendeur (envoi FedaPay).
    L'argent reste chez FedaPay : FINPILOT ne fait que donner l'ordre, dans les limites fixées par les parents."""
    family = models.ForeignKey(Family, on_delete=models.CASCADE, related_name="pot_spends")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="pot_spends")
    amount = models.PositiveIntegerField()
    phone = models.CharField(max_length=24)
    label = models.CharField(max_length=80, blank=True)
    # achat (au vendeur) | transfert (vers le propre Mobile Money du membre, pour retirer du liquide)
    kind = models.CharField(max_length=10, default="achat")
    # awaiting (un parent doit accepter) | sending | sent | failed | refused | cancelled
    status = models.CharField(max_length=10, default="sending")
    test_mode = models.BooleanField(default=True)
    provider = models.ForeignKey(PaymentProvider, null=True, blank=True, on_delete=models.SET_NULL)
    provider_ref = models.CharField(max_length=80, blank=True)
    error = models.CharField(max_length=200, blank=True)
    idempotency_key = models.CharField(max_length=64, blank=True)
    decided_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [models.Index(fields=["family", "created_at"])]


class Campaign(models.Model):
    """Promotion ou annonce envoyée depuis MINIYI à un groupe de clients qui acceptent les offres."""
    title = models.CharField(max_length=120)
    body = models.TextField()
    link = models.CharField(max_length=40, blank=True)
    audience = models.JSONField(default=dict, blank=True)
    channels = models.JSONField(default=list, blank=True)
    counts = models.JSONField(default=dict, blank=True)  # visés, envoyés par canal, écartés (déjà sollicités)
    status = models.CharField(max_length=12, default="sending")  # sending | sent | failed
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="campaigns")
    created_at = models.DateTimeField(auto_now_add=True)
    done_at = models.DateTimeField(null=True, blank=True)


class Escalation(models.Model):
    """Demande transmise par le service client à l'équipe technique / administration, puis renvoyée avec un compte rendu.

    L'agent écrit un résumé : l'équipe admin ne lit pas la conversation du client (pas de droit desk.*)."""
    ticket = models.ForeignKey(Ticket, on_delete=models.CASCADE, related_name="escalations")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="escalations")
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="escalations_sent")
    kind = models.CharField(max_length=12, default="technique")  # compte | technique | paiement
    summary = models.TextField()
    status = models.CharField(max_length=12, default="open")  # open | doing | done
    assignee = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="escalations_taken")
    resolution = models.TextField(blank=True)
    resolved_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="escalations_closed")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
