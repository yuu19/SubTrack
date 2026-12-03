# SubTrack: Web / API Worker の切り替え

## 役割と公開URL

- 既存の `dishpage` Worker と `subtracknotify.com` は Web 側に残す。ローカライズ済みページ、SEO用URL、Better AuthとStripeの既存URLは変更しない。
- `subtrack-api` は Service Binding 専用。workers.dev と preview URL を無効化し、カスタムドメイン・ルートを設定しない。D1/R2/KV、OAuth・Stripe・通知のシークレットは API Worker のみが持つ。Web は `/api/*` と既存CSV取得を同じオリジンで中継する。型付きのSSR/Form Action RPCは外部公開しない。既存のBetter Authセッションを要する `/api/v1` は契約一覧・作成/更新/解約/再開/削除、カレンダー、分析を同じAPIサービスから提供する。ネイティブのログインUIやアプリ内課金は追加しない。
- Better Auth のURL・シークレット、GoogleのコールバックURL、Stripeの登録済みWebhook URLと署名シークレットを維持する。別のStripeプロジェクトや別環境の値を使わない。
- D1/R2/KV は既存IDを再利用する。DrizzleスキーマとSQLは移動のみ。ローカルE2Eは隔離SQLiteに現在のスキーマを生成するため、本番マイグレーション履歴の検証にはならない。
- 管理者の Basic 認証・IP制限・TOTP・ロック判定は API に残し、Webの運用APIはサーバー側で再確認する。画像抽出は既存どおり既定無効。必要な場合は別途設定し、クォータと開示を確認する。

## 初回の本番公開（PR作成作業の範囲外）

1. 本番D1のバックアップ、既存マイグレーション台帳と実スキーマを照合する。既存SQLを一括再適用しない。未適用分は別途確認し承認された方法で適用する。既存本番のWeb版・Cronスケジュールと切り戻すバージョンを記録する。
2. `Deploy SubTrack Workers` を main で手動実行し `bootstrap` を選ぶ。APIを先に配備（Cron停止）、Webを後で配備（旧Cronコードを除去しトリガーを空にする）。必要なGitHub環境のシークレット、Cloudflareの既存ルートと資産バインディングを確認する。PR更新・マージでは自動公開しない。
3. 健全性を確認する。既存の `/ja`、`/en`、sitemap、サインイン、既存セッション、Google callback、管理者MFA、Stripeの署名検証、CSV取得。実課金や顧客への送信を伴う確認は行わず、Stripeのテスト環境で検証する。
4. 旧Web WorkerのCronトリガーが消えたことをCloudflareで確認し、伝搬を待つ（最大15分）。それから `enable-cron`。APIにのみ毎時のトリガーがあり、両方の通知ジョブが動くことをログで確認する。
5. 通常の次回公開は `normal`。切り戻し時は最初にAPIのCronを無効化し、その停止を確認してから旧Web版と旧Cronを復元する。DBを巻き戻したり消したりしない。

## 開発と検証

- `pnpm install --frozen-lockfile`、`pnpm db:push`、`pnpm dev`。`dev` は Web とループバック限定の API プロセスを起動する。既定で Web の `apps/web/local.db` を使用する。
- `pnpm check`、`pnpm test:server`、`pnpm test:e2e`、`SUBTRACK_LOCAL_CHECK=true WRANGLER_SEND_METRICS=false pnpm build`。Workerのビルドはdry-runで、外部サービスへの書き込みは行わない。
- `pnpm preview` はWeb/APIのWrangler構成を使う。Cloudflareのバインディング・実シークレットを不要とする通常E2Eと、D1/R2の動作検証を区別する。

## 公開JSON APIと監視

- `/api/v1/subscriptions` は GET / POST、`/api/v1/subscriptions/:id` は GET / PATCH / DELETE。解約・再開は `POST /api/v1/subscriptions/:id/cancel` と `.../reactivate`。カレンダー・分析は `GET /api/v1/calendar` と `GET /api/v1/analysis`。認証は既存のBetter Authセッションを使用する。ブラウザ以外へのログイン連携は別作業。
- ZodでJSONを検証し、通常のJSONとHTTPステータスで返す。失敗形式は `{ "error": { "code": "...", "message": "..." } }`。日付はISO文字列。未認証は401、本人以外の契約は存在しない契約と区別せず404。非公開のWeb RPCだけが画面向けのシリアライズを使う。
- Web WorkerとAPI Workerから、同じリクエストIDを用いてSentryで検索できる。API側は `SENTRY_API_DSN` を優先し、未設定時は既存の `SENTRY_DSN` を使う。送信するエラーからリクエスト本文・認証情報などを除外する。本番で有効化した後はスクラブの結果と両Workerのタグを確認する。
- `Worker Service Binding integration` は本番向けのビルド2本をローカルWorkerdで実行する。隔離D1のみを使用し、外部通信を禁止する。Cookie付きSSRとネイティブ向けJSON APIの両方を検証する。

## 契約作成の同時実行と再送

- 無料プランの有効な契約は最大5件。作成と再有効化は、空き枠の判定を含めた単一のDB書き込みで実行する。
- `POST /api/v1/subscriptions` は任意の `Idempotency-Key` ヘッダーに対応する。通信エラーで結果が不明な場合は、同じキーと同じJSONで再送する。同じアカウントで同じキー・入力なら既存の契約を201と同じLocationで返す。異なる入力での再利用は409、作成済みの契約が後に削除された場合は410。新規作成には新しいキーを使う。キーの平文はDBに保存しない。
- **新APIの本番デプロイ前に、追加の `apps/api/migrations/0030_subscription_create_idempotency.sql` の適用が必要。** バックアップ、既存D1名、台帳とスキーマを照合し、過去のマイグレーションを一括再実行せずに、0030のみを承認された手順で適用する。デプロイワークフローはトリガーの存在を読み取り確認し、未適用なら停止する。このPRでは本番D1を変更しない。
- ローカルの `pnpm db:push` はSQLiteのスキーマ反映後、同じ0030から作成トリガーを読み込む。リモートD1には接続しない。
