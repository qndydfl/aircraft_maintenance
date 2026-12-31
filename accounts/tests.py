from urllib.parse import parse_qs, urlsplit

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.core import signing
from django.test import TestCase, override_settings
from django.urls import reverse

from .portal_link import CHALLENGE_SALT, TICKET_SALT


KEY = "test-only-key-" * 5


@override_settings(MANNING_PORTAL_LINK_KEY=KEY)
class ManningIssuerTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="reader")
        self.group = Group.objects.create(name="manning-readers")
        self.flow = {"nonce": "x" * 43, "session_id": 18}
        self.url = reverse("authorize_manning")

    def request_ticket(self, key=KEY):
        challenge = signing.dumps(self.flow, key=key, salt=CHALLENGE_SALT)
        return self.client.get(self.url, {"request": challenge})

    def test_signed_in_group_member_gets_a_ticket_for_the_same_session(self):
        self.user.groups.add(self.group)
        self.client.force_login(self.user)
        response = self.request_ticket()
        self.assertEqual(response.status_code, 302)
        destination = urlsplit(response.url)
        self.assertEqual(destination.netloc, "qndydfl.pythonanywhere.com")
        self.assertEqual(destination.path, "/manning/portal-return/")
        self.assertFalse(destination.query)
        blob = parse_qs(destination.fragment)["ticket"][0]
        ticket = signing.loads(blob, key=KEY, salt=TICKET_SALT, fallback_keys=[])
        self.assertEqual(ticket, {"sub": str(self.user.pk), "flow": self.flow})
        self.assertIn("no-store", response["Cache-Control"])

    def test_anonymous_and_unapproved_users_cannot_get_tickets(self):
        self.assertEqual(self.request_ticket().status_code, 403)
        self.client.force_login(self.user)
        self.assertEqual(self.request_ticket().status_code, 403)

    def test_an_untrusted_challenge_is_rejected(self):
        self.user.groups.add(self.group)
        self.client.force_login(self.user)
        self.assertEqual(self.request_ticket(key="wrong-key").status_code, 403)
