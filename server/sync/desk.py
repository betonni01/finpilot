"""Service client MINIYI.

Deux côtés, une seule base :
- l'utilisateur, depuis FINPILOT (« Contact et assistance ») : il écrit, parle (français ou fon), joint des fichiers,
  et suit ses demandes ;
- l'équipe, depuis le site MINIYI Service Client : jeton « support » obligatoire (un jeton de l'application ou de
  l'administration n'ouvre rien ici), double authentification, chaque action notée dans le journal.

L'équipe ne voit jamais le coffre chiffré : seulement le compte, la formule et les paiements.
"""
import re
import threading
import unicodedata
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import connection, transaction
from django.db.models import Avg, Count, F, Q, Sum
from django.http import HttpResponse
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .platform_models import AdminMembership, Escalation, MoneyTx, Product, QuickReply, Ticket, TicketFile, TicketMessage
from .platform_ops import (
    access_for, audit, current_subscription, has_perm, mask_phone, member_of, mfa_token_ok, notify, profile_of,
    token_portal,
)
from .throttles import AuthThrottle

User = get_user_model()

STATUSES = {"open": "Nouvelle", "progress": "En cours", "waiting": "En attente de réponse", "resolved": "Résolue"}
CATEGORIES = {
    "compte": "Mon compte", "paiement": "Un paiement", "abonnement": "Mon abonnement",
    "famille": "Famille et cagnotte", "bug": "Un problème dans l'application", "autre": "Autre chose",
}
# Vue par l'équipe seulement : une alerte vient du bouton du mode Sortie, jamais du formulaire.
DESK_CATEGORIES = {**CATEGORIES, "alerte": "Alerte d'urgence"}
MB = 1024 * 1024
# Tant que les fichiers restent dans la base (pas encore de stockage externe), les tailles sont modestes.
LIMITS = {"image": 5 * MB, "doc": 5 * MB, "audio": 4 * MB, "video": 12 * MB}
MAX_FILES = 5
TICKET_BYTES = 40 * MB
# Par client et par jour : la base gratuite est petite, un seul compte ne doit pas pouvoir la remplir.
USER_DAY_BYTES = 60 * MB
USER_MSGS_10MIN = 20
BODY_MAX = 4000


def _err(msg, status=400, code=""):
    return Response({"detail": msg, **({"code": code} if code else {})}, status=status)


