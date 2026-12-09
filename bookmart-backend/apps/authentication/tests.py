from unittest.mock import MagicMock, patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import override_settings
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from apps.authentication.models import EmailOTP
from apps.authentication.services import OTPService

User = get_user_model()


class PasswordResetTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.user_email = "testreset@example.com"
        self.user_password = "old_password_123"
        self.user = User.objects.create_user(
            email=self.user_email,
            password=self.user_password,
            full_name="Test Reset User",
        )
        self.user.email_verified = True
        self.user.save()

        self.forgot_url = reverse("forgot-password")
        self.verify_url = reverse("verify-reset-otp")

    def test_forgot_password_valid_email(self):
        response = self.client.post(self.forgot_url, {"email": self.user_email})
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn("detail", response.data)

        # Verify OTP record was generated in database
        otp_exists = EmailOTP.objects.filter(
            user=self.user, purpose="PASSWORD_RESET", is_used=False
        ).exists()
        self.assertTrue(otp_exists)

    def test_forgot_password_invalid_email(self):
        response = self.client.post(self.forgot_url, {"email": "nonexistent@example.com"})
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_verify_reset_otp_success(self):
        # Generate OTP code manually
        otp_code = OTPService.generate_otp(self.user, purpose="PASSWORD_RESET")

        payload = {
            "email": self.user_email,
            "otp": otp_code,
            "new_password": "new_secure_password_123",
        }
        response = self.client.post(self.verify_url, payload)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn("tokens", response.data)
        self.assertIn("access", response.data["tokens"])

        # Authenticate with the new password to confirm update
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("new_secure_password_123"))

    def test_verify_reset_otp_invalid_code(self):
        OTPService.generate_otp(self.user, purpose="PASSWORD_RESET")

        payload = {
            "email": self.user_email,
            "otp": "9999",  # wrong code
            "new_password": "new_secure_password_123",
        }
        response = self.client.post(self.verify_url, payload)
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)


GOOGLE_CLIENT_ID = "web-client.apps.googleusercontent.com"


def google_tokeninfo(sub="google-sub-12345", email="socialuser@example.com", aud=GOOGLE_CLIENT_ID, verified="true"):
    response = MagicMock(status_code=200)
    response.json.return_value = {
        "iss": "https://accounts.google.com",
        "aud": aud,
        "sub": sub,
        "email": email,
        "email_verified": verified,
        "name": "Google User",
    }
    return response


@override_settings(
    GOOGLE_CLIENT_IDS=[GOOGLE_CLIENT_ID],
    FACEBOOK_APP_ID="fb-app",
    FACEBOOK_APP_SECRET="fb-secret",
    SOCIAL_LOGIN_DEV_BYPASS=False,
)
class SocialAuthenticationTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.social_url = reverse("social-login")
        self.email = "socialuser@example.com"
        self.provider_id = "google-sub-12345"

    @patch("apps.authentication.social.requests.get")
    def test_social_login_signup_new_user(self, mock_get):
        mock_get.return_value = google_tokeninfo()
        response = self.client.post(self.social_url, {"provider": "GOOGLE", "token": "valid-id-token"})
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn("tokens", response.data)
        self.assertEqual(response.data["user"]["email"], self.email)
        self.assertEqual(response.data["user"]["provider"], "GOOGLE")

        # Identity comes from the verified token
        user = User.objects.get(email=self.email)
        self.assertEqual(user.provider, "GOOGLE")
        self.assertEqual(user.provider_id, self.provider_id)
        self.assertTrue(user.email_verified)
        self.assertEqual(mock_get.call_args.kwargs["params"], {"id_token": "valid-id-token"})

    @patch("apps.authentication.social.requests.get")
    def test_social_login_existing_user_same_provider(self, mock_get):
        mock_get.return_value = google_tokeninfo()
        User.objects.create(
            email=self.email,
            full_name="Google User",
            provider="GOOGLE",
            provider_id=self.provider_id,
            email_verified=True,
        )
        response = self.client.post(self.social_url, {"provider": "GOOGLE", "token": "valid-id-token"})
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn("tokens", response.data)

    @patch("apps.authentication.social.requests.get")
    def test_social_login_link_native_account(self, mock_get):
        mock_get.return_value = google_tokeninfo()
        user = User.objects.create_user(email=self.email, password="somepassword123", full_name="Native User")
        self.assertFalse(user.email_verified)

        response = self.client.post(self.social_url, {"provider": "GOOGLE", "token": "valid-id-token"})
        self.assertEqual(response.status_code, status.HTTP_200_OK)

        user.refresh_from_db()
        self.assertEqual(user.provider, "GOOGLE")
        self.assertEqual(user.provider_id, self.provider_id)
        self.assertTrue(user.email_verified)

    @patch("apps.authentication.social.requests.get")
    def test_social_login_conflict_different_social_provider(self, mock_get):
        User.objects.create(
            email=self.email, full_name="Google User", provider="GOOGLE", provider_id=self.provider_id
        )
        debug = MagicMock(status_code=200)
        debug.json.return_value = {"data": {"is_valid": True, "app_id": "fb-app"}}
        me = MagicMock(status_code=200)
        me.json.return_value = {"id": "fb-id-98765", "email": self.email, "name": "FB User"}
        mock_get.side_effect = [debug, me]

        response = self.client.post(self.social_url, {"provider": "FACEBOOK", "token": "fb-access-token"})
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_claimed_email_without_token_is_rejected(self):
        """Nobody can sign in as an existing user just by sending their email."""
        victim = User.objects.create_user(email=self.email, password="victim-pass-123", full_name="Victim")
        response = self.client.post(
            self.social_url,
            {"provider": "GOOGLE", "provider_id": "attacker", "email": self.email},
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertNotIn("tokens", response.data)
        victim.refresh_from_db()
        self.assertEqual(victim.provider, "EMAIL")

    @patch("apps.authentication.social.requests.get")
    def test_token_for_another_app_is_rejected(self, mock_get):
        mock_get.return_value = google_tokeninfo(aud="someone-elses-app")
        response = self.client.post(self.social_url, {"provider": "GOOGLE", "token": "foreign-token"})
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(User.objects.filter(email=self.email).exists())

    @patch("apps.authentication.social.requests.get")
    def test_invalid_token_is_rejected(self, mock_get):
        mock_get.return_value = MagicMock(status_code=400)
        response = self.client.post(self.social_url, {"provider": "GOOGLE", "token": "expired"})
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    @override_settings(SOCIAL_LOGIN_DEV_BYPASS=True)
    def test_dev_bypass_allows_test_sign_in(self):
        response = self.client.post(
            self.social_url,
            {"provider": "GOOGLE", "provider_id": "google-mock-id-12345", "email": "googletester@example.com"},
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)


class AuthThrottlingTests(APITestCase):
    def setUp(self):
        cache.clear()

    def test_login_throttling(self):
        login_url = reverse("login")
        # Throttle rate for login is 5/minute
        for _ in range(5):
            self.client.post(login_url, {"email": "dummy@test.com", "password": "wrong"})

        # The 6th request must be throttled with HTTP 429 Too Many Requests
        response = self.client.post(login_url, {"email": "dummy@test.com", "password": "wrong"})
        self.assertEqual(response.status_code, status.HTTP_429_TOO_MANY_REQUESTS)


