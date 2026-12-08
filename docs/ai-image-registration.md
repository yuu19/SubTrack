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
4. OpenAI の専用プロジェクトで月額10ドルのハードリミットと8ドルの通知を設定します。サービス全体の初期枠は1日50回（`AI_IMAGE_DAILY_LIMIT`）、月1,000回（`AI_IMAGE_MONTHLY_LIMIT`）です。`AI_IMAGE_ENABLED` を `"true"` にして設定を反映します。いずれかの上限がゼロまたは未設定の場合は停止状態になります。

利用枠は UTC の日付で集計します。各ユーザーは1日3回までです。OpenAI に送信する直前に1回分を確保し、読み取り失敗も回数に含めます。料金は画像や出力量で変わるため、回数の上限と金額の上限は一致しません。前月以前のカウンターは翌月以降の次の読み取り時に削除します。

最初の100回を目安に、専用プロジェクトの利用額と試行回数を照合します。日次上限に繰り返し達し、月間費用の見込みが8ドル未満なら、日次上限の引き上げを検討します。

停止するには `AI_IMAGE_ENABLED` を `"false"` にして Worker に反映します。反映後は新しい読み取り要求を受け付けません。

## 請求メールから契約候補を作る

利用者は、サブスクの追加画面で複数の `.eml` ファイルを選べます。ブラウザ内で抜粋を作り、利用者が確認して送信した本文から契約候補を抽出します。候補を選ぶと登録フォームが開きます。内容を修正し、1件ずつ登録できます。

API Worker で `AI_EMAIL_ENABLED` を `"true"` にすると利用できます。OpenAI のキーと読み取り上限は画像からの自動入力と共通です。メール1回の検出は、ファイル数にかかわらず共有の利用枠を1回消費します。
