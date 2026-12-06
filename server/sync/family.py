"""Formule Famille : 5 comptes au plus, budget commun chiffré. Le serveur ne lit aucun montant."""
import re

from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .identity import display, is_email, is_phone, normalize_login
from .platform_models import Family, FamilyEntry, FamilyMember, Plan, Subscription

MAX_PEOPLE = 5
MAX_ENTRIES = 5000
ID_RE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
PAYLOAD_RE = re.compile(r"^[A-Za-z0-9+/=\s]{1,20000}$")


def _logins(user) -> list[str]:
    """Identifiants sous lesquels la personne a pu être invitée."""
    return [x for x in {(user.email or "").lower(), user.username.lower()} if x]


def _err(msg, status=400):
    return Response({"detail": msg}, status=status)


def own_plan_has_family(user) -> bool:
    sub = Subscription.objects.select_related("plan").filter(user=user).exclude(status="cancelled").order_by("-id").first()
    return bool(sub and sub.status in ("active", "trialing", "grace") and "family" in (sub.plan.features or []))


def family_of(user):
    """La famille du compte : celle qu'il a créée, ou celle qu'il a rejointe."""
    fam = Family.objects.filter(owner=user).first()
    if fam:
        return fam, True
    m = FamilyMember.objects.select_related("family").filter(user=user, status="active").first()
    return (m.family, False) if m else (None, False)


def sponsor_plan(user):
    """Formule prêtée par la famille : celle du créateur, s'il a toujours la formule Famille."""
    m = FamilyMember.objects.select_related("family__owner").filter(user=user, status="active").first()
    if m and own_plan_has_family(m.family.owner):
        sub = Subscription.objects.select_related("plan").filter(user=m.family.owner).exclude(status="cancelled").order_by("-id").first()
        return sub.plan if sub else Plan.objects.filter(code="famille").first()
    return None


def _public(fam: Family, user, owner: bool):
    members = [{"email": display(fam.owner), "status": "active", "owner": True}]
    members += [{"email": m.email, "status": m.status, "owner": False} for m in fam.members.order_by("invited_at")]
    return {"id": fam.id, "name": fam.name, "owner": owner, "owner_email": display(fam.owner), "me": display(user),
            "members": members, "max": MAX_PEOPLE, "payload": fam.payload, "active": own_plan_has_family(fam.owner)}


@api_view(["GET", "POST", "PUT", "DELETE"])
def family(request):
    user = request.user
    fam, owner = family_of(user)
    if request.method == "GET":
        pending = FamilyMember.objects.select_related("family__owner").filter(email__in=_logins(user), status="pending")
        return Response({
            "family": _public(fam, user, owner) if fam else None,
            "can_create": own_plan_has_family(user) and not fam,
            "invites": [{"id": m.family_id, "name": m.family.name, "owner_email": display(m.family.owner)} for m in pending],
        })
    if request.method == "POST":
        if fam:
            return _err("Tu fais déjà partie d'une famille.", 409)
        if not own_plan_has_family(user):
            return _err("La gestion familiale est incluse dans la formule Famille.", 403)
        pk = str(request.data.get("id", ""))
        if not ID_RE.match(pk) or Family.objects.filter(pk=pk).exists():
            return _err("Identifiant invalide.")
        payload = str(request.data.get("payload", ""))
        if payload and not PAYLOAD_RE.match(payload):
            return _err("Données invalides.")
        fam = Family.objects.create(id=pk, owner=user, name=str(request.data.get("name", "") or "Ma famille")[:80], payload=payload)
        return Response(_public(fam, user, True), status=201)
    if not fam:
        return _err("Aucune famille.", 404)
    if request.method == "PUT":
        if not owner:
            return _err("Seul le créateur de la famille peut modifier ces réglages.", 403)
        if "name" in request.data:
            fam.name = str(request.data.get("name") or "Ma famille")[:80]
        if "payload" in request.data:
            payload = str(request.data.get("payload") or "")
            if payload and not PAYLOAD_RE.match(payload):
                return _err("Données invalides.")
            fam.payload = payload
        fam.save()
        return Response(_public(fam, user, True))
    # DELETE : le créateur dissout la famille, un membre la quitte.
    if owner:
        fam.delete()
    else:
        FamilyMember.objects.filter(family=fam, user=user).delete()
    return Response(status=204)


