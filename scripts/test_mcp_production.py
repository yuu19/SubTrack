"""Offline rehearsal using synthetic rows and the two actual migration files."""
from pathlib import Path
import sqlite3
import unittest

API = Path(__file__).resolve().parents[1] / "apps/api"
VERIFY = (API / "operations/verify-mcp.sql").read_text()
OAUTH = (API / "migrations/0033_readonly_mcp_oauth.sql").read_text()
IMPORT = (API / "migrations/0034_mcp_subscription_import.sql").read_text()


class McpMigrationTest(unittest.TestCase):
    def setUp(self):
        source = sqlite3.connect(":memory:")
        self.addCleanup(source.close)
        source.executescript("""
            CREATE TABLE user(id TEXT PRIMARY KEY);
            CREATE TABLE session(id TEXT PRIMARY KEY);
            CREATE TABLE verification(identifier TEXT, value TEXT, expires_at INTEGER);
            INSERT INTO user VALUES ('u');
            INSERT INTO verification VALUES ('existing', 'plain', 1);
        """)
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("\n".join(source.iterdump()))
        self.db.execute("PRAGMA foreign_keys=ON")
        self.assertEqual(list(source.iterdump()), list(self.db.iterdump()))
        self.assertEqual(self.db.execute("PRAGMA quick_check").fetchone(), ("ok",))

    def test_gate(self):
        db = self.db
        self.assertEqual(db.execute(VERIFY).fetchone()[:2], (0, 0))
        db.executescript(OAUTH)
        self.assertEqual(db.execute(VERIFY).fetchone()[:2], (1, 0))
        db.executescript(IMPORT)
        self.assertEqual(db.execute(VERIFY).fetchone(), (1, 1, None))
        objects = db.execute("""
            SELECT type, name FROM sqlite_schema WHERE sql IS NOT NULL
            AND name NOT IN ('user', 'session', 'verification')
        """).fetchall()
        self.assertEqual(len(objects), 34)
        for kind, name in objects:
            with self.subTest(name=name):
                db.execute("SAVEPOINT remove_object")
                db.execute(f'DROP {kind} "{name}"')
                self.assertIn(name, db.execute(VERIFY).fetchone()[2].split(","))
                db.execute("ROLLBACK TO remove_object")
                db.execute("RELEASE remove_object")
        db.executescript("""
            DROP INDEX oauth_consent_account_client_idx;
            CREATE INDEX oauth_consent_account_client_idx ON oauth_consent(user_id, client_id);
        """)
        self.assertEqual(db.execute(VERIFY).fetchone()[0], 0)

    def test_consent(self):
        db = self.db
        db.executescript(OAUTH + "\n" + IMPORT)
        db.executescript("""
            INSERT INTO oauth_client(id,client_id,redirect_uris) VALUES ('c','client','[]');
            INSERT INTO oauth_consent(id,client_id,user_id,scopes,created_at,updated_at)
              VALUES ('g','client','u','["mcp:create"]',1,1);
            INSERT INTO verification VALUES ('subtrack-mcp:authorization_code:x',
              '{"userId":"u","query":{"client_id":"client"}}',4102444800000);
            INSERT INTO mcp_import_batch(id,user_id,grant_id,created_at,expires_at,candidates)
              VALUES ('b','u','g',1,2,'[]');
        """)
        self.assertEqual(db.execute("SELECT grant_id FROM mcp_import_code_grant").fetchall(), [('g',)])
        token = """
            INSERT INTO oauth_access_token(id,token,client_id,user_id,authorization_code_id,
              expires_at,created_at,scopes) VALUES (?,?,'client','u',
              'subtrack-mcp:authorization_code:x',4102444800000,1,?)
        """
        db.execute(token, ('a','a','["mcp:create"]'))
        with self.assertRaisesRegex(sqlite3.IntegrityError, "no longer valid"):
            db.execute(token, ('b','b','["mcp:create"]'))
        db.execute("UPDATE oauth_consent SET scopes='[]'")
        for table in ("oauth_access_token", "mcp_import_batch", "mcp_import_code_grant"):
            self.assertEqual(db.execute(f"SELECT count(*) FROM {table}").fetchone(), (0,))
        db.execute(token, ('r','r','["mcp:profile"]'))
        db.execute("DELETE FROM oauth_consent")
        self.assertEqual(db.execute("SELECT count(*) FROM oauth_access_token").fetchone(), (0,))
        self.assertEqual(db.execute("SELECT * FROM verification").fetchall(), [('existing','plain',1)])
        self.assertEqual(db.execute("SELECT * FROM user").fetchall(), [('u',)])
        self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])


if __name__ == "__main__":
    unittest.main()
