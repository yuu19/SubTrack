# 契約画像からの自動入力を有効にする

初期状態では画像入力は停止しています。手入力は引き続き利用できます。

1. 対象の Cloudflare アカウントと D1 データベース名を確認します。以下のコマンドは本番の `dishpage-database` を対象とします。
2. `subscription_image_daily_usage` が未作成なら、この PR の SQL を適用します。プロジェクトの Drizzle journal はこの SQL を含みません。

   ```sh
   pnpm exec wrangler d1 execute dishpage-database --remote --file migrations/0028_subscription_image_quota.sql
   pnpm exec wrangler d1 execute dishpage-database --remote --command "PRAGMA table_info(subscription_image_daily_usage)"
   ```

   `day` と `account_key` が複合主キーで、`attempts` が整数であることを確認します。
3. 停止状態で Worker をデプロイし、Worker シークレット `OPENAI_API_KEY` を設定します。
4. API の利用予算をもとに、`wrangler.toml` の `AI_IMAGE_DAILY_LIMIT` と `AI_IMAGE_MONTHLY_LIMIT` にサービス全体の呼び出し回数を正の整数で設定します。`AI_IMAGE_ENABLED` を `"true"` にして設定を反映します。いずれかの上限がゼロまたは未設定の場合は停止状態になります。

利用枠は UTC の日付で集計します。各ユーザーは1日3回までです。OpenAI に送信する直前に1回分を確保し、読み取り失敗も回数に含めます。料金は画像や出力量で変わるため、回数の上限と金額の上限は一致しません。前月以前のカウンターは翌月以降の次の読み取り時に削除します。

停止するには `AI_IMAGE_ENABLED` を `"false"` にして Worker に反映します。反映後は新しい読み取り要求を受け付けません。
