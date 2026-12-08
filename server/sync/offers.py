"""Contacter les clients depuis MINIYI : campagnes de promotion et message direct à un client.

Règles (prospection) :
- une offre ne part que par un canal que la personne a accepté : dans l'application (par défaut, on peut couper),
  par e-mail ou par SMS (accord explicite et daté, dans Compte › Offres et nouveautés) ;
- chaque e-mail d'offre porte un lien pour ne plus en recevoir, en un clic ;
- une même personne reçoit au plus une offre par 24 heures, et la plateforme au plus 5 campagnes par jour ;
- seul le responsable du service client (droit desk.campaign) envoie une campagne ; tout est noté au journal.
"""
import os
import re
import threading
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core import signing
from django.db import connection, transaction
from django.db.models import Q
from django.http import HttpResponse
from django.utils import timezone
from django.utils.html import escape
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .platform_models import AuditLog, Campaign, Country, OutboundMessage, Plan, Ticket, TicketMessage
from .platform_ops import audit, mask_phone, notify, profile_of

User = get_user_model()

# Pages de l'application qu'une offre peut ouvrir.
LINKS = {"/": "Accueil", "/abonnement": "Abonnements et prix", "/aide": "Aide et contact"}
CAP_HOURS = 24
CAMPAIGNS_PER_DAY = 5
TITLE_MAX = 80
BODY_MAX = 600
SMS_MAX = 300
SEARCHES_PER_HOUR = 60
NEW_PER_AGENT_DAY = 30


def _err(msg, status=400, code=""):
    return Response({"detail": msg, **({"code": code} if code else {})}, status=status)


# ------------------------------------------------------------------ consentement
def promo_channels(user, prof, wanted):
    """Canaux qu'une offre peut emprunter pour cette personne (jamais forcé)."""
    if not user or not prof or prof.status != "active":
        return ()
    ok = []
    for c in wanted:
        if c == "app" and prof.offers_app:
            ok.append(c)
        elif c == "email" and prof.offers_email and user.email:
            ok.append(c)
        elif c == "sms" and prof.offers_sms and prof.phone and prof.phone_verified_at:
            ok.append(c)
    return tuple(ok)


def _api_base():
    return (os.environ.get("RENDER_EXTERNAL_URL") or getattr(settings, "FINPILOT_API_URL", "") or "").rstrip("/")


def stop_token(user, channel):
    return signing.dumps({"u": user.pk, "c": channel}, salt="finpilot.offers.stop", compress=True)


def promo_footer(user, channel):
    if channel == "email":
        base = _api_base()
        link = f"{base}/api/offers/stop/{stop_token(user, 'email')}/" if base and user else ""
        tail = f"Ne plus recevoir d'offres par e-mail : {link}" if link else "Pour ne plus en recevoir : FinPilot › Compte › Offres et nouveautés."
        return "\n\n—\nTu reçois cette offre parce que tu as accepté les offres FinPilot par e-mail.\n" + tail
    if channel == "sms":
        return "\nPlus d'offres par SMS : FinPilot > Compte > Offres."
    return ""


PAGE = """<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>FinPilot · Offres</title><style>body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#f1f5f9;font:15px/1.5 system-ui,sans-serif;color:#0f172a}}
main{{max-width:380px;margin:24px;padding:28px;border-radius:18px;background:#fff;box-shadow:0 10px 30px -12px rgba(15,23,42,.25);text-align:center}}
h1{{font-size:20px;margin:0 0 8px}}p{{color:#475569;margin:0 0 18px}}button{{height:44px;padding:0 20px;border:0;border-radius:12px;background:#059669;color:#fff;font-weight:700;font-size:15px;cursor:pointer}}</style></head>
<body><main>{body}</main></body></html>"""


