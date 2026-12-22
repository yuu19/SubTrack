"""SubTrack staging only. Python 3.9+ and an authenticated GitHub CLI."""
import argparse
from datetime import datetime, timezone
import time
import getpass
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import urllib.request
import warnings

REPO = "yuu19/SubTrack"
ENV = "mcp-staging"
TARGET = ["--repo", "github.com/" + REPO, "--env", ENV]
SESSION = "STAGE_E2E_SESSION"
COOKIE = "__Secure-better-auth.session_token"
NAMES = ("STAGE_E2E_ORIGIN", "STAGE_E2E_USER_ID", "STAGE_E2E_D1_TOKEN")


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def gh(*args, value=None):
    env = dict(os.environ, GH_HOST="github.com", GH_PROMPT_DISABLED="1")
    env.pop("GH_DEBUG", None)
    result = subprocess.run(["gh", *args], input=value or "", text=True,
                            capture_output=True, env=env, timeout=45)
    require(result.returncode == 0,
            "GitHub CLIで処理できません。gh auth status と mcp-staging の管理権限を確認してください。")
    return result.stdout.strip()


def names():
    rows = json.loads(gh("secret", "list", *TARGET, "--json", "name"))
    return {row["name"] for row in rows}.intersection((*NAMES, SESSION))


