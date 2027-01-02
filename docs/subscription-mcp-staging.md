# SubTrack MCPを隔離環境で接続確認する

PRと夜間の自動検証では、架空アカウントとローカルのMiniflareを使う。実Stagingへの反映は手動操作に限定する。GoogleとChatGPTの実接続は公開前や認証変更時に別途確認する。

## ローカルとCIでの自動検証

Node.js 24.8以上の24系とpnpm 10.34.5を使い、リポジトリ直下で実行する。

```sh
pnpm install --frozen-lockfile
SUBTRACK_LOCAL_CHECK=true WRANGLER_SEND_METRICS=false pnpm build
pnpm --dir apps/api exec vitest run src/mcp
pnpm test:mcp:browser
```

初回にe2e.comのWebエンジンがChromiumを取得する。Linuxでライブラリも必要な場合は `pnpm --dir apps/web exec e2e-web install chromium --with-deps` を使う。Firefoxで再現するには `MCP_ENGINE=firefox pnpm test:mcp:browser` を実行する。Webや共有コードを更新したら再ビルドする。

- 各ケースでWebとAPIのWorker、D1、KVを作り直す。ローカルの一時サーバーがビルド済みの画面を配信し、架空セッションをWorkerへのリクエストに付ける。PWAのオフラインキャッシュは無効。実Google、Stripe、メール、本番D1は使わない。
- e2e.comのSDKで5件から4件の選択、推定請求日の確認、料金の補完、入力エラーと修正、登録後の再読み込みを行う。無料枠の残り1件と0件、Premiumの4件と20件、英語の1件も検証する。MCP応答とD1の保存値、再試行、期限切れ、Cron、連携解除と再接続を確認する。別ユーザーの拒否と応答喪失後の再試行はAPIテストでも検証する。
- `review` では承認直後に連携設定を開き、ブラウザで一度戻って同じ承認結果を確認する。`slow-approval` では応答を保留し、10回連打しても承認リクエストが1件であることを確認する。幅640pxでCSSのズームを200%にした承認画面と登録結果の横はみ出しを検査し、画面を保存する。`lost-response` では承認処理後に通信を切り、再送が無効になり再読み込みで承認済みと分かることを確認する。
- main向けPRとmainへのpushではChromium、毎日02時23分（日本時間）にはFirefoxも実行する。固定テストはモデルやAPIキーを使わない。`apps/web/test-results/mcp/` に画面と各ケースのJSONを保存する。時間は表示、承認、登録のミリ秒単位の実測値で、合否の閾値は設けていない。CIはログを含め7日間保存する。

### AIによる探索

AIはスマホ幅の承認画面で候補を編集・承認し、「登録結果を確認」で0件、「登録結果を更新」で4件と表示されることを確認して終了する。どちらの画面でも選択した4件の状態と、除外したTestStorageが表示されないことを確認する。登録の実行、DB照合、同一バッチの再試行はNode側が担当する。承認ボタンの連打と連携設定への往復は固定テストで検証する。探索用サーバーでは連携設定・解除の経路を許可しない。

探索の承認と登録は別の操作である。承認APIの204を検知しても書き込みはまだ行わず、最初の「登録結果を確認」で承認済み・登録未確認の実画面を返す。その後、Node側の検証専用MCPクライアントが、同一バッチの承認内容（所定の4件、TestStorageを除外、TestAIは3,000円）とテストアカウントをGETで照合し、既存の `create_subscriptions` を呼ぶ。以降の結果読み取りはその処理の完了を待つ。登録結果、D1の実保存値、同一バッチの再試行が一致することも検証する。誤った承認内容や失敗時にテストコードが候補を修正したり、追加登録したりしない。CookieとMCPトークンはNodeだけに保持し、探索側に登録用の新しいHTTP経路を公開しない。本番の承認操作が自動で登録する仕様には変わらない。

`explore-bridge` 固定ブラウザテストは同じ連携処理で未登録から登録完了までをモデルなしで再現する。`explore-bridge-http` は実WorkerとD1、HTTP応答で同じ処理を検証する（ブラウザ操作は含まない）。ブラウザを入手できない環境では、Webをビルド後に `MCP_BROWSER=bridge-http node scripts/mcp-staging-local.mjs` で読み取り専用・書き込み有効の基礎テストとHTTPケースだけを実行できる。承認後の確認と結果更新はページ内で行い、更新後も操作ボタンが残るならフォーカスを維持し、消えたら結果見出しへ移す。