# ------------------------------------------------------------------ fichiers
def sniff(head: bytes, declared: str):
    """Type réel du fichier, lu dans ses premiers octets (le nom et le type annoncés peuvent mentir).
    Renvoie (kind, mime) ou None si le format n'est pas accepté."""
    declared = (declared or "").lower()
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image", "image/png"
    if head.startswith(b"\xff\xd8\xff"):
        return "image", "image/jpeg"
    if head.startswith(b"GIF87a") or head.startswith(b"GIF89a"):
        return "image", "image/gif"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image", "image/webp"
    if head[:4] == b"RIFF" and head[8:12] == b"WAVE":
        return "audio", "audio/wav"
    if head.startswith(b"%PDF-"):
        return "doc", "application/pdf"
    if head.startswith(b"\x1a\x45\xdf\xa3"):
        return ("audio", "audio/webm") if declared.startswith("audio") else ("video", "video/webm")
    if head.startswith(b"OggS"):
        return "audio", "audio/ogg"
    if head[4:8] == b"ftyp":
        brand = head[8:12]
        if declared.startswith("audio") or brand in (b"M4A ", b"M4B "):
            return "audio", "audio/mp4"
        if brand == b"qt  ":
            return "video", "video/quicktime"
        return "video", "video/mp4"
    if head.startswith(b"ID3") or head[:2] in (b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"):
        return "audio", "audio/mpeg"
    if head[:2] in (b"\xff\xf1", b"\xff\xf9"):
        return "audio", "audio/aac"
    return None


def _clean_name(name: str, mime: str) -> str:
    base = unicodedata.normalize("NFKD", str(name or "")).encode("ascii", "ignore").decode()
    base = re.sub(r"[^A-Za-z0-9._-]+", "-", base).strip(".-")[:80] or "fichier"
    ext = {"image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp", "audio/wav": ".wav",
           "application/pdf": ".pdf", "audio/webm": ".webm", "video/webm": ".webm", "audio/ogg": ".ogg", "audio/mp4": ".m4a",
           "video/quicktime": ".mov", "video/mp4": ".mp4", "audio/mpeg": ".mp3", "audio/aac": ".aac"}.get(mime, "")
    stem = base.rsplit(".", 1)[0] if "." in base else base
    return (stem[:70] or "fichier") + ext


def _incoming(request):
    """Fichiers envoyés avec le message : « files » (plusieurs) et « voice » (le message vocal)."""
    files = [(f, False) for f in request.FILES.getlist("files")]
    if request.FILES.get("voice"):
        files.append((request.FILES["voice"], True))
    return files


def _user_limits(user, ready):
    """Freins côté client : messages trop rapprochés, ou trop de fichiers envoyés sur 24 heures. Renvoie un refus ou None."""
    now = timezone.now()
    if TicketMessage.objects.filter(ticket__user=user, sender="user", at__gte=now - timedelta(minutes=10)).count() >= USER_MSGS_10MIN:
        return _err("Tu as envoyé beaucoup de messages en peu de temps. Attends quelques minutes.", 429)
    new = sum(len(r["data"]) for r in ready)
    if new:
        used = TicketFile.objects.filter(ticket__user=user, message__sender="user", created_at__gte=now - timedelta(hours=24)).aggregate(n=Sum("size"))["n"] or 0
        if used + new > USER_DAY_BYTES:
            return _err(f"Tu as déjà envoyé beaucoup de fichiers aujourd'hui (maximum {USER_DAY_BYTES // MB} Mo par jour). Réessaie demain ou écris ton message.", 429)
    return None


def _check_files(ticket, incoming):
    """Vérifie tout avant d'écrire quoi que ce soit. Renvoie la liste prête à enregistrer, ou lève ValueError."""
    if len(incoming) > MAX_FILES + 1:
        raise ValueError(f"Pas plus de {MAX_FILES} fichiers par message.")
    used = 0
    if ticket and ticket.pk:
        used = ticket.files.aggregate(n=Sum("size"))["n"] or 0
    ready = []
    for f, is_voice in incoming:
        data = f.read(LIMITS["video"] + 1)
        found = sniff(data[:32], getattr(f, "content_type", ""))
        if not found:
            raise ValueError(f"Format non accepté : {f.name}. Envoie une photo, un PDF, une vidéo ou un vocal.")
        kind, mime = found
        if is_voice and kind != "audio":
            raise ValueError("Le message vocal n'a pas pu être lu.")
        if len(data) > LIMITS[kind]:
            raise ValueError(f"{f.name} est trop lourd (maximum {LIMITS[kind] // MB} Mo pour ce type de fichier).")
        if not data:
            raise ValueError("Fichier vide.")
        used += len(data)
        if used > TICKET_BYTES:
            raise ValueError("Cette demande contient déjà trop de fichiers. Ouvre une nouvelle demande.")
        ready.append({"kind": kind, "mime": mime, "name": _clean_name(f.name, mime), "data": data, "voice": is_voice})
    return ready


def _save_files(ticket, message, ready, duration_ms=None):
    for r in ready:
        TicketFile.objects.create(
            ticket=ticket, message=message, kind=r["kind"], mime=r["mime"], name=r["name"], size=len(r["data"]),
            duration_ms=duration_ms if r["voice"] else None, storage="db", data=r["data"],
        )


def _duration(request):
    try:
        ms = int(request.data.get("voice_ms") or 0)
    except (TypeError, ValueError):
        return None
    return ms if 0 < ms <= 10 * 60 * 1000 else None


def _file_public(f):
    return {"id": f.id, "kind": f.kind, "mime": f.mime, "name": f.name, "size": f.size, "duration_ms": f.duration_ms}


# ------------------------------------------------------------------ présentation
def _side(m, ticket):
    if m.kind == "event":
        return "system"
    # Le côté est fixé à l'envoi (application = client, MINIYI = équipe) : un membre de l'équipe qui écrit aussi
    # depuis son propre compte FinPilot n'a plus ses réponses rangées du côté client.
    if m.sender in ("user", "agent"):
        return m.sender
    if m.author_id and m.author_id == ticket.user_id:
        return "user"
    return "agent"


def _agent_name(user):
    if not user:
        return ""
    name = (user.first_name or "").strip()
    return name or (user.email or user.username).split("@")[0]


def _messages(ticket, team):
    rows = ticket.messages.select_related("author").prefetch_related("files").order_by("at", "id")
    if not team:
        rows = rows.filter(internal=False).exclude(kind="event")
    out = []
    for m in rows:
        side = _side(m, ticket)
        item = {"id": m.id, "kind": m.kind, "body": m.body, "at": m.at, "from": side, "files": [_file_public(f) for f in m.files.all()]}
        if team:
            item["internal"] = m.internal
            item["author"] = (m.author.email or m.author.username) if m.author_id else ""
        else:
            item["author"] = "Service client MINIYI" if side == "agent" else ""
        out.append(item)
    return out


def _preview(t, team=True):
    rows = t.messages.exclude(kind="event")
    if not team:
        # Côté client : jamais de note interne (transmission, compte rendu de l'équipe technique…).
        rows = rows.filter(internal=False)
    last = rows.order_by("-at", "-id").first()
    if not last:
        return ""
    if last.body:
        return last.body[:140]
    return "Message vocal" if last.kind == "voice" else "Fichier joint"


def _user_ticket(t):
    unread = t.last_from == "agent" and (not t.user_seen_at or t.user_seen_at < t.updated_at)
    return {"id": t.id, "subject": t.subject, "category": t.category, "status": t.status, "status_label": STATUSES.get(t.status, t.status),
            "created_at": t.created_at, "updated_at": t.updated_at, "unread": unread, "preview": _preview(t, team=False)}


# ------------------------------------------------------------------ côté utilisateur (application FINPILOT)
def _subject_from(body, has_voice, category):
    text = " ".join((body or "").split())
    if text:
        return text[:80] + ("…" if len(text) > 80 else "")
    if has_voice:
        return "Message vocal"
    return CATEGORIES.get(category, "Demande d'aide")


@api_view(["GET", "POST"])
def support_tickets(request):
    """Mes demandes au service client. POST : nouvelle demande (texte, vocal, fichiers)."""
    if request.method == "GET":
        rows = Ticket.objects.filter(user=request.user).order_by("-updated_at")[:50]
        items = [_user_ticket(t) for t in rows]
        return Response({"tickets": items, "unread": sum(1 for t in items if t["unread"]), "categories": [{"code": k, "label": v} for k, v in CATEGORIES.items()]})
    body = str(request.data.get("body") or "").strip()[:BODY_MAX]
    category = str(request.data.get("category") or "autre")
    if category not in CATEGORIES:
        category = "autre"
    incoming = _incoming(request)
    if len(body) < 3 and not incoming:
        return _err("Décris ta demande, ou enregistre un message vocal.")
    try:
        ready = _check_files(None, incoming)
    except ValueError as exc:
        return _err(str(exc))
    if Ticket.objects.filter(user=request.user, created_at__gte=timezone.now() - timedelta(hours=1)).count() >= 10:
        return _err("Tu as déjà envoyé beaucoup de demandes cette heure-ci. Réponds dans une demande en cours.", 429)
    refused = _user_limits(request.user, ready)
    if refused:
        return refused
    has_voice = any(r["voice"] for r in ready)
    subject = str(request.data.get("subject") or "").strip()[:160] or _subject_from(body, has_voice, category)
    priority = "high" if access_for(request.user).get("features", {}).get("support_priority") else "normal"
    with transaction.atomic():
        ticket = Ticket.objects.create(user=request.user, requester_email=request.user.email or request.user.username, category=category,
                                       subject=subject, priority=priority, tx_reference=str(request.data.get("reference", ""))[:24],
                                       channel="app", last_from="user", user_seen_at=timezone.now())
        msg = TicketMessage.objects.create(ticket=ticket, author=request.user, sender="user", kind="voice" if has_voice and not body else "file" if ready and not body else "text", body=body)
        _save_files(ticket, msg, ready, _duration(request))
    return Response(_user_detail(ticket), status=201)


def _user_detail(t):
    return {**_user_ticket(t), "messages": _messages(t, team=False)}


@api_view(["GET", "POST"])
def support_ticket(request, pk):
    t = Ticket.objects.filter(pk=pk, user=request.user).first()
    if not t:
        return _err("Demande introuvable.", 404)
    if request.method == "POST":
        body = str(request.data.get("body") or "").strip()[:BODY_MAX]
        incoming = _incoming(request)
        if not body and not incoming:
            return _err("Message vide.")
        try:
            ready = _check_files(t, incoming)
        except ValueError as exc:
            return _err(str(exc))
        refused = _user_limits(request.user, ready)
        if refused:
            return refused
        has_voice = any(r["voice"] for r in ready)
        with transaction.atomic():
            msg = TicketMessage.objects.create(ticket=t, author=request.user, sender="user", kind="voice" if has_voice and not body else "file" if ready and not body else "text", body=body)
            _save_files(t, msg, ready, _duration(request))
            # Le client répond : la demande revient dans la boîte de l'équipe, même si elle était résolue.
            t.status = "progress" if t.assignee_id else "open"
            t.resolved_at = None
            t.last_from = "user"
            t.save()
    Ticket.objects.filter(pk=t.pk).update(user_seen_at=timezone.now() + timedelta(seconds=1))
    t.refresh_from_db()
    return Response(_user_detail(t))


@api_view(["GET"])
def support_file(request, pk):
    """Un fichier d'une demande : pour son auteur (hors notes internes) ou pour l'équipe du service client."""
    f = TicketFile.objects.select_related("ticket", "message").filter(pk=pk).first()
    if not f:
        return _err("Introuvable.", 404)
    portal = token_portal(request)
    if portal == "support":
        _, deny = desk_guard(request, "desk.view")
        if deny:
            return deny
    elif not (f.ticket.user_id == request.user.id and not f.message.internal):
        return _err("Introuvable.", 404)
    data = bytes(f.data or b"")
    res = HttpResponse(data, content_type=f.mime)
    inline = f.kind in ("image", "audio", "video")
    res["Content-Disposition"] = f'{"inline" if inline else "attachment"}; filename="{f.name}"'
    res["X-Content-Type-Options"] = "nosniff"
    res["Content-Security-Policy"] = "sandbox; default-src 'none'"
    res["Cache-Control"] = "private, max-age=300"
    return res


# ------------------------------------------------------------------ côté équipe (site MINIYI Service Client)
def desk_guard(request, perm):
    from .platform_views import wrong_portal
    if not request.user.is_authenticated:
        return None, _err("Connexion requise.", 401, "session")
    if token_portal(request) != "support":
        return None, wrong_portal(request, "support", "Connexion au service client requise.")
    member = member_of(request.user)
    if not member or not member.active or not has_perm(member, "desk.view"):
        return None, _err("Accès réservé au service client.", 403, "session")
    if perm and not has_perm(member, perm):
        return None, _err("Permission insuffisante pour cette opération.", 403, "perm")
    if not member.totp_enabled or not mfa_token_ok(request.user, request.headers.get("X-Finpilot-Mfa", "")):
        return None, _err("Confirmation MFA requise.", 403, "session")
    return member, None


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([AuthThrottle])
def desk_login(request):
    from .platform_views import portal_login
    return portal_login(request, "support")


def _perms(member):
    from .platform_ops import DESK_PERMS
    return list(DESK_PERMS) if member.role.code == "super" else [p for p in (member.role.permissions or []) if p in DESK_PERMS]


@api_view(["GET"])
def desk_me(request):
    member, deny = desk_guard(request, None)
    if deny:
        return deny
    return Response({"email": request.user.email or request.user.username, "name": _agent_name(request.user), "id": request.user.id,
                     "role": member.role.code, "role_name": member.role.name, "perms": _perms(member),
                     "statuses": [{"code": k, "label": v} for k, v in STATUSES.items()],
                     "products": _products(),
                     "categories": [{"code": k, "label": v} for k, v in DESK_CATEGORIES.items()]})


ESC_KINDS = {"compte": "Intervention sur le compte", "technique": "Problème technique de l'application", "paiement": "Paiement ou abonnement"}
ESC_STATUS = {"open": "Transmise", "doing": "En cours chez l'équipe", "done": "Réglée"}


def _esc(e):
    return {"id": e.id, "kind": e.kind, "kind_label": ESC_KINDS.get(e.kind, e.kind), "summary": e.summary, "status": e.status,
            "status_label": ESC_STATUS.get(e.status, e.status), "resolution": e.resolution, "created_at": e.created_at, "resolved_at": e.resolved_at,
            "by": _agent_name(e.created_by) if e.created_by_id else "", "assignee": (e.assignee.email or e.assignee.username) if e.assignee_id else "",
            "resolved_by": (e.resolved_by.email or e.resolved_by.username) if e.resolved_by_id else ""}


def _products():
    rows = list(Product.objects.values("code", "name", "active"))
    if not any(r["code"] == "finpilot" for r in rows):
        rows.insert(0, {"code": "finpilot", "name": "FinPilot", "active": True})
    return rows


def _team_ticket(t):
    return {
        "id": t.id, "product": t.product, "subject": t.subject, "category": t.category, "status": t.status, "urgent": t.urgent, "priority": t.priority,
        "email": t.requester_name or t.requester_email, "channel": t.channel, "last_from": t.last_from, "guest": not t.user_id,
        "assignee": {"id": t.assignee_id, "email": t.assignee.email or t.assignee.username} if t.assignee_id else None,
        "created_at": t.created_at, "updated_at": t.updated_at, "preview": _preview(t),
        "files": t.files.count(),
        # Transmise à l'équipe technique et pas encore réglée.
        "escalated": t.escalations.exclude(status="done").exists(),
    }


@api_view(["GET"])
def desk_tickets(request):
    """Boîte de réception. Filtres : status (ou « active »), category, urgent, mine, unassigned, q."""
    _, deny = desk_guard(request, "desk.view")
    if deny:
        return deny
    p = request.query_params
    qs = Ticket.objects.select_related("assignee")
    status = p.get("status") or "active"
    if status == "active":
        qs = qs.exclude(status="resolved")
    elif status in STATUSES:
        qs = qs.filter(status=status)
    if p.get("category") in DESK_CATEGORIES:
        qs = qs.filter(category=p["category"])
    product = (p.get("product") or "").strip()
    if product:
        qs = qs.filter(product=product)
    if p.get("urgent"):
        qs = qs.filter(urgent=True)
    if p.get("mine"):
        qs = qs.filter(assignee=request.user)
    if p.get("unassigned"):
        qs = qs.filter(assignee__isnull=True)
    if p.get("escalated"):
        qs = qs.filter(escalations__status__in=("open", "doing"))
    q = (p.get("q") or "").strip()
    if q:
        cond = Q(requester_email__icontains=q) | Q(subject__icontains=q) | Q(user__profile__phone__icontains=q) | Q(requester_name__icontains=q) | Q(requester_phone__icontains=q)
        if q.lstrip("#").isdigit():
            cond |= Q(pk=int(q.lstrip("#")))
        qs = qs.filter(cond)
    qs = qs.order_by("-urgent", F("last_from").desc(), "-updated_at") if status != "resolved" else qs.order_by("-updated_at")
    live = Ticket.objects.exclude(status="resolved")
    if product:
        live = live.filter(product=product)
    counts = {k: v for k, v in (Ticket.objects.filter(product=product) if product else Ticket.objects).values_list("status").annotate(n=Count("id"))}
    by_product = {k: v for k, v in Ticket.objects.exclude(status="resolved").values_list("product").annotate(n=Count("id"))}
    return Response({
        "tickets": [_team_ticket(t) for t in qs.distinct()[:200]],
        "counts": {**{k: counts.get(k, 0) for k in STATUSES}, "active": live.count(), "urgent": live.filter(urgent=True).count(),
                   "mine": live.filter(assignee=request.user).count(), "unassigned": live.filter(assignee__isnull=True).count(),
                   "escalated": live.filter(escalations__status__in=("open", "doing")).distinct().count()},
        "by_product": by_product,
    })


def _customer(t):
    u = t.user
    if not u:
        # Venue de la page contact ou d'un e-mail : pas de compte FinPilot, on montre ce que la personne a donné.
        mail = t.requester_email if "@" in (t.requester_email or "") else ""
        others = Ticket.objects.filter(requester_email=t.requester_email, user__isnull=True).exclude(pk=t.pk).order_by("-updated_at")[:5] if t.requester_email else []
        return {"guest": True, "email": mail, "name": t.requester_name or mail or t.requester_phone, "phone": t.requester_phone,
                "channel": t.channel, "tickets": [{"id": o.id, "subject": o.subject, "status": o.status, "updated_at": o.updated_at} for o in others]}
    prof = profile_of(u)
    sub = current_subscription(u)
    pays = MoneyTx.objects.filter(user=u).order_by("-created_at")[:5]
    others = Ticket.objects.filter(user=u).exclude(pk=t.pk).order_by("-updated_at")[:5]
    return {
        "id": u.id, "email": u.email or u.username, "name": (u.first_name or "").strip() or u.email or prof.phone or u.username, "phone": mask_phone(prof.phone), "country": prof.country_id or "",
        "since": u.date_joined, "last_login": u.last_login, "status": prof.status,
        "plan": sub.plan.name if sub else "Free", "plan_status": sub.status if sub else "", "until": sub.current_period_end if sub else None,
        "payments": [{"reference": m.reference, "amount": m.amount, "currency": m.currency, "status": m.status, "at": m.created_at, "kind": m.kind} for m in pays],
        "tickets": [{"id": o.id, "subject": o.subject, "status": o.status, "updated_at": o.updated_at} for o in others],
    }


def _team_detail(t):
    return {**_team_ticket(t), "messages": _messages(t, team=True), "customer": _customer(t),
            "first_response_at": t.first_response_at, "resolved_at": t.resolved_at,
            "escalations": [_esc(e) for e in t.escalations.select_related("created_by", "assignee", "resolved_by")]}


def _opened(request, t):
    """Demande ouverte par un agent : avec l'encadré de l'alerte d'urgence, s'il y en a une."""
    from .alerts import for_desk
    return {**_team_detail(t), "alert": for_desk(request, t) if t.category == "alerte" else None}


def _event(t, actor, text):
    TicketMessage.objects.create(ticket=t, author=actor, kind="event", internal=True, body=text[:300])


def _push(user, title, body):
    """Notification sur le téléphone (Web Push), en arrière-plan pour ne pas ralentir l'agent."""
    if not getattr(settings, "VAPID_PRIVATE_KEY", ""):
        return
    from .models import PushSubscription
    subs = list(PushSubscription.objects.filter(user=user))
    if not subs:
        return

    def run():
        try:
            from .management.commands.send_reminders import send_one
            for s in subs:
                if not send_one(s, {"title": title, "body": body, "tag": "miniyi-support", "url": "./#/aide"}):
                    s.delete()
        except Exception:
            pass
        finally:
            connection.close()
    threading.Thread(target=run, daemon=True).start()


@api_view(["GET", "PATCH", "POST"])
def desk_ticket(request, pk):
    member, deny = desk_guard(request, "desk.view" if request.method == "GET" else "desk.reply")
    if deny:
        return deny
    t = Ticket.objects.select_related("assignee", "user").filter(pk=pk).first()
    if not t:
        return _err("Demande introuvable.", 404)
    me = request.user
    if request.method == "PATCH":
        d = request.data
        before = {"status": t.status, "urgent": t.urgent, "assignee": t.assignee_id}
        events = []
        if "status" in d:
            new = str(d.get("status"))
            if new not in STATUSES:
                return _err("État inconnu.")
            if new != t.status:
                t.status = new
                t.resolved_at = timezone.now() if new == "resolved" else None
                events.append(f"État : {STATUSES[new]}")
        if "product" in d:
            code = str(d.get("product") or "")
            if not Product.objects.filter(code=code).exists():
                return _err("Produit inconnu.")
            if code != t.product:
                t.product = code
                events.append(f"Produit : {Product.objects.get(code=code).name}")
        if "urgent" in d:
            urgent = bool(d.get("urgent"))
            if urgent != t.urgent:
                t.urgent = urgent
                events.append("Marquée urgente" if urgent else "Urgence retirée")
        if "assignee" in d:
            target = d.get("assignee")
            if target in (None, "", 0):
                agent = None
            else:
                agent = User.objects.filter(pk=target).first()
                m = member_of(agent) if agent else None
                if not agent or not m or not has_perm(m, "desk.view"):
                    return _err("Cet agent n'existe pas.")
            if (agent and agent.pk != me.pk) or (agent is None and t.assignee_id and t.assignee_id != me.pk):
                if not has_perm(member, "desk.manage"):
                    return _err("Seul le responsable peut confier une demande à un autre agent.", 403)
            if (agent.pk if agent else None) != t.assignee_id:
                t.assignee = agent
                if agent and t.status == "open":
                    t.status = "progress"
                events.append(f"Confiée à {agent.email or agent.username}" if agent else "Plus d'agent assigné")
        if events:
            t.save()
            for e in events:
                _event(t, me, e)
            audit(request, "desk.update", "ticket", t.id, before=before, after={"status": t.status, "urgent": t.urgent, "assignee": t.assignee_id})
    if request.method == "POST":
        body = str(request.data.get("body") or "").strip()[:BODY_MAX]
        internal = str(request.data.get("internal") or "").lower() in ("1", "true", "yes", "on")
        incoming = _incoming(request)
        if not body and not incoming:
            return _err("Message vide.")
        try:
            ready = _check_files(t, incoming)
        except ValueError as exc:
            return _err(str(exc))
        has_voice = any(r["voice"] for r in ready)
        if not internal and not t.user_id and (ready or not body):
            return _err("Cette personne n'a pas l'application : réponds par écrit (le texte part par e-mail). Pour un vocal, passe par WhatsApp.")
        next_status = str(request.data.get("status") or "")
        with transaction.atomic():
            msg = TicketMessage.objects.create(ticket=t, author=me, sender="agent", internal=internal,
                                               kind="voice" if has_voice and not body else "file" if ready and not body else "text", body=body)
            _save_files(t, msg, ready, _duration(request))
            if not t.assignee_id:
                t.assignee = me
            if not internal:
                t.last_from = "agent"
                if not t.first_response_at:
                    t.first_response_at = timezone.now()
                # Par défaut, après une réponse on attend le client ; l'agent peut aussi la marquer résolue.
                t.status = next_status if next_status in STATUSES else "waiting"
                t.resolved_at = timezone.now() if t.status == "resolved" else None
            elif t.status == "open":
                t.status = "progress"
            t.save()
        audit(request, "desk.reply", "ticket", t.id, after={"internal": internal, "files": len(ready), "status": t.status})
        if not internal and t.user_id:
            from .alerts import is_live
            # Alerte en cours : la réponse reste dans l'application, sans faire sonner le téléphone d'une personne en danger.
            quiet = is_live(t)
            notify(t.user, "support_reply", {"subject": t.subject[:60]}, ("app",) if quiet else ("app", "email"))
            if not quiet:
                _push(t.user, "Réponse du service client", f"Nouvelle réponse à « {t.subject[:60]} ».")
        elif not internal:
            from .contact import email_reply
            _event(t, me, email_reply(t, body, me))
    t.refresh_from_db()
    return Response(_opened(request, t))


@api_view(["POST"])
def desk_escalate(request, pk):
    """L'agent transmet la demande à l'équipe technique / administration, avec un résumé écrit par lui."""
    _, deny = desk_guard(request, "desk.reply")
    if deny:
        return deny
    t = Ticket.objects.select_related("user").filter(pk=pk).first()
    if not t:
        return _err("Demande introuvable.", 404)
    kind = str(request.data.get("kind") or "")
    if kind not in ESC_KINDS:
        return _err("Choisis le type de problème.")
    summary = str(request.data.get("summary") or "").strip()[:2000]
    if len(summary) < 15:
        return _err("Décris le problème en une ou deux phrases (15 caractères minimum).")
    if t.escalations.exclude(status="done").exists():
        return _err("Cette demande est déjà chez l'équipe technique. Attends son retour.")
    me = request.user
    with transaction.atomic():
        e = Escalation.objects.create(ticket=t, user=t.user, created_by=me, kind=kind, summary=summary)
        _event(t, me, f"Transmise à l'équipe technique : {ESC_KINDS[kind]}")
        TicketMessage.objects.create(ticket=t, author=me, sender="agent", internal=True, body=f"Résumé transmis à l'équipe technique :\n{summary}")
        if not t.assignee_id:
            t.assignee = me
        if t.status in ("open", "resolved"):
            t.status, t.resolved_at = "progress", None
        t.save()
    audit(request, "desk.escalate", "ticket", t.id, after={"escalation": e.id, "kind": kind})
    t.refresh_from_db()
    return Response(_opened(request, t), status=201)


@api_view(["GET"])
def desk_team(request):
    _, deny = desk_guard(request, "desk.view")
    if deny:
        return deny
    out = []
    for m in AdminMembership.objects.select_related("role", "user").filter(active=True):
        if not has_perm(m, "desk.view"):
            continue
        open_n = Ticket.objects.filter(assignee=m.user).exclude(status="resolved").count()
        out.append({"id": m.user_id, "email": m.user.email or m.user.username, "name": _agent_name(m.user), "role_name": m.role.name, "open": open_n})
    return Response({"agents": out})


@api_view(["GET", "POST"])
def desk_quick(request):
    _, deny = desk_guard(request, "desk.view" if request.method == "GET" else "desk.manage")
    if deny:
        return deny
    if request.method == "POST":
        title = str(request.data.get("title") or "").strip()[:80]
        body = str(request.data.get("body") or "").strip()[:2000]
        if not title or not body:
            return _err("Donne un titre et un texte.")
        q = QuickReply.objects.create(title=title, body=body, created_by=request.user)
        audit(request, "desk.quick.create", "quick_reply", q.id)
    return Response({"replies": [{"id": q.id, "title": q.title, "body": q.body} for q in QuickReply.objects.order_by("title")]})


@api_view(["DELETE"])
def desk_quick_one(request, pk):
    _, deny = desk_guard(request, "desk.manage")
    if deny:
        return deny
    QuickReply.objects.filter(pk=pk).delete()
    audit(request, "desk.quick.delete", "quick_reply", pk)
    return Response({"ok": True})


# ------------------------------------------------------------------ chiffres pour l'administration (lecture seule)
@api_view(["GET"])
def pilot_desk_stats(request):
    from .platform_views import guard
    _, deny = guard(request, "dashboard.view")
    if deny:
        return deny
    now = timezone.now()
    live = Ticket.objects.exclude(status="resolved")
    month = Ticket.objects.filter(created_at__gte=now - timedelta(days=30), first_response_at__isnull=False)
    avg = month.annotate(wait=F("first_response_at") - F("created_at")).aggregate(a=Avg("wait"))["a"]
    return Response({
        "open": live.filter(status="open").count(), "progress": live.filter(status="progress").count(),
        "waiting": live.filter(status="waiting").count(), "urgent": live.filter(urgent=True).count(),
        "unassigned": live.filter(assignee__isnull=True).count(),
        "resolved_week": Ticket.objects.filter(resolved_at__gte=now - timedelta(days=7)).count(),
        "first_response_minutes": round(avg.total_seconds() / 60) if avg else None,
        "desk_url": settings.FINPILOT_DESK_URL,
    })
