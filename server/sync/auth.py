from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import InvalidToken


class SessionAwareJWTAuthentication(JWTAuthentication):
    """Comme JWTAuthentication, mais refuse un jeton d'accès émis avant la dernière fermeture des sessions du compte
    (sans cela, un jeton volé resterait valable jusqu'à 15 minutes après un changement de mot de passe)."""

    def get_user(self, validated_token):
        user = super().get_user(validated_token)
        from .models import Vault
        after = Vault.objects.filter(user=user).values_list("tokens_after", flat=True).first()
        if after and int(validated_token.get("iat", 0)) < int(after.timestamp()):
            raise InvalidToken("Session fermée. Reconnecte-toi.")
        return user


from rest_framework.exceptions import ParseError  # noqa: E402
from rest_framework.parsers import JSONParser  # noqa: E402


class SafeJSONParser(JSONParser):
    """Un JSON imbriqué des milliers de fois fait planter le lecteur Python : on répond « requête invalide » au lieu d'une erreur 500."""

    def parse(self, stream, media_type=None, parser_context=None):
        try:
            return super().parse(stream, media_type, parser_context)
        except RecursionError:
            raise ParseError("Requête invalide.")


# ------------------------------------------------------------------ renouvellement de session
import time  # noqa: E402

from django.contrib.auth import get_user_model  # noqa: E402
from django.core.cache import cache  # noqa: E402
from rest_framework_simplejwt.exceptions import TokenError  # noqa: E402
from rest_framework_simplejwt.serializers import TokenRefreshSerializer  # noqa: E402
from rest_framework_simplejwt.settings import api_settings  # noqa: E402
from rest_framework_simplejwt.tokens import RefreshToken  # noqa: E402
from rest_framework_simplejwt.views import TokenRefreshView  # noqa: E402

# Un jeton de renouvellement ne sert qu'une fois. Si la réponse se perd (réseau coupé, téléphone en veille, serveur
# qui redémarre), l'app garde l'ancien jeton, déjà banni, et la personne était déconnectée sans raison.
# On accepte donc l'ancien jeton une seule fois, pendant 2 minutes après son remplacement, sauf si les sessions ont
# été fermées entre-temps (mot de passe changé, « fermer toutes les sessions », compte bloqué).
GRACE_SECONDS = 120


def _grace_key(jti: str) -> str:
    return f"fp-rotated:{jti}"


class GraceRefreshSerializer(TokenRefreshSerializer):
    def validate(self, attrs):
        raw = attrs.get("refresh", "")
        try:
            old = RefreshToken(raw, verify=False)
            old_jti, uid = old.get(api_settings.JTI_CLAIM), old.get(api_settings.USER_ID_CLAIM)
        except TokenError:
            old_jti = uid = None
        try:
            data = super().validate(attrs)
        except TokenError:
            data = self._grace(raw)
            if data is None:
                raise
            return data
        if old_jti and uid:
            cache.set(_grace_key(old_jti), {"uid": str(uid), "at": time.time()}, GRACE_SECONDS)
        return data

    def _grace(self, raw):
        try:
            tok = RefreshToken(raw, verify=False)
            tok.token_backend.decode(raw, verify=True)  # signature et date d'expiration, sans la liste des bannis
        except Exception:
            return None
        jti, uid = tok.get(api_settings.JTI_CLAIM), tok.get(api_settings.USER_ID_CLAIM)
        mark = cache.get(_grace_key(jti)) if jti else None
        if not mark or mark["uid"] != str(uid):
            return None
        cache.delete(_grace_key(jti))
        user = get_user_model().objects.filter(pk=uid, is_active=True).first()
        if not user:
            return None
        from .models import Vault
        from .platform_models import DeviceSession, Profile
        after = Vault.objects.filter(user=user).values_list("tokens_after", flat=True).first()
        if after and after.timestamp() >= mark["at"]:
            return None
        if DeviceSession.objects.filter(user=user, jti=jti, revoked=True).exists():
            return None
        if Profile.objects.filter(user=user).exclude(status="active").exists():
            return None
        fresh = RefreshToken.for_user(user)
        # Le jeton du portail d'administration reste un jeton du portail (sinon tout est refusé ensuite).
        if tok.get("portal"):
            fresh["portal"] = tok.get("portal")
        return {"access": str(fresh.access_token), "refresh": str(fresh)}


class GraceRefreshView(TokenRefreshView):
    serializer_class = GraceRefreshSerializer
