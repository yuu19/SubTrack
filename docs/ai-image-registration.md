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
4. OpenAI の専用プロジェクトの Limits で月額上限を10ドル、通知を8ドルに設定し、**Enforce a hard limit** を有効にします。反映に時間差があるため、利用額は設定額をわずかに超えることがあります。[OpenAI の支出上限の設定手順](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform)サービス全体の初期枠は1日50回（`AI_IMAGE_DAILY_LIMIT`）、月1,000回（`AI_IMAGE_MONTHLY_LIMIT`）です。GitHub の `production` 環境の変数 `AI_IMAGE_ENABLED` を `"true"` にし、デプロイします。いずれかの上限がゼロまたは未設定の場合は停止状態になります。

利用枠は UTC の日付で集計します。各ユーザーは1日3回までです。OpenAI に送信する直前に1回分を確保し、読み取り失敗も回数に含めます。料金は画像や出力量で変わるため、回数の上限と金額の上限は一致しません。前月以前のカウンターは翌月以降の次の読み取り時に削除します。

最初の100回を目安に、専用プロジェクトの利用額と試行回数を照合します。日次上限に繰り返し達し、月間費用の見込みが8ドル未満なら、日次上限の引き上げを検討します。

停止するには GitHub の `production` 環境の変数 `AI_IMAGE_ENABLED` を `"false"` にしてデプロイします。反映後は新しい読み取り要求を受け付けません。

## 請求メールから契約候補を作る

利用者は、サブスクの追加画面で複数の `.eml` ファイルを選べます。ブラウザ内で抜粋を作り、利用者が確認して送信した本文から契約候補を抽出します。候補を選ぶと登録フォームが開きます。内容を修正し、1件ずつ登録できます。

長いメールは、料金や更新に関係する箇所を優先して抜粋します。省略した場合は送信前の画面に表示します。料金改定や解約は、利用者の請求タイムゾーンでの当日を基準に扱います。

### 本番で有効にする

GitHub の `production` 環境で、画像は `AI_IMAGE_ENABLED`、メールは `AI_EMAIL_ENABLED` を設定します。どちらも未設定なら無効です。デプロイ時に毎回その値を API Worker へ反映します。利用には、事前に API Worker に OpenAI のキー（`OPENAI_API_KEY`）を設定してください。読み取り上限は画像とメールで共通です。メールを複数まとめて検出しても、共有の利用枠を1回消費します。

### 実モデルで抽出結果を確認する

評価用の OpenAI API キーを実行環境の `OPENAI_API_KEY` に設定し、`pnpm --filter @subtrack/api evaluate:email-drafts` を実行します。架空のメールだけを使い、本番と同じモデル・指示文・出力検証で契約候補を確認します。

長いメールの料金、値上げや解約の適用日前後、日本語の年額更新通知、英語のHTML領収書と初月割引、単発購入などを評価します。通貨が曖昧な場合や請求日が記載されていない場合に、値が空欄になることも確認します。ブラウザテストでは、架空の `.eml` を取り込んだ抜粋と、評価コマンドが送信する内容を照合します。

契約候補は、プラン名、前回支払日、契約開始日、無料体験終了日を含む12項目すべてを照合します。複数のメールを取り込むケースでは、同じ契約の集約、別プランの区別、単発購入の除外を確認します。候補の順序は合否に影響しません。通常のCIでは、OpenAIの応答をモックし、コマンドの終了コードと合否表示を確認します。

評価コマンドは各ケースの合否を表示し、不一致やAPIエラーがあれば失敗します。呼び出しにはAPI利用料がかかります。

#### GitHub Actions から実行する

1. GitHub リポジトリの Environments で `email-draft-evaluation` を作成し、実行できるブランチを `main` に設定します。評価用の OpenAI プロジェクトで発行したキーを、環境のシークレット `EMAIL_DRAFT_EVALUATION_OPENAI_API_KEY` に登録します。
2. ワークフローが `main` に反映されたら、Actions の **Email draft model evaluation** を開きます。**Run workflow** で `main` を選んで実行します。
3. 実行結果の **Summary** でケースごとの合否を確認します。評価コマンドが失敗しても、実行できたケースの結果は Summary に表示されます。
