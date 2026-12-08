"""Formule Famille : 5 comptes au plus, budget commun chiffré.
Le serveur ne lit que le montant des dépenses de la maison, pour appliquer le plafond de chacun, par jour, semaine ou mois (choix de Beto, 6 et 7 déc 2026)."""
import re
from datetime import datetime, time, timedelta, timezone as dt_timezone

from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .identity import display, is_email, is_phone, normalize_login
from .platform_models import Family, FamilyEntry, FamilyMember, Plan, PotSpend, Subscription

MAX_PEOPLE = 5
MAX_ENTRIES = 5000
ID_RE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
PAYLOAD_RE = re.compile(r"^[A-Za-z0-9+/=\s]{1,20000}$")
KINDS = ("depense", "apport", "confirm")
MAX_SPEND = 100_000_000_00
# Le jour du plafond suit l'heure du Bénin (UTC+1, sans heure d'été), comme l'app.
DAY_TZ = dt_timezone(timedelta(hours=1))
SUSPENDED = "La famille est en pause : aucun paiement ni dépense pour le moment. Un parent peut la relancer dans la page Famille."


def day_start(now=None):
    local = (now or timezone.now()).astimezone(DAY_TZ)
    return datetime.combine(local.date(), time.min, tzinfo=DAY_TZ)


PERIODS = ("day", "week", "month")
PERIOD_WORDS = {"day": "du jour", "week": "de la semaine", "month": "du mois"}
PERIOD_AGAIN = {"day": "demain", "week": "lundi", "month": "le 1er du mois"}


def period_of(fam, user) -> str:
    p = (fam.limit_periods or {}).get(display(user), "day")
    return p if p in PERIODS else "day"


def period_start(period: str, now=None):
    """Début du jour, de la semaine (lundi) ou du mois en cours, à l'heure du Bénin."""
    start = day_start(now)
    if period == "week":
        return start - timedelta(days=start.weekday())
    if period == "month":
        return start.replace(day=1)
    return start


def spent_since(fam, user, since) -> int:
    noted = FamilyEntry.objects.filter(family=fam, author=user, kind="depense", created_at__gte=since).aggregate(t=Sum("spend"))["t"] or 0
    paid = PotSpend.objects.filter(family=fam, author=user, status__in=("awaiting", "sending", "sent"), created_at__gte=since).aggregate(t=Sum("amount"))["t"] or 0
    return noted + paid


def spent_today(fam, user) -> int:
    """Dépenses de la maison notées pendant la période du plafond (jour, semaine ou mois), plus paiements depuis la cagnotte.
    Le nom est resté celui d'avant le choix de la période."""
    return spent_since(fam, user, period_start(period_of(fam, user)))


def limit_error(fam, user, limit: int, left: int, what: str = "dépense"):
    """Refus d'une dépense qui dépasse le plafond (code daily_limit gardé pour les anciennes versions de l'app)."""
    p = period_of(fam, user)
    msg = f"Plafond {PERIOD_WORDS[p]} atteint. Tu pourras de nouveau dépenser {PERIOD_AGAIN[p]}." if left <= 0 else f"Cette {what} dépasse ton plafond {PERIOD_WORDS[p]}."
    return Response({"detail": msg, "code": "daily_limit", "left": max(0, left), "limit": limit, "period": p}, status=409)


def _logins(user) -> list[str]:
    """Identifiants sous lesquels la personne a pu être invitée."""
    return [x for x in {(user.email or "").lower(), user.username.lower()} if x]


def benin_number(v) -> str:
    """Numéro Mobile Money du Bénin au format +22901XXXXXXXX, ou "" s'il est invalide."""
    n = normalize_login(str(v or ""))
    return n if is_phone(n) and n.startswith("+229") and len(n) == 14 else ""


def _err(msg, status=400):
    return Response({"detail": msg}, status=status)


def own_plan_has_family(user) -> bool:
    sub = Subscription.objects.select_related("plan").filter(user=user).exclude(status="cancelled").order_by("-id").first()
    return bool(sub and sub.status in ("active", "trialing", "grace") and "family" in (sub.plan.features or []))


# Familles qu'un compte peut rejoindre comme membre (créées par d'autres).
MAX_JOINED = 5


def families_of(user):
    """Toutes les familles du compte : celles qu'il a créées d'abord, puis celles qu'il a rejointes."""
    owned = [(f, True) for f in Family.objects.filter(owner=user).order_by("created_at")]
    joined = [(m.family, False) for m in FamilyMember.objects.select_related("family").filter(user=user, status="active").order_by("joined_at")
              if m.family.owner_id != user.id]
    return owned + joined


