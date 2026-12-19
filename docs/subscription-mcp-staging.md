# SubTrack MCPを隔離環境で接続確認する

この環境では PR #81 の **読み取り専用** OAuth/MCP を実際のChatGPT・Googleで検証する。契約登録、Gmail、本番DBは対象外。GitHub Actionsの自動実行はローカルのdry-runだけで、リモート反映は所有者が明示的に実行する。

## 1. 検証専用のリソースを用意

- Cloudflareで空のD1 `subtrack-mcp-staging-db` とKV `subtrack-mcp-staging-kv` を新規作成する。本番のDB・KV・R2を共用しない。Worker名は `subtrack-mcp-staging-web` と `subtrack-mcp-staging-api` で固定。Webのみ公開、APIはService Binding専用。0034 適用済みの検証 D1 では毎時15分に期限切れの候補とコード対応だけを削除する。通知 Cron、Stripe、AI読み取りは動かさない。
- Google Cloudで検証専用のWeb OAuthクライアントを作成する。許可リダイレクトURIは `https://subtrack-mcp-staging-web.<workers.devのサブドメイン>.workers.dev/api/auth/callback/google`。Google側のテスター設定に加え、SubTrack側でも指定した確認済みメール1件だけを通す。検証では普段のアカウントや実契約を使わない。
- Cloudflare、Googleの値やChatGPTトークンはチャット・Issue・PRに貼らない。

## 2. GitHubに検証専用の設定を登録

リポジトリの Settings → Environments で `mcp-staging` を作る。GitHubの権限上可能なら、デプロイ元は `main` のみ、承認者も設定する。

**Environment variables**

| 変数 | 値 |
| --- | --- |
| `STAGE_CF_ACCOUNT_ID` | 検証リソースがあるCloudflareアカウントID |
| `STAGE_D1_ID` / `STAGE_KV_ID` | 専用リソースのID |
| `STAGE_WORKERS_SUBDOMAIN` | `.workers.dev` の直前のアカウントサブドメインだけ |
| `STAGE_MCP_CLIENT_ID` / `STAGE_MCP_REDIRECT_URI` | 通常は空欄。ChatGPTが接続固有の組を案内した場合だけ両方を設定 |

**Environment secrets**

| シークレット | 値 |
| --- | --- |
| `STAGE_CLOUDFLARE_API_TOKEN` | 検証を行うCloudflareアカウントに絞ったトークン（Workers Scriptsの編集、D1の編集、KVメタデータの参照） |
| `STAGE_GOOGLE_CLIENT_ID` / `STAGE_GOOGLE_CLIENT_SECRET` | 検証用クライアント |
| `STAGE_TEST_EMAIL` | 検証専用Googleアカウントの確認済みメールアドレス |
| `STAGE_BETTER_AUTH_SECRET` | 本番と別の十分な長さの無作為シークレット（32文字以上） |

## 3. 手動実行

準備PRをマージした後、[SubTrack MCP staging](https://github.com/yuu19/SubTrack/actions/workflows/mcp-staging.yaml) の **Run workflow → main** で `isolated_resources_confirmed` をオンにする。

本番のID、専用名に合わないリソース、空でも検証済みでもないD1を拒否する。専用D1に空のスキーマだけを初期化する。運用中のDBへの `db:push` や、既存のマイグレーション履歴の流用は行わない。途中で初期化が失敗し既存テーブルだけが残った場合は、**検証専用DB**の状態を見てから作り直す。成功時にGitHub ActionsのSummaryにMCP URLが出る。これはHTTP疎通確認で、OAuth実接続成功ではない。

## 4. 実接続の合格条件

1. [カスタムMCPを利用できるChatGPTワークスペース](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)で検証用MCP URLを入力する。公開ディレクトリには出さない。
2. 検証Googleアカウントでログインし、SubTrackの同意画面に想定のアカウントが表示されることを確かめる。
3. `get_profile` の永続ID、`preview_subscriptions` の架空候補の判定、登録ツールが表示されないことを確認する。
4. `/mcp-connect/disconnect` で連携を解除し、同じ接続から保護されたツールを利用できなくなることを確認する。
5. 実接続の日時と検証の結果だけを残す。シークレット、トークン、メール本文、個人データは残さない。ここまで確認してから承認付き契約登録PRへ進む。