@api_view(["GET", "POST"])
@permission_classes([AllowAny])
def offers_stop(request, token):
    """Lien « ne plus recevoir d'offres » des e-mails. GET montre un bouton (les antivirus de messagerie ouvrent les
    liens tout seuls) ; POST applique le choix."""
    try:
        data = signing.loads(token, salt="finpilot.offers.stop", max_age=180 * 86400)
        user = User.objects.get(pk=data["u"])
        channel = data.get("c") if data.get("c") in ("email", "sms") else "email"
    except Exception:
        return HttpResponse(PAGE.format(body="<h1>Lien expiré</h1><p>Change ce choix dans FinPilot › Compte › Offres et nouveautés.</p>"), status=400)
    label = "par e-mail" if channel == "email" else "par SMS"
    if request.method == "POST":
        prof = profile_of(user)
        setattr(prof, f"offers_{channel}", False)
        prof.save(update_fields=[f"offers_{channel}"])
        audit(None, "offers.stop", "user", user.pk, after={"channel": channel})
        return HttpResponse(PAGE.format(body=f"<h1>C'est noté</h1><p>Tu ne recevras plus d'offres FinPilot {escape(label)}. Les messages utiles de ton compte (paiements, sécurité) continuent.</p>"))
    return HttpResponse(PAGE.format(body=f'<h1>Ne plus recevoir d\'offres {escape(label)} ?</h1><p>Les messages utiles de ton compte (paiements, sécurité) continuent.</p><form method="post"><button type="submit">Oui, arrêter les offres</button></form>'))


# ------------------------------------------------------------------ campagnes
def _reach(qs, channels):
    """Combien de personnes du groupe chaque canal atteint vraiment (accord donné), après le plafond de 24 h."""
    since = timezone.now() - timedelta(hours=CAP_HOURS)
    recent = OutboundMessage.objects.filter(kind="promo", created_at__gte=since).values("user_id")
    fresh = qs.filter(profile__status="active").exclude(pk__in=recent)
    skipped = qs.count() - fresh.count()
    by = {
        "app": fresh.filter(profile__offers_app=True),
        "email": fresh.filter(profile__offers_email=True).exclude(email=""),
        "sms": fresh.filter(profile__offers_sms=True, profile__phone_verified_at__isnull=False).exclude(profile__phone=""),
    }
    reach = {c: by[c].count() for c in ("app", "email", "sms")}
    cond = Q(pk__in=[])
    for c in channels:
        cond |= Q(pk__in=by[c].values("pk"))
    people = fresh.filter(cond)
    return people, reach, skipped


def _campaign_public(c):
    return {"id": c.id, "title": c.title, "body": c.body, "link": c.link, "audience": c.audience, "channels": c.channels,
            "counts": c.counts, "status": c.status, "by": (c.created_by.email or c.created_by.username) if c.created_by_id else "",
            "at": c.created_at, "done_at": c.done_at}


def _send_campaign(cid, ids, ctx, channels):
    from .desk import _push
    start = timezone.now()
    status = "sent"
    try:
        for u in User.objects.filter(pk__in=ids).select_related("profile"):
            notify(u, "promo", ctx, channels)
            if "app" in channels and u.profile.offers_app:
                _push(u, ctx["title"], ctx["message"][:120])
    except Exception:
        status = "failed"
    finally:
        rows = OutboundMessage.objects.filter(kind="promo", user_id__in=ids, created_at__gte=start)
        sent = {ch: rows.filter(channel=ch, status="sent").count() for ch in ("app", "email", "sms")}
        waiting = rows.filter(status="queued").count()
        c = Campaign.objects.filter(pk=cid).first()
        if c:
            c.counts = {**(c.counts or {}), "sent": sent, "queued": waiting}
            c.status, c.done_at = status, timezone.now()
            c.save(update_fields=["counts", "status", "done_at"])
        connection.close()


