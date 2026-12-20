"""Demandes transmises par le service client à l'équipe technique / administration (portail admin).

Circuit : l'agent résume le problème dans le service client → l'équipe le prend (« Je m'en occupe ») →
elle écrit un compte rendu (« Réglé ») → le compte rendu arrive dans la conversation du service client,
qui remonte en tête de liste pour que l'agent prévienne le client. L'équipe admin ne lit pas la conversation."""
from django.db import transaction
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .desk import ESC_KINDS, ESC_STATUS
from .identity import display
from .platform_models import Escalation, TicketMessage
from .platform_ops import audit, mask_phone, profile_of
from .platform_views import _err, guard


def _row(e):
    u = e.user
    prof = profile_of(u) if u else None
    return {
        "id": e.id, "kind": e.kind, "kind_label": ESC_KINDS.get(e.kind, e.kind), "summary": e.summary,
        "status": e.status, "status_label": ESC_STATUS.get(e.status, e.status), "resolution": e.resolution,
        "created_at": e.created_at, "resolved_at": e.resolved_at, "ticket": e.ticket_id,
        "by": (e.created_by.email or e.created_by.username) if e.created_by_id else "",
        "assignee": (e.assignee.email or e.assignee.username) if e.assignee_id else "",
        "resolved_by": (e.resolved_by.email or e.resolved_by.username) if e.resolved_by_id else "",
        "customer": {"id": u.id, "name": display(u), "phone": mask_phone(prof.phone) if prof else "", "status": prof.status if prof else ""} if u else None,
    }


@api_view(["GET"])
def pilot_escalations(request):
    _, deny = guard(request, "escalations.manage")
    if deny:
        return deny
    status = request.query_params.get("status") or "live"
    qs = Escalation.objects.select_related("ticket", "user", "created_by", "assignee", "resolved_by")
    qs = qs.exclude(status="done") if status == "live" else qs.filter(status=status) if status in ESC_STATUS else qs
    counts = {"open": Escalation.objects.filter(status="open").count(), "doing": Escalation.objects.filter(status="doing").count()}
    return Response({"escalations": [_row(e) for e in qs[:200]], "counts": counts})


@api_view(["PATCH"])
def pilot_escalation(request, pk):
    _, deny = guard(request, "escalations.manage")
    if deny:
        return deny
    e = Escalation.objects.select_related("ticket").filter(pk=pk).first()
    if not e:
        return _err("Introuvable.", 404)
    action = str(request.data.get("action") or "")
    me = request.user
    t = e.ticket
    who = me.email or me.username
    if action == "take":
        if e.status == "done":
            return _err("Déjà réglée.")
        e.status, e.assignee = "doing", me
        e.save()
        TicketMessage.objects.create(ticket=t, author=me, kind="event", internal=True, body=f"L'équipe technique s'en occupe ({who})"[:300])
    elif action == "done":
        text = str(request.data.get("resolution") or "").strip()[:2000]
        if len(text) < 10:
            return _err("Écris ce qui a été fait (10 caractères minimum) : le service client le transmettra au client.")
        if e.status == "done":
            return _err("Déjà réglée.")
        with transaction.atomic():
            e.status, e.resolution, e.resolved_by, e.resolved_at = "done", text, me, timezone.now()
            if not e.assignee_id:
                e.assignee = me
            e.save()
            TicketMessage.objects.create(ticket=t, author=me, kind="event", internal=True, body="Réglée par l'équipe technique : à toi de prévenir le client")
            TicketMessage.objects.create(ticket=t, author=me, sender="agent", internal=True, body=f"Compte rendu de l'équipe technique :\n{text}")
            # La demande remonte en tête de la boîte du service client (comme un nouveau message du client).
            t.last_from = "user"
            if t.status != "progress":
                t.status, t.resolved_at = "progress", None
            t.save()
    else:
        return _err("Action inconnue.")
    audit(request, f"escalation.{action}", "escalation", e.id, after={"status": e.status})
    e.refresh_from_db()
    return Response(_row(e))