@api_view(["POST", "DELETE"])
def members(request):
    user = request.user
    fam, owner = family_of(user)
    if not fam or not owner:
        return _err("Seul le créateur de la famille gère les membres.", 403)
    email = normalize_login(str(request.data.get("email", "")))
    if not (is_email(email) or is_phone(email)):
        return _err("Numéro de téléphone ou adresse e-mail invalide.")
    if request.method == "DELETE":
        FamilyMember.objects.filter(family=fam, email__iexact=email).delete()
        return Response(status=204)
    if email in _logins(user):
        return _err("Tu fais déjà partie de ta famille.")
    if not own_plan_has_family(user):
        return _err("Ta formule Famille n'est plus active.", 403)
    if FamilyMember.objects.filter(family=fam, email__iexact=email).exists():
        return _err("Cette personne est déjà invitée.", 409)
    if fam.members.count() + 1 >= MAX_PEOPLE:
        return _err(f"La formule Famille compte {MAX_PEOPLE} personnes au plus.", 409)
    U = get_user_model()
    other = U.objects.filter(username=email).first() or U.objects.filter(email__iexact=email).first()
    if other and (Family.objects.filter(owner=other).exists() or FamilyMember.objects.filter(user=other, status="active").exists()):
        return _err("Cette personne fait déjà partie d'une autre famille.", 409)
    FamilyMember.objects.create(family=fam, email=email)
    return Response(_public(fam, user, True), status=201)


@api_view(["POST"])
def join(request):
    user = request.user
    pk = str(request.data.get("id", ""))
    m = FamilyMember.objects.select_related("family").filter(family_id=pk, email__in=_logins(user)).first()
    if not m:
        return _err("Aucune invitation pour ce compte. Demande au créateur de la famille d'ajouter ton adresse e-mail.", 404)
    cur, _ = family_of(user)
    if cur and cur.pk != pk:
        return _err("Tu fais déjà partie d'une autre famille.", 409)
    m.user, m.status, m.joined_at = user, "active", timezone.now()
    m.save()
    return Response(_public(m.family, user, False))


@api_view(["GET", "POST"])
def entries(request):
    user = request.user
    fam, _ = family_of(user)
    if not fam:
        return _err("Aucune famille.", 404)
    if request.method == "POST":
        if not own_plan_has_family(fam.owner):
            return _err("La formule Famille du créateur n'est plus active.", 403)
        payload = str(request.data.get("payload", ""))
        if not PAYLOAD_RE.match(payload):
            return _err("Données invalides.")
        if FamilyEntry.objects.filter(family=fam).count() >= MAX_ENTRIES:
            return _err("Le budget commun est plein. Supprime les anciennes lignes pour en ajouter.", 409)
        e = FamilyEntry.objects.create(family=fam, author=user, payload=payload)
        return Response({"id": e.id, "author": display(user), "payload": e.payload, "created_at": e.created_at}, status=201)
    rows = FamilyEntry.objects.select_related("author").filter(family=fam).order_by("-id")[:1000]
    return Response({"entries": [{"id": e.id, "author": display(e.author), "payload": e.payload, "created_at": e.created_at} for e in rows]})


@api_view(["DELETE"])
def entry(request, pk):
    user = request.user
    fam, owner = family_of(user)
    e = FamilyEntry.objects.filter(family=fam, pk=pk).first() if fam else None
    if not e:
        return _err("Introuvable.", 404)
    if e.author_id != user.id and not owner:
        return _err("Seul l'auteur ou le créateur de la famille peut supprimer cette ligne.", 403)
    e.delete()
    return Response(status=204)
