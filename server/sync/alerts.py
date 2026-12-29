"""Alerte d'urgence du mode Sortie : un seul appui prévient le contact de confiance et le service client MINIYI.

Règles :
- le contact a donné son accord avant (dans l'application, par e-mail, pour WhatsApp) et peut le retirer à tout moment ;
- la réponse dit ce qui est vraiment parti, canal par canal : jamais « envoyé » pour un envoi raté ;
- la position n'est vue que par la personne, son contact et l'équipe du service client. Elle n'est jamais écrite dans un
  message, un e-mail ou une notification (un lien l'ouvre) et elle est effacée après POSITION_DAYS jours ;
- « erreur » et « en sécurité » préviennent les mêmes personnes, sans effacer la demande du service client : quelqu'un
  peut être forcé d'appuyer.
"""
import logging
import math
import re
import secrets
import threading
from datetime import timedelta

from django.conf import settings
from django.core import signing
from django.core.cache import cache
from django.db import IntegrityError, connection, transaction
from django.http import HttpResponse
from django.utils import timezone
from django.utils.html import escape
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle

from . import whatsapp
from .identity import is_email, is_phone, new_phone_error, normalize_login
from .mailer import deliver, mail_enabled
from .models import EmergencyAlert, Notice, PushSubscription, TrustContact
from .platform_models import AdminMembership, Ticket, TicketMessage
from .platform_ops import audit, has_perm, mask_phone, profile_of

log = logging.getLogger(__name__)

POSITION_DAYS = 7
KEEP_DAYS = 90
REUSE = timedelta(minutes=60)  # un nouvel appui pendant une alerte en cours la relance au lieu d'en ouvrir une autre
AGAIN = timedelta(seconds=60)
FOLLOW = timedelta(hours=6)  # la position peut suivre la personne pendant ce temps
MAX_MAILS = 6  # par alerte
# Contre un compte qui appuie en boucle : une alerte n'est jamais refusée avant DAY_MAX, mais les suivantes vont dans la même
# demande et l'équipe n'est plus sonnée à chaque fois.
DAY_TICKETS = 5
DAY_MAILS = 20  # par personne : l'envoi d'e-mails (quota du jour) sert aussi aux codes de mot de passe
DAY_MAX = 60
INVITE_SALT = "finpilot.trust"
VIEW_SALT = "finpilot.alert"
BOARD = "alert"
SUBJECT = "Alerte d'urgence"


def _err(msg, status=400):
    return Response({"detail": msg}, status=status)


def _clean_name(raw) -> str:
    """Un prénom, rien d'autre : ce texte part par e-mail à quelqu'un, il ne doit pas pouvoir porter un lien ou une consigne."""
    s = "".join(c for c in str(raw or "") if c.isalpha() or c in " -'’")
    return re.sub(r"\s+", " ", s).strip(" -'’")[:40]


def _bg(fn, *args):
    """En arrière-plan : la réponse au téléphone n'attend ni l'e-mail ni WhatsApp."""
    def run():
        try:
            fn(*args)
        except Exception:
            log.exception("Alerte : envoi interrompu")
        finally:
            connection.close()
    threading.Thread(target=run, daemon=True).start()


# ------------------------------------------------------------------ contact de confiance
def _token(c, kind):
    return signing.dumps({"c": c.pk, "n": c.nonce, "k": kind}, salt=INVITE_SALT, compress=True)


def _from_token(token, kind, days):
    try:
        d = signing.loads(token, salt=INVITE_SALT, max_age=days * 86400)
        c = TrustContact.objects.select_related("owner").get(pk=d["c"], nonce=d["n"])
        return c if d["k"] == kind and c.owner.is_active else None
    except Exception:
        return None


