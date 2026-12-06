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
