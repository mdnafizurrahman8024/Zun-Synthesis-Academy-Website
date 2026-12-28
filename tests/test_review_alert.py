"""Run with: python -m unittest discover tests   (needs nothing installed)"""

import sys
import types
import unittest
from pathlib import Path
from unittest import mock
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.modules.setdefault("app.settings", types.ModuleType("app.settings"))  # the real one needs packages

from app.services import review_alert as alert  # noqa: E402


class ReviewAlertTest(unittest.TestCase):
    def send(self, review, provider=True, site="pranimedix"):
        with mock.patch.object(alert.mailer, "email_delivery_configured", return_value=provider), \
             mock.patch.object(alert, "read_review", return_value=review) as read, \
             mock.patch.object(alert.mailer, "_send_email_message") as post:
            done = alert.send_review_alert(site, uuid4())
        return done, read, post

    def test_shown_and_held_comments_are_told_apart(self):
        _, _, post = self.send({"name": "ক", "about": "farmer", "rating": 4, "comment": "ভালো লাগল", "shown": True, "held_for": ""})
        mail = post.call_args[0][0]
        self.assertEqual(mail["To"], "pranimedix@gmail.com")
        self.assertIn("on the site", mail["Subject"])
        self.assertIn("ভালো লাগল", mail.get_content())
        _, _, post = self.send({"name": "", "about": "", "rating": None, "comment": "x", "shown": False, "held_for": "words"})
        mail = post.call_args[0][0]
        self.assertIn("waits for your decision", mail["Subject"])
        self.assertIn("may contain abuse", mail.get_content())

    def test_a_picture_and_a_change_are_named(self):
        _, _, post = self.send({"name": "a", "rating": 5, "comment": "hi", "shown": True, "place": "Sreepur, Magura", "picture": True, "edited": True})
        mail = post.call_args[0][0]
        self.assertIn("was changed", mail["Subject"])
        self.assertIn("has a picture", mail.get_content())
        self.assertIn("Sreepur, Magura", mail.get_content())
        self.assertIn("changed version", mail.get_content())
        _, _, post = self.send({"name": "a", "rating": 5, "comment": "hi", "shown": True, "edited": True})
        self.assertIn("was changed", post.call_args[0][0]["Subject"])

    def test_a_visitor_cannot_write_into_the_mail_headers(self):
        _, _, post = self.send({"name": "a\r\nBcc: b@c.d", "about": "x\nTo: e@f.g", "rating": 1, "comment": "hi", "shown": True})
        mail = post.call_args[0][0]
        self.assertIsNone(mail["Bcc"])
        self.assertEqual(mail.get_all("To"), ["pranimedix@gmail.com"])

    def test_a_payment_and_changed_numbers(self):
        _, _, post = self.send({"kind": "payment", "id": "p1", "amount": 300, "method": "bkash", "sender": "01700000000", "trx": "9BC4D7XYZ1", "booking": "PMX-BK-AAAAA1", "caller": "a\r\nBcc: b@c.d", "doctor": "Dr. One", "slot": "x"}, site="pranimedix-payment")
        mail = post.call_args[0][0]
        self.assertEqual(mail.get_all("To"), ["pranimedix@gmail.com"])
        self.assertIsNone(mail["Bcc"])
        self.assertIn("300", mail["Subject"])
        self.assertIn("9BC4D7XYZ1", mail.get_content())
        self.assertIn("https://pranimedix.app/admin/#payment=p1", mail.get_content())
        base = {"amount": 500, "method": "bkash", "sender": "01700000000", "trx": "9BC4D7XYZ1", "booking": "PMX-BK-AAAAA1", "caller": "Karim"}
        _, _, post = self.send({**base, "kind": "refund", "refund_to": "Nagad 01800000000", "refund_due_on": "06 Jan 2027", "reason": "a\r\nBcc: b@c.d"}, site="pranimedix-payment")
        mail = post.call_args[0][0]
        self.assertIsNone(mail["Bcc"])
        self.assertIn("06 Jan 2027", mail["Subject"])
        self.assertIn("Nagad 01800000000", mail.get_content())
        self.assertIn("https://pranimedix.app/admin/#refunds", mail.get_content())
        _, _, post = self.send({**base, "kind": "cancelled", "id": "p2"}, site="pranimedix-payment")
        self.assertIn("বাতিল", post.call_args[0][0]["Subject"])
        self.assertIn("#payment=p2", post.call_args[0][0].get_content())
        _, _, post = self.send({"kind": "settings"}, site="pranimedix-payment")
        self.assertIn("নম্বর", post.call_args[0][0]["Subject"])

    def test_the_database_function_of_each_site(self):
        for site, name in (("pranimedix", "read_review_alert"), ("zsa", "read_review_alert"), ("pranimedix-payment", "read_payment_alert")):
            with mock.patch.object(alert.urlrequest, "urlopen") as net:
                net.return_value.__enter__.return_value.read.return_value = b"null"
                self.assertIsNone(alert.read_review(alert.SITES[site], uuid4()))
            self.assertTrue(net.call_args[0][0].full_url.endswith("/rpc/" + name))

    def test_nothing_is_sent_for_a_used_token_or_without_a_mail_server(self):
        done, _, post = self.send(None)
        self.assertFalse(done)
        post.assert_not_called()
        done, read, post = self.send({"comment": "x"}, provider=False)
        self.assertFalse(done)
        read.assert_not_called()  # the token stays unused
        post.assert_not_called()


if __name__ == "__main__":
    unittest.main()