def _mine(user):
    c = TrustContact.objects.select_related("app_user").filter(owner=user).first()
    if not c:
        return None
    who = c.app_user
    return {
        "my_name": c.my_name, "name": c.name, "phone": c.phone, "email": c.email, "invite": _token(c, "app"),
        "app": c.app_at if who else None, "email_ok": c.email_at, "whatsapp_ok": c.whatsapp_at,
        # Le compte qui a accepté, pour vérifier que c'est la bonne personne.
        "app_name": ((who.first_name or "").strip() or mask_phone(profile_of(who).phone) or "Compte FinPilot") if who else "",
        "app_push": bool(who and settings.VAPID_PRIVATE_KEY and PushSubscription.objects.filter(user=who).exists()),
    }


def _state(user):
    watching = TrustContact.objects.filter(app_user=user).order_by("created_at")
    return {"contact": _mine(user), "mail_ready": mail_enabled(), "whatsapp_ready": whatsapp.enabled(),
            "watching": [{"id": c.pk, "name": c.my_name, "whatsapp": bool(c.whatsapp_at), "since": c.app_at} for c in watching],
            "position_days": POSITION_DAYS}


def _cut(owner):
    """L'ancien contact ne voit plus les alertes de cette personne."""
    EmergencyAlert.objects.filter(owner=owner).update(app_user=None)


@api_view(["GET", "PUT", "DELETE"])
def trust(request):
    me = request.user
    if request.method == "GET":
        return Response(_state(me))
    old = TrustContact.objects.filter(owner=me).first()
    if request.method == "DELETE":
        if old:
            _cut(me)
            old.delete()
        return Response(_state(me))
    d = request.data
    my_name, name = _clean_name(d.get("my_name")), _clean_name(d.get("name"))
    if not name or not my_name:
        return _err("Écris ton prénom et celui de ton contact.")
    bad = new_phone_error(d.get("phone"))
    phone = normalize_login(d.get("phone") or "")
    if bad or not is_phone(phone):
        return _err(bad or "Ce numéro n'est pas valide. Exemple : 01 97 12 34 56.")
    if phone == profile_of(me).phone or phone == me.username:
        return _err("Choisis quelqu'un d'autre que toi.")
    email = str(d.get("email") or "").strip().lower()
    if email and (not is_email(email) or email == (me.email or "").lower()):
        return _err("Cette adresse e-mail n'est pas valide, ou c'est la tienne.")
    same_person = bool(old and old.phone == phone)
    new_mail = bool(email) and not (same_person and old.email == email)
    if not same_person or new_mail:
        # Chaque nouvelle personne reçoit une demande : quelques changements par jour suffisent.
        k = f"trust-change:{me.pk}"
        cache.add(k, 0, 86400)
        if cache.incr(k) > 6:
            return _err("Tu as changé de contact plusieurs fois aujourd'hui. Réessaie demain.", 429)
    with transaction.atomic():
        if same_person:
            c = old
            if c.email != email:
                c.email_at = None
            c.my_name, c.name, c.email = my_name, name, email
            c.save()
        else:
            if old:
                _cut(me)
                old.delete()
            c = TrustContact.objects.create(owner=me, my_name=my_name, name=name, phone=phone, email=email, nonce=secrets.token_hex(12))
    sent = None
    if new_mail and mail_enabled():
        try:
            deliver(email, f"{c.my_name} te choisit comme contact de confiance", (
                f"Bonjour {c.name},\n\n{c.my_name} utilise FinPilot et te choisit comme contact de confiance. "
                "Si un jour une urgence arrive, un seul appui t'enverra une alerte avec sa position.\n\n"
                f"Pour accepter ou refuser :\n{request.build_absolute_uri('/api/trust/mail/' + _token(c, 'email') + '/')}\n\n"
                "Sans ton accord, tu ne recevras aucune alerte. Si tu ne connais pas cette personne, ignore ce message."))
            sent = True
        except OSError:
            sent = False
    return Response({**_state(me), "mail_sent": sent})