リポジトリのActions secret `MCP_EXPLORE_OPENAI_API_KEY` を設定すると、毎晩mainで固定テスト後に `e2e explore` が最大12ステップ実行される。未設定時は警告を出して夜間の探索だけを省略する。手動の場合は **SubTrack MCP staging → Run workflow → main** で `explore` だけをオンにする。手動探索はキーがない場合に失敗する。モデルの既定値は `gpt-6.1-terra` で、Actions variable `MCP_EXPLORE_MODEL` で変更できる。

Actions の実行画面で **Summary → MCP承認画面のAI探索** を開くと、操作の成功件数、終了理由、問題候補と警告、再現手順を確認できる。定期実行が成功していても、キー未設定なら「未実施」と表示される。「要確認」の場合は操作記録と登録の検証結果を読む。分類は `PASS`（正常終了、全ステップ成功、指摘なし、登録検証と結果画面取得）、`FINDING`（問題候補あり）、`BLOCKED`（操作不可または承認内容の不一致）、`INCONCLUSIVE`（目標未達・時間切れなど）、`ERROR`（モデル・実行基盤・登録照合の異常）とする。複数のシグナルがあるときは基盤エラーを優先し、指摘内容も残す。CLIの終了コードと全ステップ成功を求めるCI条件は維持する。AIの指摘は再現を確認するまで問題候補として扱う。

ローカルでは `OPENAI_API_KEY` を環境変数に設定して `pnpm test:mcp:explore` を実行する。画面の観測情報がモデル提供元に送られ、利用料金が発生する。架空データ専用とし、実アカウントや個人情報は使わない。結果は `exploration/report.json`、実際の登録確認状態を示す `explore.json` と配下の操作記録で確認し、再現できた問題は固定テストに追加する。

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

## 4. 実Stagingでの自動検証

**専用の未連携アカウントを用意する。** 実行中はこのアカウントを他の端末やChatGPTで操作しない。許可済みの確認済みメール、SubTrackユーザーID、有効な検証用 `premium_lifetime`、書き込みプレビュー、マイグレーション0034を確認する。既存の連携がある場合は停止する。プラン変更や既存の連携解除を準備処理として行うことはない。

GitHubの `mcp-staging` Environment に次のSecretsを追加する。デプロイ用の認証情報と分け、Environmentの対象ブランチをmainに限定する。認証情報はチャット、リポジトリ、ログに貼らない。

| Secret | 用途 |
| --- | --- |
| `STAGE_E2E_ORIGIN` | 検証用WebのHTTPSオリジン。末尾にスラッシュを付けず、生成されるworkers.devの接続先と一致させる |
| `STAGE_E2E_USER_ID` | 検証用SubTrackユーザーのID |
| `STAGE_E2E_SESSION` | 検証専用アカウントの有効なSubTrackセッション。署名済みの `__Secure-better-auth.session_token` の値のみ。期限切れ時に再認証して更新する。GoogleのCookieやChatGPTのトークンは使用しない |
| `STAGE_E2E_D1_TOKEN` | 検証専用CloudflareアカウントのD1参照・編集に限定したトークン。登録結果の照合と今回のテストデータの削除に使用する |

### 手元のPCからSecretsを登録する

`scripts/setup-staging-secrets.py` を手元に保存し、GitHub CLIで `yuu19/SubTrack` のEnvironmentを管理できるアカウントにログインする。Python 3.10以上を推奨。Windowsでは `python3` を `python` に読み替える。

```sh
gh auth login
python3 -m pip install playwright
python3 -m playwright install chromium
python3 setup-staging-secrets.py --with-session --apply
```