def family_of(user):
    """La famille affichée en ce moment : celle choisie (« Changer de famille »), sinon la première."""
    fams = families_of(user)
    if not fams:
        return None, False
    from .platform_models import Profile
    want = Profile.objects.filter(user=user).values_list("active_family", flat=True).first()
    for f, owner in fams:
        if f.pk == want:
            return f, owner
    return fams[0]


def set_active(user, fid: str):
    from .platform_models import Profile
    p, _ = Profile.objects.get_or_create(user=user)
    if p.active_family != fid:
        p.active_family = fid
        p.save(update_fields=["active_family"])


def max_families(user) -> int:
    """Familles que ce compte peut créer : 1 avec Famille, 3 avec Groupes."""
    if not own_plan_has_family(user):
        return 0
    sub = Subscription.objects.select_related("plan").filter(user=user).exclude(status="cancelled").order_by("-id").first()
    return int((sub.plan.limits or {}).get("families", 1) or 1)


def sponsor_plan(user):
    """Formule prêtée par une famille dont on est membre : la meilleure, si son créateur a toujours une formule avec familles."""
    best = None
    for m in FamilyMember.objects.select_related("family__owner").filter(user=user, status="active"):
        if not own_plan_has_family(m.family.owner):
            continue
        sub = Subscription.objects.select_related("plan").filter(user=m.family.owner).exclude(status="cancelled").order_by("-id").first()
        plan = sub.plan if sub else Plan.objects.filter(code="famille").first()
        if plan and (best is None or plan.sort > best.sort):
            best = plan
    return best


def _public(fam: Family, user, owner: bool):
    members = [{"email": display(fam.owner), "status": "active", "owner": True}]
    members += [{"email": m.email, "status": m.status, "owner": False} for m in fam.members.order_by("invited_at")]
    return {"id": fam.id, "name": fam.name, "owner": owner, "owner_email": display(fam.owner), "me": display(user),
            "members": members, "max": people_max(fam), "payload": fam.payload, "active": own_plan_has_family(fam.owner),
            "limits": fam.limits or {}, "limit_periods": fam.limit_periods or {}, "spent_today": spent_today(fam, user),
            "managers": fam.managers or [], "limit_managers": fam.limit_managers or [], "currency": fam.currency, "names": fam.names or {}, "can_set_limits": can_set_limits(fam, user),
            "suspended": {"at": fam.suspended_at, "by": fam.suspended_by} if fam.suspended_at else None}


def people_max(fam) -> int:
    """5 personnes, plus les places ajoutées à la formule Famille du créateur."""
    from .platform_ops import FAMILY_BASE, family_extra
    sub = Subscription.objects.select_related("plan").filter(user=fam.owner).exclude(status="cancelled").order_by("-id").first()
    return FAMILY_BASE + family_extra(sub)


def can_set_limits(fam, user) -> bool:
    """Le créateur, ou un parent à qui il a donné ce droit (et qui gère toujours avec lui)."""
    me = display(user)
    return fam.owner_id == user.id or (me in (fam.managers or []) and me in (fam.limit_managers or []))