@api_view(["GET", "POST"])
def invite(request, token):
    """Lien envoyé par la personne à son contact, ouvert dans le compte FinPilot du contact."""
    c = _from_token(token, "app", 30)
    if not c:
        return _err("Ce lien ne marche plus. Demande un nouveau lien.", 404)
    if c.owner_id == request.user.id:
        return _err("C'est ton propre lien : envoie-le à ton contact.", 400)
    if c.app_user_id and c.app_user_id != request.user.id:
        return _err("Ce lien a déjà servi. Demande un nouveau lien.", 409)
    if request.method == "POST":
        c.app_user = request.user
        c.app_at = c.app_at or timezone.now()
        c.whatsapp_at = (c.whatsapp_at or timezone.now()) if request.data.get("whatsapp") is True else None
        c.save(update_fields=["app_user", "app_at", "whatsapp_at"])
        Notice.objects.create(user=c.owner, board_id=BOARD, title="Contact de confiance",
                              body=f"{c.name} a accepté d'être ton contact de confiance.", path="/sortie")
    return Response({"from": c.my_name, "phone": mask_phone(c.phone), "accepted": bool(c.app_user_id), "whatsapp": bool(c.whatsapp_at)})


@api_view(["POST"])
def leave(request, pk):
    """Le contact ne veut plus recevoir les alertes de cette personne."""
    c = TrustContact.objects.select_related("owner").filter(pk=pk, app_user=request.user).first()
    if c:
        _cut(c.owner)
        c.app_user = c.app_at = c.whatsapp_at = c.email_at = None
        c.nonce = secrets.token_hex(12)
        c.save()
        Notice.objects.create(user=c.owner, board_id=BOARD, title="Contact de confiance",
                              body=f"{c.name} n'est plus ton contact de confiance. Choisis quelqu'un d'autre.", path="/sortie")
    return Response(_state(request.user))


# ------------------------------------------------------------------ pages ouvertes depuis un e-mail ou WhatsApp
class LinkThrottle(AnonRateThrottle):
    rate = "60/min"
    scope = "alertlink"


PAGE = """<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>FinPilot</title>
<style>body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#f1f5f9;font-family:system-ui,sans-serif;color:#0f172a}}main{{max-width:420px;box-sizing:border-box;width:100%;padding:24px}}h1{{font-size:24px;margin:0 0 8px}}p{{color:#334155;line-height:1.5;margin:0 0 16px}}a.b,button{{display:block;box-sizing:border-box;width:100%;margin:0 0 10px;padding:15px;border:0;border-radius:14px;background:#047857;color:#fff;font:700 16px system-ui,sans-serif;text-align:center;text-decoration:none;cursor:pointer}}a.r{{background:#be123c}}.g{{background:#e2e8f0;color:#0f172a}}label{{display:flex;gap:10px;margin:0 0 16px;line-height:1.4}}input{{width:20px;height:20px;flex:none}}</style></head>
<body><main>{body}</main></body></html>"""


