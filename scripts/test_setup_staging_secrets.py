"""Offline checks for the standalone staging setup tool."""
import contextlib
import io
import json
from pathlib import Path
import runpy
import sys
import unittest
from unittest.mock import Mock, patch

script = Path(__file__).with_name("setup-staging-secrets.py")
app = runpy.run_path(str(script))["main"].__globals__
origin = "https://subtrack-mcp-staging-web.fixture.workers.dev"
email = "fixture@example.test"
session_name = app["SESSION"]


class SetupTest(unittest.TestCase):
    def setUp(self):
        self.cookie = dict(name=app["COOKIE"], value="opaque-fixture", secure=True,
                           httpOnly=True, domain=origin[8:], path="/", expires=-1)
        self.context = Mock()
        self.context.cookies.return_value = [self.cookie]
        self.user = dict(id="fixture", email=email, emailVerified=True)
        self.session = dict(userId="fixture", expiresAt="2099-01-01T00:00:00Z")

    def verify(self, status="disconnected"):
        opener = Mock()
        def respond(req, **kwargs):
            self.assertTrue(req.full_url.startswith(origin + "/api/"))
            self.assertEqual(req.get_header("Cookie"), app["COOKIE"] + "=opaque-fixture")
            data = dict(user=self.user, session=self.session) if req.full_url.endswith(
                "/get-session") else dict(status=status)
            return io.BytesIO(json.dumps(data).encode())
        opener.open.side_effect = respond
        with patch("urllib.request.build_opener", return_value=opener):
            return app["verified_session"](self.context, origin, email, "fixture")

    def test_valid(self):
        self.assertEqual(self.verify(), "opaque-fixture")

    def test_invalid(self):
        for field, value in [("domain", ".workers.dev"), ("httpOnly", False),
                             ("secure", False), ("expires", 123)]:
            with patch.dict(self.cookie, {field:value}), self.assertRaises(RuntimeError):
                self.verify()
        for obj, field, value in [(self.user,"email","other@example.test"),
                                  (self.user,"id","other"), (self.user,"emailVerified",False),
                                  (self.session,"impersonatedBy","other"),
                                  (self.session,"expiresAt","2001-01-01T00:00:00Z")]:
            with patch.dict(obj, {field:value}), self.assertRaises(RuntimeError):
                self.verify()
        with self.assertRaises(RuntimeError):
            self.verify("connected")

    def test_modes(self):
        base = set(app["NAMES"])
        for flags, existing, expected in [
            (["--apply"],set(),base),
            (["--with-session"],set(),set()),
            (["--with-session","--apply"],set(),base|{session_name}),
            (["--session-only","--apply"],base,{session_name}),
            (["--session-only","--apply"],base|{session_name},set()),
            (["--session-only","--apply","--replace"],base|{session_name},{session_name}),
        ]:
            registered = existing.copy()
            written = []
            login = Mock(return_value="opaque-fixture")
            def gh(*args,value):
                self.assertEqual(args[:2],("secret","set"))
                self.assertEqual(args[3:],tuple(app["TARGET"]))
                if args[2]==session_name:
                    self.assertEqual(value,"opaque-fixture")
                written.append(args[2])
                registered.add(args[2])
            out=io.StringIO()
            with patch.object(sys,"argv",["setup"]+flags), patch("builtins.input",return_value="mcp-staging"), \
                 patch.dict(app,gh=gh,names=registered.copy,login=login,staging_origin=lambda:origin,
                            tester_email=lambda:email,prepare=lambda _:({k:"fake" for k in base}, email)), \
                 contextlib.redirect_stdout(out):
                app["main"]()
            self.assertEqual(set(written),expected)
            self.assertEqual(login.called,session_name in expected)
            self.assertNotIn("opaque-fixture",out.getvalue())


if __name__ == "__main__":
    unittest.main()