@api_view(["GET", "POST"])
def desk_campaigns(request):
    from .desk import desk_guard
    from .platform_views import SEGMENTS, _audience
    member, deny = desk_guard(request, "desk.campaign")
    if deny:
        return deny
    if request.method == "GET":
        return Response({
            "segments": [{"code": k, "label": v} for k, v in SEGMENTS.items()],
            "plans": [{"code": p.code, "label": p.name} for p in Plan.objects.filter(active=True)],
            "countries": [{"code": c.code, "label": c.name} for c in Country.objects.filter(active=True).order_by("name")],
            "links": [{"code": k, "label": v} for k, v in LINKS.items()],
            "limits": {"title": TITLE_MAX, "body": BODY_MAX, "sms": SMS_MAX, "cap_hours": CAP_HOURS, "per_day": CAMPAIGNS_PER_DAY},
            "history": [_campaign_public(c) for c in Campaign.objects.select_related("created_by").order_by("-created_at")[:30]],
        })
    data = request.data
    channels = [c for c in (data.get("channels") or []) if c in ("app", "email", "sms")]
    title = str(data.get("title") or "").strip()[:TITLE_MAX]
    body = str(data.get("body") or "").strip()[:BODY_MAX]
    link = str(data.get("link") or "/")
    if link not in LINKS:
        link = "/"
    if data.get("test"):
        # Essai : seulement à soi-même, dans l'application et par e-mail, sans tenir compte des accords.
        if not title or not body:
            return _err("Écris un titre et un message.")
        me = request.user
        from .models import Notice
        Notice.objects.create(user=me, board_id="account", title=f"[Essai] {title}"[:120], body=body[:300], path=link)
        mailed = False
        if me.email:
            from .mailer import deliver, mail_enabled
            if mail_enabled():
                try:
                    deliver(me.email, f"[Essai] {title}", body + promo_footer(me, "email"))
                    mailed = True
                except OSError:
                    mailed = False
        return Response({"ok": True, "email": me.email if mailed else ""})
    audience_in = {"segment": str(data.get("segment") or "all"), "plan": str(data.get("plan") or ""), "country": str(data.get("country") or "")}
    qs = _audience(audience_in)
    if qs is None:
        return _err("Groupe inconnu.")
    people, reach, skipped = _reach(qs, channels or ["app", "email", "sms"])
    count = people.count()
    if data.get("dry_run"):
        return Response({"count": count, "reach": reach, "skipped": skipped, "total": qs.count()})
    if not title or not body:
        return _err("Écris un titre et un message.")
    if not channels:
        return _err("Choisis au moins un canal.")
    if "sms" in channels and len(body) > SMS_MAX:
        return _err(f"Pour un SMS, le message doit tenir en {SMS_MAX} caractères.")
    if not count:
        return _err("Personne de ce groupe n'a accepté les offres par ces canaux (ou a déjà reçu une offre aujourd'hui).")
    since = timezone.now() - timedelta(hours=24)
    if Campaign.objects.filter(created_at__gte=since).count() >= CAMPAIGNS_PER_DAY:
        return _err(f"Déjà {CAMPAIGNS_PER_DAY} campagnes aujourd'hui. Les clients se lassent vite : réessaie demain.", 429)
    ids = list(people.values_list("pk", flat=True)[:5000])
    with transaction.atomic():
        c = Campaign.objects.create(title=title, body=body, link=link, audience=audience_in, channels=channels,
                                    counts={"targeted": len(ids), "reach": reach, "skipped": skipped}, created_by=request.user)
    audit(request, "desk.campaign", "campaign", c.id, after={"title": title, "count": len(ids), "channels": channels, **audience_in})
    ctx = {"title": title, "message": body, "link": link}
    threading.Thread(target=_send_campaign, args=(c.id, ids, ctx, channels), daemon=True).start()
    return Response(_campaign_public(c), status=201)


# ------------------------------------------------------------------ message direct à un client
def _customer_row(u):
    prof = getattr(u, "profile", None)
    return {"id": u.id, "email": u.email or u.username, "phone": mask_phone(prof.phone) if prof else "", "since": u.date_joined}