未登録の項目を設定する。D1用トークンとメールアドレスは端末で非表示入力する。表示された接続先と登録先を確認して `mcp-staging` と入力する。新しいChromiumで5分以内に検証専用Googleアカウントのログインを行う。Google側が自動ブラウザを拒否した場合は中止する。設定中のセッション値をログや設定ファイルに出力しない。実行後はブラウザを閉じる。登録先は固定で、既存のSecret値は読み出せない。GitHubへの書き込みは1件ずつ行うため、途中で止まった場合は登録状況を確認する。

他の3項目が登録済みなら、次のコマンドでセッションだけを初回登録または更新できる。D1用トークンの再入力は不要。メールアドレス、Stagingの許可状態、未連携であること、セッションの残り時間を確認する。既存のユーザーIDとの照合は実Staging検証開始時に行う。

```sh
python3 setup-staging-secrets.py --session-only --replace --apply
```

`--apply` を外すとGoogleログインやGitHubへの登録は行わない。従来の `--apply` 単独ではセッション以外の3項目だけを対象とする。

### 検証を開始する

- **デプロイせずに実行**する場合は Run workflow → main で `live_only` だけをオンにする。
- **デプロイ後に自動実行**する場合はリポジトリ変数 `MCP_LIVE_AFTER_DEPLOY=true` を設定する。手動の書き込みプレビューデプロイ成功後に実行する。Environmentに承認者がいる場合は承認を待つ。
- **手元でGoogle認証して実行**する場合は、上記の接続先とユーザーID、既存の `STAGE_CF_ACCOUNT_ID`、`STAGE_D1_ID`、`STAGE_KV_ID`、`STAGE_WORKERS_SUBDOMAIN`、必要ならクライアントIDとコールバックの組を環境変数に設定する。検証用メールを `MCP_STAGING_TEST_EMAIL`、D1用トークンを `CLOUDFLARE_API_TOKEN` に設定する。`STAGE_E2E_SESSION` は空にして次を実行し、開いた画面で5分以内にGoogleログインを完了する。セッションはメモリ内で利用する。

```sh
STAGE_E2E_ENABLED=true STAGE_E2E_INTERACTIVE=true pnpm test:mcp:live
```

検証クライアントはStagingに設定済みの公開クライアントのOAuthフローをPKCE付きで再現し、検証用アカウントで同意処理を行う。ChatGPTへのリダイレクトは実行しない。390×844のChromiumで架空の20件を承認し、MCP登録と再送、画面、D1の全件を照合する。連携解除後の401と再認可後の旧バッチ拒否を検証する。実行ごとのサービス名と登録キーが一致するテスト行を削除し、対応する登録履歴を片付ける。

別の候補を発行して約15分後の404を確認し、毎時15分の次の削除予定時刻から最大10分待つ。連携が維持されている状態でD1から候補が消えたことを確認する。Cronの実行ログは取得しない。最後にテスト用の連携を解除する。通常の所要時間は約15〜85分。開始時点でセッションの残り有効期間が100分未満なら再認証する。トークン交換前に認可コードと連携IDを照合し、交換失敗時にも同じ連携のみ解除する。他の有効な認可コードやトークン、別の下書きがある場合は解除を中止する。強制停止や通信障害時は検証用アカウントに残った連携や `MCP-QA-` で始まる行を確認する。

実Stagingの記録は `test-results/mcp-live/report.jsonl` に工程、件数、経過時間だけを保存する。個人情報の映り込む可能性があるスクリーンショットは保存しない。PRの `staging-rehearsal` は同じ処理をMiniflare上で実行し、時計とCloudflare APIを模擬する。

## 5. 実ChatGPTでの合格条件

1. [カスタムMCPを利用できるChatGPTワークスペース](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)で検証用MCP URLを入力する。公開ディレクトリには出さない。
2. 検証Googleアカウントでログインし、SubTrackの同意画面に想定のアカウントが表示されることを確かめる。
3. `get_profile` の永続ID、`preview_subscriptions` の架空候補の判定、権限と利用可能なツールがプレビュー設定に一致することを確認する。
4. `/mcp-connect/disconnect` で連携を解除し、同じ接続から保護されたツールを利用できなくなることを確認する。
5. ChatGPTで再接続し、必要なGoogle認証・権限承認を行う。再度 `get_profile` を呼び、同じアカウントであることを確認する。検証の日時と合否だけを残す。
