"""Demandes venues de toutes les applis MINIYI, sans compte FinPilot : page contact publique et e-mails reçus.

- POST /api/contact/ : la page contact (miniyi-support.web.app/contact.html?produit=…) ou une appli MINIYI envoie
  nom, e-mail ou numéro, message. La demande arrive dans le service client, rangée sous son produit.
- Réponse de l'agent : partie par e-mail avec « [MINIYI #n] » dans l'objet ; la réponse du client à cet e-mail
  revient dans la même demande (inbox_mail.py lit la boîte Gmail du service client).
- La demande n'est jamais rattachée à un compte FinPilot d'après un e-mail non vérifié (usurpation)."""
import re
from datetime import timedelta

from django.core.cache import cache
from django.core.validators import validate_email
from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .platform_models import Product, Ticket, TicketMessage
from .platform_ops import audit, client_ip

REF = re.compile(r"\[MINIYI\s*#(\d+)\]", re.I)
PER_IP_HOUR = 20       # large : au Bénin, beaucoup de téléphones partagent la même adresse chez l'opérateur
PER_CONTACT_DAY = 5    # demandes par adresse e-mail ou numéro, sur 24 h
WEB_PER_HOUR = 120     # plafond global de la page contact (protège la base)
ACK_PER_DAY = 100      # accusés de réception par jour, au total : le quota Brevo (300/j) sert aussi aux codes et réponses
FROM_NAME = "Service client MINIYI"


def products_open():
    Product.objects.get_or_create(code="finpilot", defaults={"name": "FinPilot"})
    return list(Product.objects.filter(active=True).values("code", "name"))


def product_of(code: str) -> str:
    code = (code or "").strip().lower()
    return code if code and Product.objects.filter(code=code, active=True).exists() else "miniyi"


def subject_tag(t) -> str:
    return f"[MINIYI #{t.id}]"


def clean_phone(raw: str) -> str:
    """Numéro au format +229…, ou « » s'il est incomplet (un chiffre en moins : l'agent ne pourrait pas rappeler)."""
    from .identity import is_phone, new_phone_error, normalize_login
    raw = re.sub(r"[^\d+\s.\-()/]", "", raw or "")
    if not raw.strip() or new_phone_error(raw):
        return ""
    n = normalize_login(raw)
    return n if is_phone(n) else ""


def product_name(code: str) -> str:
    p = Product.objects.filter(code=code).first()
    return p.name if p else "MINIYI"


@api_view(["GET", "POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([])
def contact(request):
    if request.method == "GET":
        return Response({"products": products_open()})
    d = request.data
    if str(d.get("website") or "").strip():  # champ piège invisible : un robot le remplit
        return Response({"ok": True, "id": 0}, status=201)
    ip = client_ip(request)
    key = f"contact:{ip}"
    if cache.get(key, 0) >= PER_IP_HOUR:
        return Response({"detail": "Trop de messages depuis cette connexion. Réessaie dans une heure ou écris-nous sur WhatsApp."}, status=429)
    name = " ".join(str(d.get("name") or "").split())[:80]
    email = str(d.get("email") or "").strip().lower()[:200]
    raw_phone = str(d.get("phone") or "").strip()
    phone = clean_phone(raw_phone)
    message = str(d.get("message") or "").strip()[:4000]
    subject = " ".join(str(d.get("subject") or "").split())[:160]
    if len(name) < 2:
        return Response({"detail": "Écris ton nom."}, status=400)
    if email:
        try:
            validate_email(email)
        except ValidationError:
            return Response({"detail": "Adresse e-mail invalide."}, status=400)
    if raw_phone and not phone:
        return Response({"detail": "Ce numéro n'est pas complet. Exemple : 01 97 12 34 56 (ou +225… pour un autre pays)."}, status=400)
    if not email and not phone:
        return Response({"detail": "Donne ton e-mail ou ton numéro pour qu'on puisse te répondre."}, status=400)
    if len(message) < 10:
        return Response({"detail": "Décris ton problème en quelques mots (10 caractères minimum)."}, status=400)
    now = timezone.now()
    web = Ticket.objects.filter(user=None, channel="web")
    if web.filter(created_at__gte=now - timedelta(hours=1)).count() >= WEB_PER_HOUR:
        return Response({"detail": "Beaucoup de messages en ce moment. Réessaie un peu plus tard ou écris-nous sur WhatsApp."}, status=429)
    who = email or phone
    if web.filter(requester_email=who, created_at__gte=now - timedelta(days=1)).count() >= PER_CONTACT_DAY:
        return Response({"detail": "Tu nous as déjà écrit plusieurs fois aujourd'hui : un agent va te répondre. Pour ajouter une précision, réponds à notre e-mail ou écris-nous sur WhatsApp."}, status=429)
    product = product_of(str(d.get("product") or ""))
    with transaction.atomic():
        t = Ticket.objects.create(user=None, requester_email=email or phone, requester_name=name, requester_phone=phone, product=product,
                                  channel="web", category="autre", subject=subject or (message[:80] + ("…" if len(message) > 80 else "")), last_from="user")
        TicketMessage.objects.create(ticket=t, sender="user", body=message)
    cache.set(key, cache.get(key, 0) + 1, timeout=3600)
    audit(None, "desk.contact", "ticket", t.id, after={"product": product, "channel": "web"})
    # Accusé de réception : une seule fois par adresse sur 24 h et pas plus de ACK_PER_DAY au total,
    # pour que la page ne serve pas à envoyer des e-mails en masse à des inconnus.
    day = now - timedelta(days=1)
    first = email and web.filter(requester_email=email, created_at__gte=day).count() == 1
    if first and web.filter(created_at__gte=day, requester_email__contains="@").count() <= ACK_PER_DAY:
        from .mailer import deliver, mail_enabled
        if mail_enabled():
            try:
                deliver(email, f"{subject_tag(t)} Nous avons bien reçu ton message", (
                    f"Bonjour {name},\n\nNous avons bien reçu ton message au sujet de {product_name(product)} (demande n° {t.id}).\n"
                    "Un agent du service client MINIYI te répond bientôt, à cette adresse.\n"
                    "Pour ajouter une précision, réponds simplement à cet e-mail.\n\nService client MINIYI TECHNOLOGIES"), from_name=FROM_NAME)
            except OSError:
                pass
    return Response({"ok": True, "id": t.id}, status=201)


def email_reply(t, body: str, agent) -> str:
    """Envoie la réponse de l'agent par e-mail à une personne sans compte. Renvoie le texte de l'événement à noter."""
    from .mailer import deliver, explain_mail_error, mail_enabled
    to = t.requester_email if "@" in (t.requester_email or "") else ""
    if not to:
        return "Pas d'e-mail : réponds-lui sur WhatsApp ou par téléphone."
    if not mail_enabled():
        return "E-mail non configuré : la réponse n'est pas partie."
    try:
        deliver(to, f"{subject_tag(t)} {t.subject}"[:200], (
            f"Bonjour {t.requester_name or ''},\n\n{body}\n\n"
            "Pour répondre, réponds simplement à cet e-mail (garde « " + subject_tag(t) + " » dans l'objet).\n\nService client MINIYI TECHNOLOGIES"), from_name=FROM_NAME)
        return f"Réponse envoyée par e-mail à {to}"
    except OSError as exc:
        return f"E-mail non parti : {explain_mail_error(exc)}"[:300]