def _page(body, status=200):
    res = HttpResponse(PAGE.format(body=body), status=status)
    res["Cache-Control"] = "no-store"
    res["Referrer-Policy"] = "no-referrer"
    res["X-Frame-Options"] = "DENY"
    res["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
    return res


@api_view(["GET", "POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([LinkThrottle])
def mail_consent(request, token):
    """Accord donné depuis l'e-mail. GET ne change rien : les messageries ouvrent les liens toutes seules."""
    c = _from_token(token, "email", 30)
    if not c or not c.email:
        return _page("<h1>Lien expiré</h1><p>Demande à la personne de t'envoyer une nouvelle demande depuis FinPilot.</p>", 404)
    who = escape(c.my_name)
    if request.method == "POST":
        if request.data.get("choice") == "yes":
            now = timezone.now()
            c.email_at = c.email_at or now
            if request.data.get("whatsapp"):
                c.whatsapp_at = c.whatsapp_at or now
            c.save(update_fields=["email_at", "whatsapp_at"])
            Notice.objects.create(user=c.owner, board_id=BOARD, title="Contact de confiance",
                                  body=f"{c.name} accepte de recevoir tes alertes par e-mail.", path="/sortie")
            return _page(f"<h1>Merci</h1><p>Si {who} a besoin d'aide, tu recevras une alerte. Garde cet e-mail : le même lien permet d'arrêter.</p>")
        c.email_at = c.whatsapp_at = None
        c.save(update_fields=["email_at", "whatsapp_at"])
        return _page(f"<h1>C'est noté</h1><p>Tu ne recevras pas d'alerte de {who} par e-mail.</p>")
    return _page(
        f"<h1>{who} te choisit comme contact de confiance</h1><p>En cas d'urgence, un seul appui t'enverra une alerte par e-mail avec sa position. "
        f"Tu peux refuser, ou arrêter plus tard avec ce même lien.</p><form method=\"post\"><label><input type=\"checkbox\" name=\"whatsapp\" value=\"1\"><span>J'accepte aussi de recevoir ces alertes de MINIYI TECHNOLOGIES (FinPilot) par WhatsApp, au {escape(mask_phone(c.phone))}, quand ce sera possible.</span></label>"
        "<button name=\"choice\" value=\"yes\">J'accepte</button><button class=\"g\" name=\"choice\" value=\"no\">Je refuse</button></form>")


def _view_token(a):
    return signing.dumps(a.pk, salt=VIEW_SALT, compress=True)


def _hour(dt):
    return timezone.localtime(dt, _tz()).strftime("%d/%m à %H:%M")


def _tz():
    from zoneinfo import ZoneInfo
    return ZoneInfo("Africa/Porto-Novo")


@api_view(["GET", "POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([LinkThrottle])
def public_view(request, token):
    """L'alerte, ouverte par le contact depuis l'e-mail ou WhatsApp, sans compte."""
    try:
        a = EmergencyAlert.objects.select_related("owner__trust_contact").get(pk=signing.loads(token, salt=VIEW_SALT, max_age=POSITION_DAYS * 86400))
        c = a.owner.trust_contact
        if not (c.email_at or c.whatsapp_at) or c.created_at > a.created_at:
            raise ValueError
    except Exception:
        return _page("<h1>Lien expiré</h1><p>Cette alerte n'est plus disponible.</p>", 404)
    if request.method == "POST":
        _mark_seen(a)
    who = escape(c.my_name)
    if a.status == "active":
        head = f"<h1>{who} demande de l'aide</h1><p>Alerte envoyée le {_hour(a.created_at)} (heure du Bénin). Appelle tout de suite. Si {who} ne répond pas, appelle la police (117 au Bénin).</p>"
    elif a.status == "mistake":
        head = f"<h1>{who} signale une erreur</h1><p>L'alerte du {_hour(a.created_at)} serait partie par erreur. Appelle pour vérifier que tout va bien.</p>"
    else:
        head = f"<h1>{who} dit être en sécurité</h1><p>Alerte du {_hour(a.created_at)}. Appelle pour vérifier que tout va bien.</p>"
    phone = _owner_phone(a.owner)
    call = f'<a class="b r" href="tel:{escape(phone)}">Appeler {who}</a>' if phone else ""
    if a.lat is not None:
        where = (f'<a class="b" rel="noreferrer" href="https://www.google.com/maps/search/?api=1&amp;query={a.lat:.6f},{a.lon:.6f}">Voir la position sur la carte</a>'
                 f"<p>Position relevée le {_hour(a.located_at)}{f', à {round(a.accuracy)} m près' if a.accuracy else ''}. Recharge cette page pour la dernière position.</p>")
    else:
        where = "<p>La position n'est pas disponible pour l'instant. Recharge cette page dans un moment.</p>"
    seen = f"<p>Vu le {_hour(a.seen_at)}.</p>" if a.seen_at else '<form method="post"><button class="g">J\'ai vu, je m\'en occupe</button></form>'
    return _page(head + call + where + seen)


# ------------------------------------------------------------------ alerte
def _owner_phone(user):
    phone = profile_of(user).phone or (user.username if is_phone(user.username) else "")
    return phone or ""


def _position(d):
    """Position valable, ou None. L'âge vient du téléphone : son horloge peut être fausse."""
    try:
        lat, lon = float(d.get("lat")), float(d.get("lon"))
        acc = float(d.get("accuracy") or 0)
        age = float(d.get("age") or 0)
    except (TypeError, ValueError):
        return None
    if not all(math.isfinite(x) for x in (lat, lon, acc, age)) or abs(lat) > 90 or abs(lon) > 180:
        return None
    return {"lat": round(lat, 6), "lon": round(lon, 6), "accuracy": min(max(acc, 0), 100000),
            "located_at": timezone.now() - timedelta(seconds=min(max(age, 0), 86400))}


def _place(a, d):
    pos = _position(d)
    if not pos or (a.located_at and pos["located_at"] < a.located_at):
        return False
    EmergencyAlert.objects.filter(pk=a.pk).update(**pos)
    return True


def _public(a, owner=True):
    base = {"id": a.pk, "status": a.status, "at": a.created_at, "closed_at": a.closed_at, "seen_at": a.seen_at, "active": a.status == "active",
            "position": {"lat": a.lat, "lon": a.lon, "accuracy": a.accuracy, "at": a.located_at} if a.lat is not None else None}
    if owner:
        base["channels"] = a.channels
        return base
    c = TrustContact.objects.filter(owner=a.owner).first()
    return {**base, "name": c.my_name if c else "", "phone": _owner_phone(a.owner)}


def _mark_seen(a):
    if not a.seen_at:
        a.seen_at = timezone.now()
        EmergencyAlert.objects.filter(pk=a.pk, seen_at__isnull=True).update(seen_at=a.seen_at)


WORDS = {
    "active": ("Alerte d'urgence", "{n} demande de l'aide. Ouvre pour voir sa position, et appelle."),
    "mistake": ("Alerte : une erreur ?", "{n} signale un appui par erreur. Appelle pour vérifier."),
    "safe": ("Fin de l'alerte", "{n} dit être en sécurité. Appelle pour vérifier."),
}


def _push(user, title, body, url, tag):
    """« sent » si au moins un téléphone a pu être joint par le service de notification, « none » s'il n'y en a pas."""
    if not settings.VAPID_PRIVATE_KEY:
        return "none"
    subs = list(PushSubscription.objects.filter(user=user))
    if not subs:
        return "none"
    import json
    from pywebpush import WebPushException, webpush
    ok = False
    for s in subs:
        try:
            webpush(subscription_info={"endpoint": s.endpoint, "keys": {"p256dh": s.p256dh, "auth": s.auth}},
                    data=json.dumps({"title": title, "body": body, "url": url, "tag": tag, "urgent": True}),
                    vapid_private_key=settings.VAPID_PRIVATE_KEY, vapid_claims={"sub": settings.VAPID_SUBJECT},
                    ttl=6 * 3600, headers={"Urgency": "high"}, timeout=10)
            ok = True
        except WebPushException as exc:
            if getattr(getattr(exc, "response", None), "status_code", None) in (404, 410):
                s.delete()
        except Exception:
            log.warning("Alerte : notification impossible")
    return "sent" if ok else "failed"


def _desk_people():
    return [m.user for m in AdminMembership.objects.filter(active=True, user__is_active=True).select_related("role", "user") if has_perm(m, "desk.view")]


def _plan_channels(a, c, email, wa):
    """Ce qui peut partir pour ce contact, au moment de l'appui."""
    ch = dict(a.channels or {})
    ch["app"] = {"state": "sent", "push": "sending"} if a.app_user_id else {"state": "off", "why": "no_contact" if not c else "not_accepted"}
    ch["email"] = {"state": "sending"} if email else {"state": "off", "why": "none" if not (c and c.email) else "not_accepted" if not c.email_at else "not_ready"}
    ch["whatsapp"] = {"state": "sending"} if wa else {"state": "off", "why": "not_ready" if not whatsapp.enabled() else "not_accepted"}
    return ch


def _announce(a, status):
    """Écrit tout de suite dans l'application, puis lance le reste en arrière-plan."""
    c = TrustContact.objects.filter(owner=a.owner).first()
    a.channels = {**_plan_channels(a, c, bool(c and c.email_at and mail_enabled()), bool(c and c.whatsapp_at and whatsapp.enabled())),
                  "desk": {"state": "sent" if a.ticket_id else "failed"}}
    a.notified_at, a.tries = timezone.now(), 0
    a.save(update_fields=["channels", "notified_at", "tries"])
    title, body = WORDS[status]
    if a.app_user_id:
        try:
            Notice.objects.create(user_id=a.app_user_id, board_id=BOARD, title=title, body=body.format(n=c.my_name if c else "Quelqu'un"), path=f"/alerte/{a.pk}")
        except Exception:
            log.exception("Alerte : avis dans l'application")
            a.channels["app"] = {"state": "failed"}
            a.save(update_fields=["channels"])
    _bg(run_sends, a.pk, True)


def run_sends(pk, desk=False):
    """Notifications, e-mail et WhatsApp encore « en cours » ou ratés. Chaque canal est indépendant des autres."""
    a = EmergencyAlert.objects.select_related("owner", "app_user").filter(pk=pk).first()
    if not a:
        return
    c = TrustContact.objects.filter(owner=a.owner).first()
    ch = {k: dict(v) for k, v in (a.channels or {}).items()}
    title, words = WORDS[a.status]
    who = c.my_name if c else "Quelqu'un"
    base = (settings.FINPILOT_API_URL or "").rstrip("/")

    def save():
        EmergencyAlert.objects.filter(pk=pk).update(channels=ch)

    EmergencyAlert.objects.filter(pk=pk).update(tries=a.tries + 1)
    if a.app_user_id and ch.get("app", {}).get("push") in ("sending", "failed"):
        ch["app"]["push"] = _push(a.app_user, title, words.format(n=who), f"./#/alerte/{a.pk}", f"alerte-{a.pk}")
        save()
    if ch.get("whatsapp", {}).get("state") in ("sending", "failed"):
        try:
            if not c or not c.whatsapp_at:
                raise OSError("accord retiré")
            whatsapp.send(c.phone, a.status != "active", [who] if a.status == "active" else [who, words.format(n=who)], _view_token(a))
            ch["whatsapp"] = {"state": "sent"}
        except OSError as exc:
            log.warning("Alerte %s : WhatsApp : %s", pk, exc)
            ch["whatsapp"] = {"state": "failed"}
        save()
    if ch.get("email", {}).get("state") in ("sending", "failed"):
        n = ch["email"].get("n", 0)
        try:
            if not c or not c.email_at or not base or not cache.add(f"alert-mail:{pk}:{a.presses}:{a.status}", 1, 30):
                raise OSError("envoi impossible")
            day = f"alert-mails:{a.owner_id}"
            cache.add(day, 0, 86400)
            if cache.incr(day) > DAY_MAILS:
                raise OSError("trop d'envois aujourd'hui")
            deliver(c.email, f"{title} : {who}", f"{words.format(n=who)}\n\nPosition et téléphone :\n{base}/api/alerts/v/{_view_token(a)}/\n\n"
                    f"Ce lien marche {POSITION_DAYS} jours. Au Bénin, la police répond au 117.\nMessage automatique de FinPilot, envoyé car tu as accepté d'être son contact de confiance.", "FinPilot Alerte")
            ch["email"] = {"state": "sent", "n": n + 1}
        except OSError as exc:
            log.warning("Alerte %s : e-mail : %s", pk, type(exc).__name__)
            ch["email"] = {"state": "failed", "n": n}
        save()
    today = EmergencyAlert.objects.filter(owner=a.owner, created_at__gte=timezone.now() - timedelta(days=1)).count()
    if desk and a.ticket_id and a.status == "active" and (today <= DAY_TICKETS or cache.add(f"alert-desk:{a.owner_id}", 1, 600)):
        for u in _desk_people():
            if u.pk == a.owner_id:
                continue
            Notice.objects.create(user=u, board_id=BOARD, title="Alerte d'urgence d'un client", body=f"Demande n° {a.ticket_id}. Ouvre le site du service client MINIYI.", path="/")
            _push(u, "Alerte d'urgence d'un client", f"Demande n° {a.ticket_id} : ouvre le service client MINIYI.", settings.FINPILOT_DESK_URL or "./", f"desk-alerte-{a.pk}")


def _note(ticket_id, user, body):
    """Un message par minute au plus : appuyer en boucle ne remplit pas la conversation."""
    if cache.add(f"alert-note:{ticket_id}", 1, 60):
        TicketMessage.objects.create(ticket_id=ticket_id, author=user, sender="user", kind="text", body=body)


def _ticket_for(a, user, c):
    body = "Alerte d'urgence envoyée depuis le mode Sortie. La position et les numéros sont dans l'encadré rouge."
    now = timezone.now()
    recent = Ticket.objects.filter(user=user, category="alerte", created_at__gte=now - timedelta(days=1)).order_by("-created_at")
    if recent.count() >= DAY_TICKETS:
        t = recent.first()
        Ticket.objects.filter(pk=t.pk).update(urgent=True, last_from="user", status="progress" if t.assignee_id else "open", resolved_at=None, updated_at=now)
        _note(t.pk, user, "Encore une alerte de cette personne. " + body)
        return t
    t = Ticket.objects.create(user=user, requester_email=user.email or user.username, category="alerte", subject=f"{SUBJECT} : {c.my_name if c else (user.first_name or 'client FinPilot')}",
                              urgent=True, priority="high", channel="app", last_from="user", user_seen_at=timezone.now())
    TicketMessage.objects.create(ticket=t, author=user, sender="user", kind="text", body=body)
    return t


@api_view(["POST"])
@throttle_classes([])
def alerts(request):
    """L'appui. Rejouable avec la même clé : le téléphone réessaie jusqu'à avoir une réponse."""
    me = request.user
    key = str(request.data.get("key") or "")
    if not re.fullmatch(r"[A-Za-z0-9-]{8,64}", key):
        return _err("Alerte invalide.")
    now = timezone.now()
    a = EmergencyAlert.objects.filter(owner=me, key=key).first()
    if a:
        _place(a, request.data)
        a.refresh_from_db()
        return Response(_public(a))
    a = EmergencyAlert.objects.filter(owner=me, status="active", created_at__gte=now - REUSE).order_by("-created_at").first()
    if a:
        _place(a, request.data)
        a.refresh_from_db()
        a.presses += 1
        a.save(update_fields=["presses"])
        if a.ticket_id:
            _note(a.ticket_id, me, "Nouvel appui sur le bouton d'alerte.")
            Ticket.objects.filter(pk=a.ticket_id).update(urgent=True, last_from="user", status="open", resolved_at=None, updated_at=now)
        if not a.notified_at or now - a.notified_at >= AGAIN and a.presses <= MAX_MAILS:
            _announce(a, "active")
        return Response(_public(a))
    if EmergencyAlert.objects.filter(owner=me, created_at__gte=now - timedelta(days=1)).count() >= DAY_MAX:
        # 400 et non 429 : le téléphone réessaierait sans fin au lieu d'afficher les boutons d'appel.
        return _err("Trop d'alertes aujourd'hui. Appelle ton contact ou la police (117 au Bénin).")
    c = TrustContact.objects.filter(owner=me).first()
    try:
        with transaction.atomic():
            a = EmergencyAlert.objects.create(owner=me, key=key, app_user=c.app_user if c else None, **(_position(request.data) or {}))
    except IntegrityError:  # deux essais arrivés en même temps
        return Response(_public(EmergencyAlert.objects.get(owner=me, key=key)))
    try:
        with transaction.atomic():
            a.ticket = _ticket_for(a, me, c)
            a.save(update_fields=["ticket"])
    except Exception:  # le contact doit être prévenu même si la demande n'a pas pu s'ouvrir
        log.exception("Alerte : demande au service client")
        a.ticket = None
    _announce(a, "active")
    audit(request, "alert.new", "alert", a.pk)
    return Response(_public(a), status=201)


@api_view(["GET"])
def alert(request, pk):
    a = EmergencyAlert.objects.select_related("owner").filter(pk=pk).first()
    if a and a.owner_id == request.user.id:
        return Response(_public(a))
    if a and a.app_user_id == request.user.id:
        _mark_seen(a)
        return Response(_public(a, owner=False))
    return _err("Alerte introuvable.", 404)


@api_view(["POST"])
def alert_position(request, pk):
    a = EmergencyAlert.objects.filter(pk=pk, owner=request.user).first()
    if not a:
        return _err("Alerte introuvable.", 404)
    if a.status == "active" and a.created_at >= timezone.now() - FOLLOW:
        _place(a, request.data)
        a.refresh_from_db()
    return Response(_public(a))


@api_view(["POST"])
def alert_close(request, pk):
    """« C'était une erreur » ou « Je suis en sécurité » : tout le monde est prévenu, le service client vérifie quand même."""
    how = request.data.get("how")
    if how not in ("mistake", "safe"):
        return _err("Choix inconnu.")
    a = EmergencyAlert.objects.filter(pk=pk, owner=request.user).first()
    if not a:
        return _err("Alerte introuvable.", 404)
    return Response(_close(request, a, how))


@api_view(["POST"])
def alert_cancel(request):
    """Annulation d'un appui resté sans réponse : le téléphone ne sait pas si l'alerte est arrivée."""
    how = request.data.get("how")
    if how not in ("mistake", "safe"):
        return _err("Choix inconnu.")
    a = EmergencyAlert.objects.filter(owner=request.user, key=str(request.data.get("key") or "")[:64]).first()
    return Response(_close(request, a, how) if a else {"status": "none"})


def _close(request, a, how):
    if EmergencyAlert.objects.filter(pk=a.pk, status="active").update(status=how, closed_at=timezone.now()):
        a.refresh_from_db()
        if a.ticket_id:
            TicketMessage.objects.create(ticket_id=a.ticket_id, author=request.user, sender="user", kind="text",
                                         body="Le client signale un appui par erreur. Appelle pour vérifier." if how == "mistake" else "Le client dit être en sécurité. Appelle pour vérifier.")
            Ticket.objects.filter(pk=a.ticket_id).update(last_from="user", updated_at=timezone.now())
        _announce(a, how)
        audit(request, "alert.close", "alert", a.pk, after={"how": how})
    a.refresh_from_db()
    return _public(a)


# ------------------------------------------------------------------ service client et ménage
def for_desk(request, t):
    """Encadré de l'alerte dans la demande : réservé à l'équipe, chaque agent qui voit la position est noté."""
    a = t.alerts.select_related("owner", "app_user").order_by("-created_at").first()
    if not a:
        return None
    c = TrustContact.objects.filter(owner=a.owner).first()
    if a.lat is not None and cache.add(f"alert-view:{a.pk}:{request.user.pk}", 1, 3600):
        audit(request, "alert.view", "alert", a.pk)
    return {**_public(a), "phone": _owner_phone(a.owner), "contact": {"name": c.name, "phone": c.phone} if c else None, "presses": a.presses}


def is_live(t) -> bool:
    return t.category == "alerte" and t.alerts.filter(status="active").exists()


def retry_and_purge():
    """Travail régulier : relance ce qui n'est pas parti (serveur redémarré, e-mail refusé) et efface les vieilles positions."""
    now = timezone.now()
    for a in EmergencyAlert.objects.filter(notified_at__gte=now - timedelta(minutes=45), notified_at__lte=now - timedelta(seconds=90), tries__lt=4):
        ch = a.channels or {}
        waiting = [ch.get("email", {}).get("state"), ch.get("whatsapp", {}).get("state"), ch.get("app", {}).get("push")]
        if any(s in ("sending", "failed") for s in waiting):
            run_sends(a.pk)
    EmergencyAlert.objects.filter(created_at__lt=now - timedelta(days=POSITION_DAYS), lat__isnull=False).update(lat=None, lon=None, accuracy=None, located_at=None)
    EmergencyAlert.objects.filter(created_at__lt=now - timedelta(days=KEEP_DAYS)).delete()