@api_view(["GET"])
def desk_customers(request):
    """Trouver UN client pour lui écrire : son e-mail complet, ou au moins les 8 derniers chiffres de son numéro.
    Pas de recherche par morceau d'adresse : un compte d'agent ne doit pas pouvoir parcourir la liste des clients."""
    from .desk import desk_guard
    _, deny = desk_guard(request, "desk.reply")
    if deny:
        return deny
    q = str(request.query_params.get("q") or "").strip().lower()[:120]
    digits = "".join(ch for ch in q if ch.isdigit())
    if re.fullmatch(r"[^\s@]+@[^\s@]+\.[a-z]{2,}", q):
        cond = Q(email__iexact=q) | Q(username__iexact=q)
    elif len(digits) >= 8 and len(digits) >= len(q.replace(" ", "").replace("+", "")) - 1:
        cond = Q(profile__phone__endswith=digits[-8:]) | Q(username__endswith=digits[-8:])
    else:
        return Response({"customers": [], "hint": "Saisis l'e-mail complet ou le numéro du client (8 chiffres au moins)."})
    since = timezone.now() - timedelta(hours=1)
    if AuditLog.objects.filter(actor=request.user, action="desk.search", at__gte=since).count() >= SEARCHES_PER_HOUR:
        return _err("Trop de recherches de clients cette heure-ci.", 429)
    rows = list(User.objects.filter(cond, is_active=True, admin_membership__isnull=True, is_superuser=False, is_staff=False).select_related("profile").order_by("-last_login")[:5])
    audit(request, "desk.search", "user", "", after={"q": mask_phone(q) if digits and "@" not in q else q, "found": len(rows)})
    return Response({"customers": [_customer_row(u) for u in rows]})


@api_view(["POST"])
def desk_new_ticket(request):
    """L'équipe écrit la première à un client : une conversation s'ouvre dans son « Contact et assistance »."""
    from .desk import CATEGORIES, _check_files, _duration, _incoming, _push, _save_files, _team_detail, desk_guard
    _, deny = desk_guard(request, "desk.reply")
    if deny:
        return deny
    u = User.objects.filter(pk=request.data.get("customer"), is_active=True, admin_membership__isnull=True, is_superuser=False, is_staff=False).first()
    if not u:
        return _err("Client introuvable.")
    subject = str(request.data.get("subject") or "").strip()[:160]
    body = str(request.data.get("body") or "").strip()[:4000]
    incoming = _incoming(request)
    if not subject:
        return _err("Donne un objet au message.")
    if not body and not incoming:
        return _err("Message vide.")
    try:
        ready = _check_files(None, incoming)
    except ValueError as exc:
        return _err(str(exc))
    day = timezone.now() - timedelta(hours=24)
    if Ticket.objects.filter(assignee=request.user, channel="agent", created_at__gte=day).count() >= NEW_PER_AGENT_DAY:
        return _err(f"Tu as déjà ouvert {NEW_PER_AGENT_DAY} conversations aujourd'hui. Pour écrire à beaucoup de clients, passe par une campagne.", 429)
    if Ticket.objects.filter(user=u, channel="agent", created_at__gte=day).count() >= 3:
        return _err("Ce client a déjà reçu 3 messages de l'équipe aujourd'hui. Continue dans une conversation ouverte.", 429)
    has_voice = any(r["voice"] for r in ready)
    now = timezone.now()
    category = str(request.data.get("category") or "autre")
    with transaction.atomic():
        t = Ticket.objects.create(user=u, requester_email=u.email or u.username, category=category if category in CATEGORIES else "autre",
                                  subject=subject, channel="agent", last_from="agent", assignee=request.user, status="waiting",
                                  first_response_at=now)
        msg = TicketMessage.objects.create(ticket=t, author=request.user, sender="agent", kind="voice" if has_voice and not body else "file" if ready and not body else "text", body=body)
        _save_files(t, msg, ready, _duration(request))
    audit(request, "desk.new", "ticket", t.id, after={"customer": u.pk})
    notify(u, "support_new", {"subject": subject[:60]}, ("app", "email"))
    _push(u, "Message du service client", subject[:120])
    return Response(_team_detail(t), status=201)
