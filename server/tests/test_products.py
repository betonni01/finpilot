"""Service client pour tous les produits MINIYI : produit sur chaque demande, filtre, liste gérée dans l'admin."""
import pytest

from sync.platform_models import Ticket
from tests.test_desk import desk, staff
from tests.test_platform import PWD, _admin_bootstrap, auth, portal, reg  # noqa: F401


@pytest.mark.django_db
def test_products_list_and_desk_filter():
    assert reg("admin@x.fr").status_code == 201
    client = auth(reg("awa@x.fr"))
    staff("agent@x.fr", "agent")
    admin = portal("admin@x.fr")
    r = admin.post("/api/pilotage/products/", {"name": "Miniyi Transport"}, format="json")
    assert r.status_code == 201 and "transport" in [p["code"] for p in r.data["products"]]
    assert admin.post("/api/pilotage/products/", {"name": "Miniyi Transport"}, format="json").status_code == 400
    assert admin.patch("/api/pilotage/products/finpilot/", {"active": False}, format="json").status_code == 400

    tid = client.post("/api/support/tickets/", {"category": "autre", "body": "Bonjour FinPilot"}, format="multipart").data["id"]
    assert Ticket.objects.get(pk=tid).product == "finpilot"
    Ticket.objects.create(requester_email="kofi@x.fr", subject="Mon trajet", product="transport")
    agent = desk("agent@x.fr")
    me = agent.get("/api/desk/me/").data
    assert {"finpilot", "transport"} <= {p["code"] for p in me["products"]}
    assert [t["product"] for t in agent.get("/api/desk/tickets/?product=transport").data["tickets"]] == ["transport"]
    alltix = agent.get("/api/desk/tickets/").data
    assert len(alltix["tickets"]) == 2 and alltix["by_product"] == {"finpilot": 1, "transport": 1}


@pytest.mark.django_db
def test_contact_page_email_reply_and_answer_by_email(settings, monkeypatch):
    from rest_framework.test import APIClient
    from sync import mailer
    from sync.inbox_mail import store, strip_quote
    from sync.platform_models import Product
    sent = []
    monkeypatch.setattr(mailer, "mail_enabled", lambda: True)
    monkeypatch.setattr(mailer, "deliver", lambda to, subject, body, from_name="": sent.append((to, subject, body, from_name)))
    assert reg("admin@x.fr").status_code == 201
    staff("agent@x.fr", "agent")
    Product.objects.create(code="covoiturage", name="Miniyi Covoiturage")
    anon = APIClient()
    assert "covoiturage" in [p["code"] for p in anon.get("/api/contact/").data["products"]]
    assert anon.post("/api/contact/", {"name": "Kofi", "message": "Mon trajet a disparu"}, format="json").status_code == 400  # ni e-mail ni numéro
    r = anon.post("/api/contact/", {"product": "covoiturage", "name": "Kofi A.", "email": "kofi@x.fr", "phone": "+229 01 97 00 00 00",
                                    "message": "Mon trajet d'hier a disparu de l'appli."}, format="json")
    assert r.status_code == 201
    tid = r.data["id"]
    t = Ticket.objects.get(pk=tid)
    assert t.product == "covoiturage" and t.user_id is None and t.channel == "web"
    assert sent and sent[-1][0] == "kofi@x.fr" and f"[MINIYI #{tid}]" in sent[-1][1] and sent[-1][3] == "Service client MINIYI"  # accusé de réception

    agent = desk("agent@x.fr")
    row = agent.get("/api/desk/tickets/?product=covoiturage").data["tickets"][0]
    assert row["guest"] and row["email"] == "Kofi A."
    detail = agent.get(f"/api/desk/tickets/{tid}/").data
    assert detail["customer"]["guest"] and detail["customer"]["phone"] == "+2290197000000"
    # Pas de vocal ni de fichier pour quelqu'un sans l'appli.
    assert agent.post(f"/api/desk/tickets/{tid}/", {}, format="multipart").status_code == 400
    done = agent.post(f"/api/desk/tickets/{tid}/", {"body": "Nous avons retrouvé ton trajet."}, format="multipart").data
    assert sent[-1][0] == "kofi@x.fr" and "Nous avons retrouvé ton trajet." in sent[-1][2]
    assert any("Réponse envoyée par e-mail" in m["body"] for m in done["messages"])

    # Réponse du client par e-mail : elle revient dans la même demande. Une autre adresse ne peut pas s'y glisser.
    body = strip_quote("Merci beaucoup !\n\nLe 20 déc. 2026, MINIYI a écrit :\n> Nous avons retrouvé ton trajet.")
    assert body == "Merci beaucoup !"
    assert store("kofi@x.fr", "Kofi", f"Re: [MINIYI #{tid}] Mon trajet", body, verified=True) == "added"
    assert store("pirate@x.fr", "P", f"Re: [MINIYI #{tid}] Mon trajet", "coucou", verified=True) == "new"
    t.refresh_from_db()
    assert t.last_from == "user" and t.messages.filter(body="Merci beaucoup !").exists()
    assert not t.messages.filter(body="coucou").exists()
    # Nouvel e-mail : produit deviné d'après l'objet, sinon « MINIYI (général) ».
    assert store("ama@x.fr", "Ama", "Problème Covoiturage", "Je ne trouve pas de chauffeur") == "new"
    assert Ticket.objects.filter(requester_email="ama@x.fr").first().product == "covoiturage"
    assert store("noreply@banque.bj", "", "Relevé", "x") == "skipped"
    # L'agent range une demande dans le bon produit.
    other = Ticket.objects.get(requester_email="pirate@x.fr")
    assert agent.patch(f"/api/desk/tickets/{other.id}/", {"product": "covoiturage"}, format="json").data["product"] == "covoiturage"


