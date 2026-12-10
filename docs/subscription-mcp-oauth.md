# 読み取り専用のSubTrack MCP（隔離環境向け）

PR #79のローカル専用サーバーはそのまま利用できます。本機能は別の入り口で、既存Googleログインを使って、ChatGPTに本人の契約候補の照合を許可します。契約の登録・編集・削除と一覧取得、Gmailの読み取りは実装しません。

## アクセス制御

- Web Workerは `/api/mcp`、OAuthエンドポイントとウェルノウンURLを既存のService Bindingに転送するだけです。API WorkerにのみD1を接続します。フォーム形式の機械向けToken/Revoke POSTだけはWeb Worker入口でCookieを除いて直接転送し、SvelteKitの通常フォーム用CSRF保護は変更しません。
- Better Auth MCP/CIMDがOAuthメタデータ、S256 PKCE、署名済みのログイン継続・同意、コード交換と失効を担当します。OAuthクライアント文書とコールバックをそれぞれ1つに固定し、任意のURL・リダイレクト・クライアント動的登録を許可しません。 公開CIMD文書では複数形の対応方式があればこれを優先し、旧形式では単数形を確認します。検証環境では `none` のみを公示し、`private_key_jwt` や鍵の取得は有効にしません。
- `mcp:profile` は連携中のアカウントの永続ID・名前・メールアドレス、`mcp:preview` は入力済みの構造化候補の検証と本人の既存契約との照合のみに使います。既存契約の内容・IDや照合用の一覧は返しません。プレビューを永続化しません。
- アクセストークンはJWTではなくハッシュで保存する不透明トークンです。APIは固定オリジンの認可サーバーが発行したD1レコード、対象リソース、有効期限、クライアント、現行の同意・セッション・スコープを毎回検証します。ユーザーIDはリクエストから受け付けません。トークン有効期限は10分、リフレッシュトークンは発行せず、期限後は再認可が必要です。
- 連携解除はSubTrackにログインした状態で `/mcp-connect/disconnect` から行います。同意の削除時はD1トリガーが同じユーザー・クライアントのトークンと未交換の認可コードを同時に削除します。OAuth失効エンドポイントは対象のアクセストークンを失効できます。解除後、再連携しても古いトークンは復活しません。
- OAuth画面とMCP応答はキャッシュしません。エラーにトークンや候補を含めず、ログに出力しません。検証に実メール、実契約、実決済は使わないでください。

## ChatGPTでの接続確認（実行は別途）

1. 公開可能なHTTPSの検証用Web Workerと非公開API Worker、**専用D1/KV**を用意します。Google OAuthクライアントにも検証オリジンのコールバック `/api/auth/callback/google` を登録します。通常の利用アカウントではなく専用テストアカウントを使用します。
2. 専用D1に基礎スキーマを用意し、追加の `0033_readonly_mcp_oauth.sql` を一度適用します。7つのOAuthテーブル、インデックス、解除トリガーを確認してください。既存行を更新・削除するマイグレーションではありません。本番DBには適用しません。旧Drizzleジャーナルや歴史的D1ファイルを本番へ一括適用しないでください。
3. 接続先として HTTPS の `<検証Webオリジン>/api/mcp` を用意し、ChatGPTの対応ワークスペースでカスタムMCP設定を作成します。管理画面の **CIMD URLとコールバック** をそのまま控え、API Workerに `MCP_CLIENT_ID`、`MCP_REDIRECT_URI` として設定します。 `MCP_ORIGIN` は末尾スラッシュなしの検証Webオリジンです。これらを用意した検証環境でのみ `MCP_ENABLED=true` にします。本番設定はデフォルトの `false` のままです。
4. `/.well-known/oauth-protected-resource/api/mcp` と `/.well-known/oauth-authorization-server/api/auth` が言語リダイレクトなしで取得でき、後者が S256 とCIMDを公示することを確認します。メンテナンス中はプロトコルURLをログイン画面にリダイレクトせず、503を返します。
5. ChatGPTから接続し、Googleログイン、本人アカウントが表示される同意画面、`get_profile`、架空データでの `preview_subscriptions` を順に確認します。解除後は同じトークンを拒否することを確かめます。追加・編集・削除用ツールは表示されません。

[OpenAIのOAuth接続仕様](https://developers.openai.com/plugins/build/auth) · [Better Auth MCP](https://better-auth.com/docs/plugins/mcp) · [Better Auth CIMD](https://better-auth.com/docs/plugins/cimd)

実際のChatGPT接続可否はワークスペースと検証環境に依存します。ローカルのHTTP成功やCI成功を、実際のGoogle同意・ChatGPT接続・本番公開の証拠に置き換えないでください。