def variable(name, pattern):
    path = f"repos/{REPO}/environments/{ENV}/variables/{name}"
    value = gh("api", "--hostname", "github.com", path, "--jq", ".value")
    require(re.fullmatch(pattern, value), f"{name} を確認してください。")
    return value


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def d1(base, token, sql=None, params=()):
    body = json.dumps({"sql": sql, "params": params}).encode() if sql else None
    request = urllib.request.Request(base + ("/query" if sql else ""), data=body,
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
    try:
        with urllib.request.build_opener(NoRedirect).open(request, timeout=25) as response:
            data = json.load(response)
    except (OSError, ValueError):
        raise RuntimeError("Cloudflare D1への接続、トークンの権限、検証用スキーマを確認してください。") from None
    require(data.get("success"), "D1 APIに拒否されました。")
    if not sql:
        return data["result"]
    result, = data["result"]
    require(result.get("success"), "D1の照合に失敗しました。")
    return result["results"]


def staging_origin():
    sub = variable("STAGE_WORKERS_SUBDOMAIN", r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
    return f"https://subtrack-mcp-staging-web.{sub}.workers.dev"


def tester_email():
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        email = getpass.getpass("STAGE_TEST_EMAIL と同じ検証専用メール（非表示）> ").strip()
    require(re.fullmatch(r"[^@\s]+@[^@\s]+", email), "メールを確認してください。")
    return email


def prepare(origin):
    account = variable("STAGE_CF_ACCOUNT_ID", r"[a-fA-F0-9]{32}")
    db = variable("STAGE_D1_ID", r"[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}")
    for root in (Path.cwd(), Path(__file__).resolve().parent.parent):
        config = root / "apps/api/wrangler.toml"
        if config.is_file():
            require(db.lower() not in config.read_text(encoding="utf8").lower(), "本番DBのIDを拒否しました。")
    base = f"https://api.cloudflare.com/client/v4/accounts/{account}/d1/database/{db}"
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        token = getpass.getpass("検証環境専用のCloudflare D1 APIトークン（非表示）> ").strip()
        require(token and not re.search(r"\s", token), "トークンを確認してください。")
        meta = d1(base, token)
        require(meta.get("name") == "subtrack-mcp-staging-db" and
                meta.get("uuid", "").lower() == db.lower(), "検証専用D1の名前またはIDが一致しません。")
        require(d1(base, token, "SELECT version FROM __subtrack_mcp_stage") == [{"version": 1}],
                "検証用DBの識別情報が一致しません。")
    email = tester_email()
    rows = d1(base, token, """
        SELECT u.id, EXISTS(SELECT 1 FROM user_entitlement e WHERE e.user_id=u.id
            AND e.key='premium_lifetime' AND e.revoked_at IS NULL) AS premium
        FROM user u WHERE lower(u.email)=lower(?) AND u.email_verified=1 LIMIT 2
    """, [email])
    require(len(rows) == 1 and rows[0].get("id"), "確認済みの検証ユーザーを一意に特定できません。")
    require(rows[0]["premium"] == 1, "20件検証用のPremiumアカウントを指定してください。")
    return dict(zip(NAMES, (origin, rows[0]["id"], token))), email


def verified_session(context, origin, email, user_id):
    # Only the new test browser's host-only SubTrack session can be used.
    host = origin.split("://", 1)[1]
    matches = [c for c in context.cookies([origin + "/"])
               if c["name"] == COOKIE and c["domain"] == host and c["path"] == "/"
               and c["httpOnly"] and c["secure"]]
    require(len(matches) == 1, "検証用セッションを確認できません。")
    cookie = matches[0]
    value = cookie["value"]
    require(value and not re.search(r"[;\s]", value), "セッションの形式が不正です。")

    # Verify this value alone, as the CI runner will do. Never follow redirects.
    def check(path):
        request = urllib.request.Request(origin + path, headers={
            "Cookie": COOKIE + "=" + value, "Accept": "application/json"
        })
        with urllib.request.build_opener(NoRedirect).open(request, timeout=20) as response:
            return json.load(response)

    data = check("/api/auth/get-session") or {}
    user = data.get("user") or {}
    session = data.get("session") or {}
    require(user.get("emailVerified") is True and user.get("id")
            and user.get("email", "").lower() == email.lower()
            and (user_id is None or user["id"] == user_id)
            and session.get("userId") == user["id"] and not session.get("impersonatedBy"),
            "検証ユーザーとログインしたアカウントが一致しません。")
    expiry = datetime.fromisoformat(session["expiresAt"].replace("Z", "+00:00"))
    minimum = time.time() + 100 * 60
    require(expiry.timestamp() > minimum and
            (cookie["expires"] == -1 or cookie["expires"] > minimum),
            "セッションの残り時間が100分以下です。再認証してください。")
    require(check("/api/mcp/connection").get("status") == "disconnected",
            "既存の連携を保護するため中止しました。未連携の検証専用アカウントを使用してください。")
    print("確認済み。セッションの有効期限", expiry.astimezone(timezone.utc).isoformat())
    return value


def login(origin, email, user_id):
    try:
        from playwright.sync_api import sync_playwright, Error
    except ImportError:
        raise RuntimeError("python -m pip install playwright を実行してください。") from None
    require(not any(os.getenv(k) for k in ("PWDEBUG", "DEBUG", "PLAYWRIGHT_DEBUG_LOG")),
            "デバッグログを無効にして実行してください。")
    print("新しいブラウザで検証専用Googleアカウントにログインしてください。制限時間は5分です。")
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=False)
            try:
                context = browser.new_context(accept_downloads=False)
                page = context.new_page()
                settings = origin + "/mcp-connect/settings"
                page.goto(settings, wait_until="domcontentloaded")
                page.get_by_role("button", name=re.compile(
                    r"^(Googleでログイン|Sign in with Google)$")).click(timeout=30000)
                page.wait_for_url(re.compile(r"^https://accounts[.]google[.]com/"), timeout=30000)
                page.wait_for_url(re.compile("^" + re.escape(settings) + r"(?:[?#].*)?$"),
                                  wait_until="domcontentloaded", timeout=300000)
                return verified_session(context, origin, email, user_id)
            finally:
                browser.close()
    except Error:
        raise RuntimeError("ブラウザ起動またはログインに失敗しました。ChromiumのインストールとGoogleの認証画面を確認してください。") from None
    except (OSError, ValueError, KeyError):
        raise RuntimeError("Stagingでセッションを検証できません。ログイン先と許可アカウントを確認してください。") from None


def main():
    parser = argparse.ArgumentParser(description="SubTrack検証用Secretを設定します。既定は確認のみ。")
    parser.add_argument("--apply", action="store_true", help="確認後に登録する")
    parser.add_argument("--replace", action="store_true", help="対象の既存値も更新する")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--with-session", action="store_true", help="Googleログインを含む4件を対象にする")
    mode.add_argument("--session-only", action="store_true", help="セッション1件だけを登録する")
    args = parser.parse_args()
    print("対象", REPO, ENV)
    existing = names()
    if args.session_only:
        require(set(NAMES) <= existing, "先に --with-session で4件の初期設定を行ってください。")
        targets = (SESSION,)
    else:
        targets = (*NAMES, SESSION) if args.with_session else NAMES
    for name in targets:
        print(name, "登録済み" if name in existing else "未登録")
    pending = [n for n in targets if args.replace or n not in existing]
    if not pending:
        print("対象は登録済みです。セッション更新は --session-only --replace --apply を指定してください。")
        return
    origin = staging_origin()
    print("検証先", origin)
    if any(n in pending for n in NAMES):
        values, email = prepare(origin)
    else:
        values, email = {}, tester_email()
    print("設定予定", ", ".join(pending))
    if not args.apply:
        print("確認のみ。ログインと登録は --apply 指定時に実行します。")
        return
    require(input("検証先と登録先を確認し mcp-staging と入力 > ").strip() == ENV, "中止しました。")
    if SESSION in pending:
        values[SESSION] = login(origin, email, values.get("STAGE_E2E_USER_ID"))
    require(names() == existing and staging_origin() == origin, "登録先または設定が変わりました。再実行してください。")
    for name in pending:
        gh("secret", "set", name, *TARGET, value=values.pop(name))
        print("設定完了", name)
    require(set(targets) <= names(), "登録後の一覧確認に失敗しました。")
    print(f"対象{len(targets)}件の登録を確認しました。")


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as error:
        sys.exit(str(error))
    except (EOFError, KeyboardInterrupt, getpass.GetPassWarning):
        sys.exit("入力を中止しました。対話端末で実行してください。")
    except Exception:
        sys.exit("処理に失敗しました。GitHub CLIのインストール、接続と権限を確認してください。")
