# SubTrack デモの乖離検出：Qiita原稿と引き継ぎ

- [記事原稿](article.md)
- [図1：登録フォームの比較](images/01-billing-date-comparison.png)
- [図2：e2eの固定手順による結果](images/02-e2e-detection-results.png)

記事の検証対象は `7603f682bfa02702198e2d41e3e38b8a976ae444`。Playwrightによる再現と、モデルなしの `e2e run` による現行相当・修正対照・追加の乖離の比較は実施済み。モデルを使う `e2e explore` は環境の制約で未検証。以下は手元で追加検証するための手順です。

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

ローカルの `/ja/demo` を開けることを確認します。テストのサブスクは架空データです。Stripe・実メール・本番アカウントの環境変数は持ち込まないでください。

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
npx e2e explore "$goal" --target app --session local-user --max-steps 3 --timeout 240000 --output .e2e/app-01
npx e2e explore "$goal" --target demo --max-steps 3 --timeout 240000 --output .e2e/demo-01
```

日付が過去になったら、両方が同じ未来日になるようゴールだけ変更します。実行ごとに新しいテストユーザーまたは未ログインのブラウザが使われます。

## 3. 結果を原稿へ反映

- [ ] 対象SHA、e2eのバージョン、モデル、実行日、ケースごとの反復回数を残す。
- [ ] 現行版の結果を人間が画面で再確認する。修正した対照や仕込んだ乖離も試した場合は、ローカル版ごとに検出・見逃し・誤検出・起動失敗を分ける。
- [ ] 各出力ディレクトリの `report.json` とスクリーンショットはローカルで確認し、原稿・PRには必要な観測と切り抜きだけを入れる。生ログ、Cookie、認証情報、DB、実アカウント情報はコミットしない。
- [ ] AIによる検出結果が取れたら、[記事原稿](article.md)の「AIによる検出とは分けて考える」を更新する。固定手順の3条件×3回と、AIの実行結果を混ぜない。
- [ ] QiitaではPNGをエディタへアップロードし、原稿内の相対画像参照を差し替える。この記事からSubTrackのソースを開かなくても内容が分かるようにする。
