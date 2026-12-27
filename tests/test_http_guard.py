"""Run with: python -m unittest discover tests   (needs nothing installed)"""

import asyncio
import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("http_guard", Path(__file__).resolve().parents[1] / "app" / "http_guard.py")
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


async def site(scope, receive, send):
    await send({"type": "http.response.start", "status": 200, "headers": [(b"X-Frame-Options", b"DENY")]})
    await send({"type": "http.response.body", "body": b"ok"})


def ask(app, path, method="GET", address="1.1.1.1", forwarded=None):
    sent = []

    async def send(message):
        sent.append(message)

    headers = [(b"x-forwarded-for", forwarded.encode())] if forwarded else []
    asyncio.run(app({"type": "http", "path": path, "method": method, "client": (address, 1), "headers": headers}, None, send))
    return sent[0]["status"], [(k.decode().lower(), v.decode()) for k, v in sent[0]["headers"]]


class HttpGuardTest(unittest.TestCase):
    def test_every_answer_has_the_headers_once(self):
        _, headers = ask(guard.HttpGuard(site), "/")
        names = [name for name, _ in headers]
        for name in guard.SECURITY_HEADERS:
            self.assertEqual(names.count(name), 1, name)
        self.assertEqual(dict(headers)["x-frame-options"], "DENY")  # a page's own header wins
        self.assertNotIn("x-robots-tag", names)

    def test_admin_and_api_are_not_indexed_or_stored(self):
        app = guard.HttpGuard(site)
        self.assertIn("x-robots-tag", dict(ask(app, "/admin.html")[1]))
        self.assertEqual(dict(ask(app, "/api/stats")[1])["cache-control"], "no-store")

    def test_login_attempts_are_limited_per_address(self):
        now = [0.0]
        app = guard.HttpGuard(site, limits={"/api/admin/login": (3, 60)}, clock=lambda: now[0])
        codes = [ask(app, "/api/admin/login/", "POST", forwarded="9.9.9.9, 10.0.0.1")[0] for _ in range(4)]
        self.assertEqual(codes, [200, 200, 200, 429])
        self.assertEqual(ask(app, "/api/admin/login", "POST", forwarded="8.8.8.8")[0], 200)
        self.assertEqual(ask(app, "/api/admin/login", "GET", forwarded="9.9.9.9")[0], 200)
        status, headers = ask(app, "/api/admin/login", "POST", forwarded="9.9.9.9")
        self.assertEqual((status, dict(headers)["retry-after"]), (429, "60"))
        self.assertIn("content-security-policy", dict(headers))
        now[0] = 61
        self.assertEqual(ask(app, "/api/admin/login", "POST", forwarded="9.9.9.9")[0], 200)

    def test_translations_are_limited_though_they_are_gets(self):
        app = guard.HttpGuard(site, limits={"/api/review-translation": (2, 60)}, clock=lambda: 0.0)
        self.assertEqual([ask(app, "/api/review-translation")[0] for _ in range(3)], [200, 200, 429])


if __name__ == "__main__":
    unittest.main()
