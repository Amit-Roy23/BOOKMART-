"""
Server-side verification of Google / Facebook sign-in tokens.

The client sends the token it got from the provider's SDK; we ask the provider who it
belongs to and only trust the identity that comes back, never an email the client claims.
"""

import logging

import requests
from django.conf import settings

logger = logging.getLogger(__name__)

GOOGLE_TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo"
GOOGLE_ISSUERS = {"accounts.google.com", "https://accounts.google.com"}
FACEBOOK_GRAPH_URL = "https://graph.facebook.com"
TIMEOUT_SECONDS = 5


class SocialTokenError(Exception):
    """The token is invalid, expired, for another app, or the provider could not be reached."""


def _get_json(url, params):
    try:
        response = requests.get(url, params=params, timeout=TIMEOUT_SECONDS)
    except requests.RequestException as exc:
        logger.warning("Social token verification request failed: %s", exc)
        raise SocialTokenError("Could not reach the sign-in provider. Please try again.") from exc
    if response.status_code != 200:
        raise SocialTokenError("Invalid or expired sign-in token.")
    return response.json()


def verify_google_id_token(id_token):
    client_ids = settings.GOOGLE_CLIENT_IDS
    if not client_ids:
        raise SocialTokenError("Google sign-in is not configured on the server.")

    data = _get_json(GOOGLE_TOKENINFO_URL, {"id_token": id_token})
    if data.get("aud") not in client_ids:
        raise SocialTokenError("This Google token was issued for a different app.")
    if data.get("iss") not in GOOGLE_ISSUERS:
        raise SocialTokenError("Invalid Google token issuer.")
    if str(data.get("email_verified")).lower() != "true" or not data.get("email"):
        raise SocialTokenError("Your Google account email is not verified.")

    return {"provider_id": data["sub"], "email": data["email"], "full_name": data.get("name", "")}


def verify_facebook_access_token(access_token):
    app_id = settings.FACEBOOK_APP_ID
    app_secret = settings.FACEBOOK_APP_SECRET
    if not app_id or not app_secret:
        raise SocialTokenError("Facebook sign-in is not configured on the server.")

    debug = _get_json(
        f"{FACEBOOK_GRAPH_URL}/debug_token",
        {"input_token": access_token, "access_token": f"{app_id}|{app_secret}"},
    ).get("data", {})
    if not debug.get("is_valid") or str(debug.get("app_id")) != str(app_id):
        raise SocialTokenError("Invalid or expired Facebook token.")

    me = _get_json(
        f"{FACEBOOK_GRAPH_URL}/me",
        {"fields": "id,name,email", "access_token": access_token},
    )
    if not me.get("email"):
        raise SocialTokenError("Your Facebook account has no email address we can use.")

    return {"provider_id": me["id"], "email": me["email"], "full_name": me.get("name", "")}


def verify_social_token(provider, token):
    if provider == "GOOGLE":
        return verify_google_id_token(token)
    if provider == "FACEBOOK":
        return verify_facebook_access_token(token)
    raise SocialTokenError("Unsupported sign-in provider.")