@pytest.mark.django_db
def test_gmail_password_sealed_and_poll_reads_unseen(monkeypatch):
    from sync import inbox_mail
    from sync.models import Mailbox
    assert reg("admin@x.fr").status_code == 201
    admin = portal("admin@x.fr")
    assert admin.put("/api/admin/mail/", {"imap_user": "contact@yahoo.fr"}, format="json").status_code == 400
    assert admin.put("/api/admin/mail/", {"imap_user": "miniyi.support@gmail.com", "imap_password": "abcd"}, format="json").status_code == 400
    r = admin.put("/api/admin/mail/", {"imap_user": "miniyi.support@gmail.com", "imap_password": "abcd efgh ijkl mnop"}, format="json")
    assert r.status_code == 200 and r.data["imap_set"] and "abcd" not in str(r.data)
    assert Mailbox.objects.get(pk=1).imap_password.startswith("enc:")

    raw = b"From: Ama <ama@x.fr>\r\nSubject: Aide Transport\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nMon colis est en retard."
    calls = {}

    class Fake:
        def __init__(self, *a, **k): pass
        def login(self, u, p): calls["login"] = (u, p)
        def select(self, box): pass
        def search(self, *a): return "OK", [b"1"]
        def fetch(self, n, what): return "OK", [(b"1", raw)]
        def store(self, n, flag, value): calls["seen"] = value
        def logout(self): pass

    monkeypatch.setattr(inbox_mail.imaplib, "IMAP4_SSL", Fake)
    res = admin.post("/api/admin/mail/poll/", {}, format="json")
    assert res.status_code == 200 and res.data["new"] == 1
    assert calls["login"] == ("miniyi.support@gmail.com", "abcdefghijklmnop") and calls["seen"] == "\\Seen"
    assert Ticket.objects.filter(requester_email="ama@x.fr", channel="email").exists()


@pytest.mark.django_db
def test_contact_limits_and_single_acknowledgment(monkeypatch):
    """La page contact ne sert pas à envoyer des e-mails en masse : un accusé par adresse et par jour, plafonds par adresse et au total."""
    from django.core.cache import cache
    from rest_framework.test import APIClient
    from sync import contact, mailer
    cache.clear()
    sent = []
    monkeypatch.setattr(mailer, "mail_enabled", lambda: True)
    monkeypatch.setattr(mailer, "deliver", lambda to, subject, body, from_name="": sent.append(to))
    anon = APIClient()
    msg = lambda email: {"name": "Kofi", "email": email, "message": "Mon trajet a disparu de l'appli."}
    for _ in range(contact.PER_CONTACT_DAY):
        assert anon.post("/api/contact/", msg("victime@x.fr"), format="json").status_code == 201
    assert sent == ["victime@x.fr"]  # un seul accusé de réception
    assert anon.post("/api/contact/", msg("victime@x.fr"), format="json").status_code == 429  # plafond par adresse
    assert anon.post("/api/contact/", msg("autre@x.fr"), format="json").status_code == 201

    monkeypatch.setattr(contact, "ACK_PER_DAY", 6)
    assert anon.post("/api/contact/", msg("troisieme@x.fr"), format="json").status_code == 201
    assert "troisieme@x.fr" not in sent  # plafond d'accusés du jour atteint : la demande est gardée, sans e-mail

    monkeypatch.setattr(contact, "WEB_PER_HOUR", 7)
    assert anon.post("/api/contact/", msg("quatrieme@x.fr"), format="json").status_code == 429  # plafond global
    cache.clear()


@pytest.mark.django_db
def test_poll_keeps_failed_email_unread(monkeypatch):
    """Un e-mail qu'on n'arrive pas à ranger reste non lu (repris au relevé suivant) et ne bloque pas les autres."""
    from sync import inbox_mail
    from sync.mailer import seal_key
    from sync.models import Mailbox
    Mailbox.objects.update_or_create(pk=1, defaults={"imap_user": "miniyi.support@gmail.com", "imap_password": seal_key("abcdefghijklmnop")})
    good = b"From: Ama <ama@x.fr>\r\nSubject: Aide\r\nContent-Type: text/plain\r\n\r\nMon colis est en retard."
    bad = b"From: Bio <bio@x.fr>\r\nSubject: Casse\r\nContent-Type: text/plain\r\n\r\nCe message fera planter."
    seen, fetched = [], []

    class Fake:
        def __init__(self, *a, **k): pass
        def login(self, u, p): pass
        def select(self, box): pass
        def search(self, *a): return "OK", [b"1 2"]
        def fetch(self, n, what): fetched.append(what); return "OK", [(n, bad if n == b"1" else good)]
        def store(self, n, flag, value): seen.append(n)
        def logout(self): pass

    real = inbox_mail.store
    monkeypatch.setattr(inbox_mail, "store", lambda s, n, subj, body, ok=False: (_ for _ in ()).throw(RuntimeError("x")) if s == "bio@x.fr" else real(s, n, subj, body, ok))
    monkeypatch.setattr(inbox_mail.imaplib, "IMAP4_SSL", Fake)
    res = inbox_mail.poll()
    assert res["new"] == 1 and seen == [b"2"] and all("PEEK" in f for f in fetched)
    assert "1 e-mail" in Mailbox.objects.get(pk=1).imap_error
