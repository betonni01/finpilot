"""Lit la boîte Gmail du service client (IMAP) et range chaque e-mail reçu dans le service client.

Sans nom de domaine, Gmail est la seule boîte possible : Beto active la validation en deux étapes sur ce Gmail,
crée un « mot de passe d'application » et le colle dans l'admin (gardé chiffré). Appelé par /api/tick/ toutes les 10 min.
- Objet avec « [MINIYI #n] » venant de la même adresse que la demande n : le message s'ajoute à cette demande.
- Sinon : nouvelle demande, produit reconnu dans l'objet (« Transport », « FinPilot »…) ou « MINIYI (général) »."""
import email
import imaplib
import logging
import re
from email.header import decode_header, make_header
from email.utils import parseaddr

from django.db import transaction
from django.utils import timezone

log = logging.getLogger(__name__)
MAX_PER_RUN = 25
SKIP = re.compile(r"(mailer-daemon|postmaster|no-?reply|notifications?@|bounce)", re.I)


def _h(raw) -> str:
    try:
        return str(make_header(decode_header(raw or "")))
    except Exception:
        return str(raw or "")


def _text(msg) -> str:
    parts = msg.walk() if msg.is_multipart() else [msg]
    plain, html = "", ""
    for p in parts:
        if p.get_content_maintype() == "multipart" or p.get("Content-Disposition", "").startswith("attachment"):
            continue
        try:
            data = p.get_payload(decode=True) or b""
            txt = data.decode(p.get_content_charset() or "utf-8", errors="replace")
        except Exception:
            continue
        if p.get_content_type() == "text/plain" and not plain:
            plain = txt
        elif p.get_content_type() == "text/html" and not html:
            html = re.sub(r"<(br|/p|/div)[^>]*>", "\n", txt, flags=re.I)
            html = re.sub(r"<[^>]+>", "", html)
    return strip_quote(plain or html)


def strip_quote(text: str) -> str:
    """Garde le nouveau message, sans l'historique cité en dessous (« Le … a écrit : », lignes « > »)."""
    out = []
    for line in text.replace("\r\n", "\n").split("\n"):
        s = line.strip()
        if re.match(r"^(le .+ a écrit\s*:|on .+ wrote:|-----\s*original message|de\s*:.+envoyé\s*:)", s, re.I) or s.startswith(">"):
            break
        out.append(line)
    return "\n".join(out).strip()[:4000]


def guess_product(subject: str) -> str:
    from .platform_models import Product
    low = subject.lower()
    for p in Product.objects.filter(active=True):
        words = [p.code, p.name.lower().replace("miniyi", "").strip()]
        if any(w and len(w) >= 3 and w in low for w in words):
            return p.code
    return "miniyi"


def sender_verified(msg, addr: str) -> bool:
    """Vrai si Gmail certifie que l'e-mail vient bien du domaine affiché. L'adresse « De » se falsifie en une minute :
    sans ce contrôle, n'importe qui écrivait dans la demande d'un client en se faisant passer pour lui.
    Seul le premier en-tête est lu : Gmail ajoute le sien au-dessus de ceux que l'expéditeur aurait mis lui-même."""
    raw = re.sub(r"\s+", " ", str((msg.get_all("Authentication-Results") or [""])[0])).strip().lower()
    domain = addr.rsplit("@", 1)[-1].strip().lower()
    if not raw.startswith("mx.google.com;") or not domain:
        return False
    raw = re.sub(r"\([^)]*\)", " ", raw)  # commentaires : du texte libre
    for part in raw.split(";")[1:]:
        m = re.match(r"\s*dmarc=pass\b.*\bheader\.from=([^\s;]+)", part) or re.match(r"\s*dkim=pass\b.*\bheader\.(?:i|d)=\S*?@?([^\s@;]+)(?:\s|$)", part)
        if m and m.group(1) == domain:
            return True
    return False