@api_view(["GET", "POST", "PUT", "DELETE"])
def family(request):
    user = request.user
    fam, owner = family_of(user)
    if request.method == "GET":
        pending = FamilyMember.objects.select_related("family__owner").filter(email__in=_logins(user), status="pending")
        fams = families_of(user)
        owned = sum(1 for _, o in fams if o)
        return Response({
            "family": _public(fam, user, owner) if fam else None,
            "families": [{"id": f.id, "name": f.name, "owner": o, "owner_email": display(f.owner)} for f, o in fams],
            "max_families": max_families(user),
            "can_create": owned < max_families(user),
            "invites": [{"id": m.family_id, "name": m.family.name, "owner_email": display(m.family.owner)} for m in pending],
        })
    if request.method == "POST":
        if not own_plan_has_family(user):
            return _err("La gestion familiale est incluse dans la formule Famille.", 403)
        top = max_families(user)
        if Family.objects.filter(owner=user).count() >= top:
            return _err("Tu as déjà ta famille. Pour en créer d'autres (maison des parents, association…), passe à la formule Groupes." if top == 1
                        else f"Ta formule permet {top} familles ou groupes.", 409)
        pk = str(request.data.get("id", ""))
        if not ID_RE.match(pk) or Family.objects.filter(pk=pk).exists():
            return _err("Identifiant invalide.")
        payload = str(request.data.get("payload", ""))
        if payload and not PAYLOAD_RE.match(payload):
            return _err("Données invalides.")
        fam = Family.objects.create(id=pk, owner=user, name=str(request.data.get("name", "") or "Ma famille")[:80], payload=payload,
                                     currency=str(request.data.get("currency", "") or "").upper()[:3] if re.fullmatch(r"[A-Za-z]{3}", str(request.data.get("currency", "") or "")) else "")
        set_active(user, fam.pk)
        return Response(_public(fam, user, True), status=201)
    if not fam:
        return _err("Aucune famille.", 404)
    if request.method == "PUT":
        from .hold import guarded_change, hold_message, hold_until, snapshot
        before = snapshot(fam)
        pot_keys = {"blocked", "approve_above", "wallets", "vendors", "vendors_only"}
        manager = display(user) in (fam.managers or [])
        limit_keys = {"limits", "limit_periods"} if can_set_limits(fam, user) else set()
        if not owner and not (manager and set(request.data.keys()) <= pot_keys | limit_keys):
            return _err("Seul le créateur de la famille peut modifier ces réglages.", 403)
        allowed = {display(fam.owner)} | {m.email for m in fam.members.all()}
        if not owner and limit_keys:
            # Un parent avec ce droit règle les plafonds des autres, jamais le sien ni celui du créateur.
            fixed = {display(fam.owner), display(user)}
            for field, current in (("limits", fam.limits or {}), ("limit_periods", fam.limit_periods or {})):
                raw = request.data.get(field)
                same = lambda v: None if v in (None, 0, "", "day") else v  # noqa: E731  (0 = pas de plafond, "day" = par défaut)
                if isinstance(raw, dict) and any(same(raw.get(k)) != same(current.get(k)) for k in fixed):
                    return _err("Tu ne peux pas changer ton propre plafond ni celui du créateur de la famille.", 403)
        if "currency" in request.data:
            cur = str(request.data.get("currency") or "").upper()
            if not re.fullmatch(r"[A-Z]{3}", cur):
                return _err("Devise invalide.")
            fam.currency = cur
        if "limit_managers" in request.data:
            if not owner:
                return _err("Seul le créateur de la famille donne ce droit.", 403)
            raw = request.data.get("limit_managers") or []
            if not isinstance(raw, list) or any(not isinstance(k, str) or k not in allowed or k == display(fam.owner) for k in raw):
                return _err("Membre inconnu.")
            fam.limit_managers = sorted(set(raw))
        if "managers" in request.data:
            raw = request.data.get("managers") or []
            if not isinstance(raw, list) or any(not isinstance(k, str) or k not in allowed or k == display(fam.owner) for k in raw):
                return _err("Seul un membre de la famille peut gérer la cagnotte.")
            fam.managers = sorted(set(raw))
        if "blocked" in request.data:
            raw = request.data.get("blocked") or []
            if not isinstance(raw, list) or any(not isinstance(k, str) or k not in allowed or k == display(fam.owner) for k in raw):
                return _err("Membre inconnu.")
            if not owner and any(k in (fam.managers or []) for k in raw):
                return _err("Seul le créateur peut bloquer un parent.", 403)
            fam.blocked = sorted(set(raw))
        if "wallets" in request.data:
            raw = request.data.get("wallets") or {}
            if not isinstance(raw, dict):
                return _err("Numéros invalides.")
            wallets = {}
            for k, v in raw.items():
                if k not in allowed:
                    return _err("Ce numéro ne concerne pas un membre de la famille.")
                n = benin_number(v)
                if v and not n:
                    return _err("Numéro Mobile Money invalide. Donne un numéro du Bénin à 10 chiffres (01…).")
                if n:
                    wallets[k] = n
            fam.wallets = wallets
        if "vendors" in request.data:
            raw = request.data.get("vendors") or []
            if not isinstance(raw, list) or len(raw) > 50:
                return _err("Liste de vendeurs invalide.")
            vendors, seen = [], set()
            for v in raw:
                n = benin_number(v.get("phone") if isinstance(v, dict) else "")
                if not n:
                    return _err("Numéro de vendeur invalide. Donne un numéro du Bénin à 10 chiffres (01…).")
                if n not in seen:
                    seen.add(n)
                    vendors.append({"phone": n, "name": str(v.get("name") or "")[:60]})
            fam.vendors = vendors
        if "vendors_only" in request.data:
            fam.vendors_only = bool(request.data.get("vendors_only"))
        if "approve_above" in request.data:
            v = request.data.get("approve_above")
            if isinstance(v, bool) or not isinstance(v, int) or v < 0 or v > MAX_SPEND:
                return _err("Montant invalide.")
            fam.approve_above = v
        if "name" in request.data:
            fam.name = str(request.data.get("name") or "Ma famille")[:80]
        if "payload" in request.data:
            payload = str(request.data.get("payload") or "")
            if payload and not PAYLOAD_RE.match(payload):
                return _err("Données invalides.")
            fam.payload = payload
        if "limits" in request.data:
            raw = request.data.get("limits") or {}
            if not isinstance(raw, dict):
                return _err("Plafonds invalides.")
            limits = {}
            for k, v in raw.items():
                if k not in allowed:
                    return _err("Ce plafond ne concerne pas un membre de la famille.")
                if isinstance(v, bool) or not isinstance(v, int) or v < 0 or v > MAX_SPEND:
                    return _err("Montant de plafond invalide.")
                if v:
                    limits[k] = v
            fam.limits = limits
        if "limit_periods" in request.data:
            raw = request.data.get("limit_periods") or {}
            if not isinstance(raw, dict) or any(k not in allowed or v not in PERIODS for k, v in raw.items()):
                return _err("Période de plafond invalide : jour, semaine ou mois.")
            fam.limit_periods = {k: v for k, v in raw.items() if v != "day"}
        if "managers" in request.data:
            fam.limit_managers = [k for k in (fam.limit_managers or []) if k in fam.managers]
        held = hold_until(user)
        if held and guarded_change(before, fam):
            # Compte en pause : il peut bloquer quelqu'un, mais pas changer les numéros, les plafonds ni débloquer.
            return _err(hold_message(held), 423)
        fam.save()
        return Response(_public(fam, user, owner))
    # DELETE : le créateur dissout la famille, un membre la quitte.
    if owner:
        from .pot import any_money
        if any_money(fam):
            return _err("Il reste de l'argent dans la cagnotte. Dépensez-le avant de supprimer la famille.", 409)
        fam.delete()
    else:
        FamilyMember.objects.filter(family=fam, user=user).delete()
    set_active(user, "")
    return Response(status=204)


