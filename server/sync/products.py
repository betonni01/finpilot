"""Produits de MINIYI TECHNOLOGIES servis par le service client (portail admin, Paramètres)."""
import re
import unicodedata

from rest_framework.decorators import api_view
from rest_framework.response import Response

from .platform_models import Product, Ticket
from .platform_ops import audit
from .platform_views import _err, guard


def _slug(name: str) -> str:
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    plain = re.sub(r"^miniyi\s+", "", plain.strip())
    return re.sub(r"[^a-z0-9]+", "-", plain).strip("-")[:32]


def _row(p, counts):
    return {"code": p.code, "name": p.name, "active": p.active, "open": counts.get(p.code, 0)}


@api_view(["GET", "POST"])
def pilot_products(request):
    _, deny = guard(request, "settings.view" if request.method == "GET" else "settings.manage")
    if deny:
        return deny
    if request.method == "POST":
        name = str(request.data.get("name") or "").strip()[:80]
        if len(name) < 2:
            return _err("Donne le nom du produit, ex. : Miniyi Transport.")
        code = _slug(str(request.data.get("code") or "") or name)
        if not code:
            return _err("Nom de produit invalide.")
        if Product.objects.filter(code=code).exists():
            return _err("Ce produit existe déjà.")
        p = Product.objects.create(code=code, name=name)
        audit(request, "product.create", "product", p.code, after={"name": p.name})
    Product.objects.get_or_create(code="finpilot", defaults={"name": "FinPilot"})
    from django.db.models import Count
    counts = dict(Ticket.objects.exclude(status="resolved").values_list("product").annotate(n=Count("id")))
    return Response({"products": [_row(p, counts) for p in Product.objects.all()]}, status=201 if request.method == "POST" else 200)


@api_view(["PATCH"])
def pilot_product(request, code):
    _, deny = guard(request, "settings.manage")
    if deny:
        return deny
    p = Product.objects.filter(code=code).first()
    if not p:
        return _err("Introuvable.", 404)
    if "name" in request.data:
        name = str(request.data.get("name") or "").strip()[:80]
        if len(name) < 2:
            return _err("Nom trop court.")
        p.name = name
    if "active" in request.data:
        if p.code == "finpilot" and not request.data.get("active"):
            return _err("FinPilot reste actif : ses clients écrivent depuis l'application.")
        p.active = bool(request.data.get("active"))
    p.save()
    audit(request, "product.update", "product", p.code, after={"name": p.name, "active": p.active})
    return Response({"code": p.code, "name": p.name, "active": p.active})
