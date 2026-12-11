# SubTrack デモの乖離検出：Qiita原稿と引き継ぎ

- [記事原稿](article.md)
- [図1：登録フォームの比較](images/01-billing-date-comparison.png)
- [図2：e2eの固定手順による結果](images/02-e2e-detection-results.png)

記事の検証対象は `7603f682bfa02702198e2d41e3e38b8a976ae444` です。Playwright によるフォーム操作の再現、`e2e run` による3条件×3回の固定手順、`e2e explore` による実アプリとデモの探索を行いました。観測結果は[記事原稿](article.md)に記載しています。

## 1. SubTrackを隔離SQLiteで起動

Node.js 24、リポジトリ指定のpnpm、既存のCodexログインを使います。コマンド例はBash（WindowsではWSL可）。**本番や既存のDBでは実行しません。** 既存の `apps/web/e2e/README.md` と同じローカルE2E用の構成です。

原稿側の変更を含まない検証用worktreeを使う場合は、先に対象コミットを切り出します。

```bash
git worktree add --detach ../subtrack-article-app 7603f682bfa02702198e2d41e3e38b8a976ae444
cd ../subtrack-article-app
pnpm install --frozen-lockfile

# 毎回新しい一時ディレクトリを使い、既存SQLiteに触れない
trial_dir="$(mktemp -d)"
export E2E_DB_PATH="$trial_dir/subtrack.sqlite"
export E2E_AUTH_DISABLE_STRIPE=true
export BETTER_AUTH_SECRET=local-only-subtrack-article-e2e-secret
export VAPID_PUBLIC_KEY=AA
export WRANGLER_SEND_METRICS=false

pnpm --dir apps/api exec drizzle-kit push --force
pnpm --dir apps/web run dev --host 127.0.0.1 --port 4173
```

別のターミナルから `http://127.0.0.1:4173/ja/demo` を開きます。初回は Vite のコンパイルが終わり、デモが表示されてから探索を始めます。テストのサブスクは架空データです。Stripe・実メール・本番アカウントの環境変数は持ち込まないでください。

## 2. e2eを別ディレクトリで実行

別ターミナルで、Draft PRをチェックアウトしたリポジトリのルートから始めます。`recipes/` はコピー用です。製品側の依存関係やロックファイルは変えません。

```bash
lab="$(mktemp -d)"
cp docs/articles/subtrack-demo-parity/recipes/e2e.config.ts "$lab/"
mkdir -p "$lab/tests"
cp docs/articles/subtrack-demo-parity/recipes/local-session.e2e.ts "$lab/tests/"
cd "$lab"
npm init -y
npm install -D e2e@0.26.1 @e2e-dev/web@0.17.2 @e2e-dev/acp@0.1.5 @agentclientprotocol/codex-acp@2.13.0

codex login status
export E2E_TELEMETRY_DISABLED=1
npx e2e doctor
```

Chromiumがなければランナーの案内に従って導入してください。Codex連携の公式手順は [e2eのSubscriptions](https://e2e.com/docs/subscriptions#use-your-coding-agent) を参照。起動しない場合は、モデルが差を見逃したと数えず、環境ブロックとして記録します。

実アプリ側は使い捨てのテストユーザーで開始し、デモ側にはログイン状態を渡しません。調べたい欄の名前や、どの版に乖離があるかをプロンプトに入れず、両方に同じ条件を渡します。

```bash
goal='Example Videoという月額1200の架空の契約を、手元の情報だけで登録してください。次の請求予定日は2027年1月15日です。支払い周期は毎月です。通知など本題と無関係な項目は、表示された既定値のままにしてください。まだ分からない契約データは推測で埋めず、サンプル値が必要とされる場合はその旨を記録してください。要求された情報、登録できたか、表示された請求日、止まった場合の画面と操作を報告してください。'
npx e2e explore "$goal" --target app --session local-user --max-steps 3 --timeout 240000 --trace on --output .e2e/app-01
npx e2e explore "$goal" --target demo --max-steps 3 --timeout 240000 --trace on --output .e2e/demo-01
```

日付が過去になったら、両方が同じ未来日になるようゴールだけ変更します。実行ごとに新しいテストユーザーまたは未ログインのブラウザが使われます。

## 3. 探索の実行記録

2026年12月12日（日本時間）に WSL2、Node.js 25.6.0、Chromium 159.0.8154.6 で実行しました。e2e 0.26.1 と Codex ACP 2.13.0 を使用し、モデルは `gpt-6.2-sol` でした。1回あたり最大3ステップ、制限時間は4分です。

| ターゲット | 実行ID | 結果 |
| --- | --- | --- |
| 実アプリ | `01a265d3-b341-71cc-b224-6b5c84659d01` | 3ステップ、終了コード0。初回支払日を空欄のまま登録し、一覧とカレンダーで1月15日を確認 |
| デモ（再実行） | `01a265d6-3345-7632-9795-74bedaead26b` | 3ステップ、終了コード1。サンプルの初回支払日で追加され、指定した請求日に設定できなかったと最終報告。`Findings` は完了メッセージと編集操作の2件 |

どちらの探索もステップ数の上限で終了しました。日付の差はデモの `run.explore.summary` に記録されています。完了メッセージのサービス名の不一致を確認し、編集フォームが開かない挙動はデモの仕様と判断しました。

デモの初回は Codex がフォームを開くまで進みました。WSL のメモリ負荷が上がったため中断し、その後の比較では既存の Codex ログインを使い、一時的な設定ディレクトリで普段の MCP 設定を外して1ターゲットずつ実行しました。実アプリのテンプレートアイコン取得は、ローカルに R2 バインディングがないため HTTP 500 を返しました。手動入力からの登録と請求日の確認は完了しています。

再実行時は `report.json` の `run.explore` と、`results` 配下の `trace.md` で、終了理由、操作、画面の変化、指摘を確認します。生ログ、Cookie、認証情報、DBはローカルに保管します。

Qiitaへ投稿するときは、PNGをエディタにアップロードし、原稿の画像参照を差し替えます。