@api_view(["POST"])
def switch(request):
    """Changer de famille affichée (compte avec plusieurs familles)."""
    user = request.user
    pk = str(request.data.get("id", ""))
    for f, owner in families_of(user):
        if f.pk == pk:
            set_active(user, pk)
            return Response(_public(f, user, owner))
    return _err("Famille introuvable.", 404)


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
        fam.managers = [k for k in (fam.managers or []) if k.lower() != email]
        fam.blocked = [k for k in (fam.blocked or []) if k.lower() != email]
        fam.limit_managers = [k for k in (fam.limit_managers or []) if k.lower() != email]
        fam.names = {k: v for k, v in (fam.names or {}).items() if k.lower() != email}
        fam.save(update_fields=["managers", "blocked", "limit_managers", "names"])
        return Response(status=204)
    if email in _logins(user):
        return _err("Tu fais déjà partie de ta famille.")
    if not own_plan_has_family(user):
        return _err("Ta formule Famille n'est plus active.", 403)
    if FamilyMember.objects.filter(family=fam, email__iexact=email).exists():
        return _err("Cette personne est déjà invitée.", 409)
    top = people_max(fam)
    if fam.members.count() + 1 >= top:
        return Response({"detail": f"Ta famille est complète ({top} personnes). Ajoute des places dans « Ma formule » : 50 F par mois par personne.", "code": "full"}, status=409)
    U = get_user_model()
    other = U.objects.filter(username=email).first() or U.objects.filter(email__iexact=email).first()
    if other and FamilyMember.objects.filter(user=other, status="active").count() >= MAX_JOINED:
        return _err(f"Cette personne fait déjà partie de {MAX_JOINED} familles.", 409)
    FamilyMember.objects.create(family=fam, email=email)
    return Response(_public(fam, user, True), status=201)


@api_view(["PUT"])
def my_name(request):
    """Chaque membre donne son prénom à la famille, chiffré avec la clé de la famille (le serveur ne le lit pas)."""
    user = request.user
    fam, owner = family_of(user)
    if not fam:
        return _err("Tu ne fais partie d'aucune famille.", 404)
    sealed = str(request.data.get("name", ""))
    if len(sealed) > 600:
        return _err("Prénom trop long.")
    names = dict(fam.names or {})
    if sealed:
        names[display(user)] = sealed
    else:
        names.pop(display(user), None)
    fam.names = names
    fam.save(update_fields=["names"])
    return Response(_public(fam, user, owner))