def store(sender: str, name: str, subject: str, body: str, verified: bool = False) -> str:
    """Range un e-mail reçu. Renvoie « added », « new » ou « skipped ».
    verified : l'adresse de l'expéditeur est prouvée (sender_verified). Sinon, le message ouvre une demande à part."""
    from .contact import REF
    from .platform_models import Ticket, TicketMessage
    sender = sender.strip().lower()
    if not sender or SKIP.search(sender) or not body:
        return "skipped"
    m = REF.search(subject)
    with transaction.atomic():
        t = Ticket.objects.filter(pk=int(m.group(1))).first() if m else None
        # Seule l'adresse qui a ouvert la demande peut y ajouter un message (sinon n'importe qui écrirait dans la demande d'un autre).
        if t and verified and (t.requester_email or "").lower() == sender:
            TicketMessage.objects.create(ticket=t, sender="user", body=body)
            t.last_from = "user"
            if t.status in ("waiting", "resolved"):
                t.status, t.resolved_at = "progress", None
            t.save()
            return "added"
        clean = REF.sub("", subject).strip() or body[:80]
        t = Ticket.objects.create(user=None, requester_email=sender, requester_name=name[:80], product=guess_product(subject),
                                  channel="email", category="autre", subject=clean[:160], last_from="user")
        TicketMessage.objects.create(ticket=t, sender="user", body=body)
        if not verified:
            TicketMessage.objects.create(ticket=t, kind="event", internal=True,
                                         body="Adresse d'expéditeur non prouvée : ne change rien sur un compte à partir de ce message." + (f" Il dit répondre à la demande n° {m.group(1)[:12]}." if m else ""))
    return "new"


def poll() -> dict:
    from .mailer import open_key
    from .models import Mailbox
    box = Mailbox.objects.filter(pk=1).first()
    if not box or not box.imap_user or not box.imap_password:
        return {"configured": False}
    done = {"configured": True, "new": 0, "added": 0, "skipped": 0}
    own = (box.from_email or "").lower()
    try:
        imap = imaplib.IMAP4_SSL("imap.gmail.com", 993, timeout=20)
        imap.login(box.imap_user, open_key(box.imap_password))
        imap.select("INBOX")
        _, data = imap.search(None, "UNSEEN")
        ids = (data[0] or b"").split()[:MAX_PER_RUN]
        failed = 0
        for num in ids:
            # BODY.PEEK : lire sans marquer « lu ». Le message n'est marqué lu qu'une fois rangé :
            # en cas d'erreur, il reste non lu et sera repris au prochain passage (rien n'est perdu).
            try:
                _, raw = imap.fetch(num, "(BODY.PEEK[])")
                if not raw or not isinstance(raw[0], tuple):
                    continue
                msg = email.message_from_bytes(raw[0][1])
                name, addr = parseaddr(_h(msg.get("From")))
                if addr.lower() == box.imap_user.lower() or (addr and addr.lower() in own):
                    done["skipped"] += 1
                else:
                    done[store(addr, name, _h(msg.get("Subject")), _text(msg), sender_verified(msg, addr))] += 1
            except imaplib.IMAP4.error:
                raise
            except Exception:  # un e-mail illisible ne bloque pas les autres
                failed += 1
                log.exception("E-mail %s non rangé", num)
                continue
            imap.store(num, "+FLAGS", "\\Seen")
        imap.logout()
        box.imap_error = f"{failed} e-mail(s) non rangé(s), nouvel essai au prochain relevé." if failed else ""
    except imaplib.IMAP4.error as exc:
        box.imap_error = "Gmail a refusé la connexion : vérifie l'adresse et le mot de passe d'application (16 lettres)."[:300]
        log.warning("IMAP refusé : %s", exc)
    except OSError as exc:
        box.imap_error = f"Gmail injoignable : {exc}"[:300]
    box.imap_checked_at = timezone.now()
    box.save(update_fields=["imap_checked_at", "imap_error"])
    done["error"] = box.imap_error
    return done
