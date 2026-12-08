"""Pause de sécurité de la cagnotte.

Les arnaques du moment au Bénin passent par le vol de carte SIM (le pirate reçoit les SMS, donc le code
pour changer le mot de passe) ou par un faux site qui récupère le mot de passe. Dans les deux cas, le pirate
se connecte depuis un autre appareil. Après une connexion avec mot de passe ou un mot de passe changé,
le compte ne peut donc pas sortir d'argent de la cagnotte ni changer ses règles pendant un moment,
et les autres parents sont prévenus : ils ont le temps de bloquer le compte.
"""
from datetime import timedelta
from zoneinfo import ZoneInfo

from django.utils import timezone

HOLD_LOGIN = timedelta(hours=24)
HOLD_RESET = timedelta(hours=48)
BENIN = ZoneInfo("Africa/Porto-Novo")
# Réglages de la cagnotte qu'un compte en pause ne peut pas changer (sauf bloquer quelqu'un).
GUARDED = ("wallets", "vendors", "vendors_only", "approve_above", "managers", "limit_managers", "limits", "limit_periods", "currency")


def hold_until(user):
    from .platform_models import Profile
    p = Profile.objects.filter(user=user).only("pot_hold_until").first()
    t = p.pot_hold_until if p else None
    return t if t and t > timezone.now() else None


def when(t) -> str:
    return timezone.localtime(t, BENIN).strftime("%d/%m à %H h %M")


def hold_message(t) -> str:
    return (f"Par sécurité, les paiements de la cagnotte sont en pause pour ce compte jusqu'au {when(t)} "
            "(nouvelle connexion ou mot de passe changé). Un autre parent peut payer en attendant.")


def start_hold(user, delta, why: str):
    """Met la cagnotte en pause pour ce compte et prévient les autres parents de la famille."""
    try:
        from .platform_models import Profile
        p, _ = Profile.objects.get_or_create(user=user)
        until = timezone.now() + delta
        if not p.pot_hold_until or p.pot_hold_until < until:
            p.pot_hold_until = until
            p.save(update_fields=["pot_hold_until"])
        _warn_family(user, why, p.pot_hold_until)
    except Exception:
        pass


def _warn_family(user, why, until):
    from .family import families_of
    from .identity import display
    from .platform_ops import notify
    from .pot import _parents
    name = display(user)
    warned = set()
    for parent in [p for fam, _ in families_of(user) for p in _parents(fam)]:
        if parent.pk in warned:
            continue
        warned.add(parent.pk)
        if parent.pk == user.pk:
            continue
        notify(parent, "security", {"message": f"{why} sur le compte {name}. Ses paiements depuis la cagnotte sont en pause jusqu'au {when(until)}. "
                                               "Si ce n'est pas lui, bloque-le dans « Sécurité » de la cagnotte."}, ("app", "email"), force=True)
    if not warned:
        return
    notify(user, "security", {"message": f"{why}. Par sécurité, tes paiements depuis la cagnotte reprennent le {when(until)}. "
                                         "Si ce n'est pas toi, préviens tout de suite un parent."}, ("app", "email"), force=True)


MAX_DEVICES = 10


def _device_hash(raw) -> str:
    import hashlib
    raw = str(raw or "")
    if not 16 <= len(raw) <= 128:
        return ""
    return hashlib.sha256(("finpilot-device|" + raw).encode()).hexdigest()


def known_device(user, raw) -> bool:
    from .platform_models import Profile
    h = _device_hash(raw)
    p = Profile.objects.filter(user=user).only("known_devices").first()
    return bool(h and p and h in (p.known_devices or []))


def remember_device(user, raw):
    """Retient ce téléphone pour ce compte (les 10 derniers)."""
    from .platform_models import Profile
    h = _device_hash(raw)
    if not h:
        return
    p, _ = Profile.objects.get_or_create(user=user)
    devices = [d for d in (p.known_devices or []) if d != h] + [h]
    p.known_devices = devices[-MAX_DEVICES:]
    p.save(update_fields=["known_devices"])


def guarded_change(before: dict, fam) -> bool:
    """Vrai si un réglage protégé a changé, ou si quelqu'un a été débloqué."""
    for f in GUARDED:
        if before[f] != getattr(fam, f):
            return True
    return not set(before["blocked"] or []) <= set(fam.blocked or [])


def snapshot(fam) -> dict:
    import copy
    return {f: copy.deepcopy(getattr(fam, f)) for f in GUARDED + ("blocked",)}