@api_view(["POST"])
def suspend(request):
    """Mettre toute la famille en pause (incident, téléphone volé…) ou la relancer.
    Mettre en pause : tout parent, tout de suite, sans mot de passe (c'est une protection).
    Relancer : un parent non bloqué, hors pause de sécurité de son compte, avec le mot de passe du compte."""
    from .hold import hold_message, hold_until
    from .platform_ops import PROOF_BLOCKED, check_proof, notify
    from .pot import is_parent
    user = request.user
    fam, owner = family_of(user)
    if not fam:
        return _err("Aucune famille.", 404)
    if not is_parent(fam, user):
        return _err("Seul un parent peut mettre la famille en pause ou la relancer.", 403)
    on = request.data.get("on") is True
    me = display(user)
    if on == bool(fam.suspended_at):
        return Response(_public(fam, user, owner))
    if on:
        Family.objects.filter(pk=fam.pk).update(suspended_at=timezone.now(), suspended_by=me)
        msg = f"{me} a mis la famille en pause : plus aucun paiement depuis la cagnotte jusqu'à nouvel ordre."
    else:
        if me in (fam.blocked or []):
            return _err("Ton compte est bloqué pour la cagnotte : tu ne peux pas relancer la famille.", 403)
        held = hold_until(user)
        if held:
            return Response({"detail": hold_message(held), "code": "hold"}, status=423)
        proof = check_proof(request, request.data.get("proof", ""))
        if proof != "ok":
            return Response({"detail": PROOF_BLOCKED if proof == "blocked" else "Mot de passe du compte incorrect.", "code": "proof"},
                            status=429 if proof == "blocked" else 403)
        Family.objects.filter(pk=fam.pk).update(suspended_at=None, suspended_by="")
        msg = f"{me} a relancé la famille : les paiements reprennent."
    fam.refresh_from_db()
    people = [fam.owner] + [m.user for m in FamilyMember.objects.select_related("user").filter(family=fam, status="active") if m.user_id]
    for p in people:
        if p.pk != user.pk:
            notify(p, "security", {"message": msg}, ("app", "email"), force=True)
    return Response(_public(fam, user, owner))


@api_view(["POST"])
def join(request):
    user = request.user
    pk = str(request.data.get("id", ""))
    m = FamilyMember.objects.select_related("family").filter(family_id=pk, email__in=_logins(user)).first()
    if not m:
        return _err("Aucune invitation pour ce compte. Demande au créateur de la famille d'ajouter ton adresse e-mail.", 404)
    if m.status != "active" and FamilyMember.objects.filter(user=user, status="active").count() >= MAX_JOINED:
        return _err(f"Tu fais déjà partie de {MAX_JOINED} familles. Quittes-en une pour rejoindre celle-ci.", 409)
    m.user, m.status, m.joined_at = user, "active", m.joined_at or timezone.now()
    m.save()
    set_active(user, pk)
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
        kind = str(request.data.get("kind", ""))
        spend = request.data.get("spend", 0)
        if not kind:
            # Ancienne version de l'application (avant le plafond par membre) : on explique quoi faire.
            return _err("Une nouvelle version de FinPilot est disponible. Ferme complètement l'application puis rouvre-la, et ajoute la ligne de nouveau.", 426)
        if kind not in KINDS:
            return _err("Type de ligne invalide.")
        if fam.suspended_at:
            return Response({"detail": SUSPENDED, "code": "suspended"}, status=423)
        if isinstance(spend, bool) or not isinstance(spend, int) or spend < 0 or spend > MAX_SPEND or (kind == "depense") != (spend > 0):
            return _err("Montant invalide.")
        with transaction.atomic():
            # Verrou sur la famille : deux dépenses envoyées en même temps ne passent pas toutes les deux sous le plafond.
            fam = Family.objects.select_for_update().get(pk=fam.pk)
            if FamilyEntry.objects.filter(family=fam).count() >= MAX_ENTRIES:
                return _err("Le budget commun est plein. Supprime les anciennes lignes pour en ajouter.", 409)
            limit = int((fam.limits or {}).get(display(user), 0) or 0)
            if kind == "depense" and limit > 0:
                left = limit - spent_today(fam, user)
                if spend > left:
                    return limit_error(fam, user, limit, left)
            e = FamilyEntry.objects.create(family=fam, author=user, payload=payload, kind=kind, spend=spend)
        return Response(_row(e), status=201)
    rows = FamilyEntry.objects.select_related("author").filter(family=fam).order_by("-id")[:1000]
    return Response({"entries": [_row(e) for e in rows], "limits": fam.limits or {}, "limit_periods": fam.limit_periods or {}, "spent_today": spent_today(fam, user)})


def _row(e):
    return {"id": e.id, "author": display(e.author), "payload": e.payload, "created_at": e.created_at, "kind": e.kind, "spend": e.spend}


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
