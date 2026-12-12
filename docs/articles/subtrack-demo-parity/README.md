# SubTrackの実アプリとデモで `e2e explore` を再実行する

同じ架空の契約を、ローカルで起動した実アプリとデモに追加します。実アプリはテストユーザーでログインし、デモは未ログインのまま開きます。エージェントには同じ依頼を渡し、登録の成否と、一覧やカレンダーの請求日を比べます。経緯と画面は[記事原稿](article.md)で確認できます。

## 始める前に

Git、Node.js、npm、リポジトリ指定のpnpm、ログイン済みのCodex CLIを用意します。コマンド例はBash用です。実行記録はWSL2とNode.js 25.6.0で取得しました。

本番用の環境変数を取り込んでいないターミナルを使います。実アプリはローカルのSQLiteに使い捨てのテストユーザーを作成します。ここで使うSQLiteは新規ファイルです。

### 原稿と設定ファイルを手元に用意する

SubTrackをクローン済みで、`origin` が `yuu19/SubTrack` を指している場合は、リポジトリのルートから次を実行します。すでにPR #84のブランチをチェックアウトしている場合は、そのディレクトリを以降の「原稿側のルート」として使えます。

```bash
git fetch origin refs/pull/84/head
git worktree add --detach ../subtrack-article-pr84 FETCH_HEAD
cd ../subtrack-article-pr84
```

原稿側の `docs/articles/subtrack-demo-parity/recipes/` に、比較先のURLを指定する `e2e.config.ts` と、テストユーザーでログイン済みの状態を作る `local-session.e2e.ts` が入っています。

## 1. ターミナルAでSubTrackを起動する

原稿側のルートから、記事で動作を確認したコミットを別ディレクトリに切り出します。新しいSQLiteにテーブルを作成し、実アプリとデモを同じローカルサーバーで起動します。環境変数 `E2E_AUTH_DISABLE_STRIPE` は、テストユーザーの登録時にStripeの顧客を作成する処理を止めるためのものです。

```bash
git worktree add --detach ../subtrack-article-app 7603f682bfa02702198e2d41e3e38b8a976ae444
cd ../subtrack-article-app
pnpm install --frozen-lockfile

trial_dir="$(mktemp -d)"
export E2E_DB_PATH="$trial_dir/subtrack.sqlite"
export E2E_AUTH_DISABLE_STRIPE=true
export BETTER_AUTH_SECRET=local-only-subtrack-article-e2e-secret
export VAPID_PUBLIC_KEY=AA
export WRANGLER_SEND_METRICS=false

pnpm --dir apps/api exec drizzle-kit push --force
pnpm --dir apps/web run dev --host 127.0.0.1 --strictPort --port 4173
```

ブラウザで `http://127.0.0.1:4173/ja/demo` を開き、「登録済みサンプル」が表示されるまで待ちます。初回はViteのコンパイルに時間がかかることがあります。次の手順に進む間も、ターミナルAのサーバーは起動したままにします。

## 2. ターミナルBで探索ツールを準備する

ターミナルBを**原稿側のルート**で開きます。設定ファイルを一時ディレクトリにコピーし、そこでe2eとCodex連携パッケージをインストールします。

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

`codex login status` でログイン済みと表示され、`e2e doctor` に `app` と `demo` の設定とChromiumが表示されれば、探索を開始できます。Chromiumが見つからなければ、ランナーの案内に従ってインストールします。Codexとの接続は探索の開始時に行われます。 [e2eのCodex連携手順](https://e2e.com/docs/subscriptions#use-your-coding-agent)

## 3. 同じ依頼で実アプリとデモを順に探索する

引き続きターミナルBで実行します。実アプリの `--session local-user` は、探索の前にテストユーザーを作り、そのログイン状態でブラウザを開く指定です。デモは新しい未ログインのブラウザで開きます。初回支払日の扱いはエージェントに教えず、手元の契約情報と、報告してほしい内容を伝えます。

```bash
goal='Example Videoという月額1200の架空の契約を、手元の情報だけで登録してください。次の請求予定日は2027年1月15日です。支払い周期は毎月です。通知など本題と無関係な項目は、表示された既定値のままにしてください。まだ分からない契約データは推測で埋めず、サンプル値が必要とされる場合はその旨を記録してください。要求された情報、登録できたか、表示された請求日、止まった場合の画面と操作を報告してください。'
npx e2e explore "$goal" --target app --session local-user --max-steps 3 --timeout 240000 --trace on --output .e2e/app-01
npx e2e explore "$goal" --target demo --max-steps 3 --timeout 240000 --trace on --output .e2e/demo-01
```

依頼文には実行日より先の日付を指定します。2027年1月15日が当日か過去の日付なら変更します。両方のコマンドで同じ `goal` を使います。

## 4. 最終報告と操作記録を読む

出力先はターミナルBで作成した一時ディレクトリ内の `.e2e/app-01` と `.e2e/demo-01` です。各出力先の `report.json` と `results` 配下の `trace.md` を次の順に確認します。

1. `run.explore.ended` で、ステップ数や時間の上限、中断などの終了理由を確認します。ログインやブラウザ起動の失敗で操作に進めなかった場合は、ターミナルのエラーを確認し、環境の問題として記録します。
2. `run.explore.summary` で登録の成否と請求日を読みます。`trace.md` を開き、どの欄に入力し、どの日付が画面に出たかを照合します。
3. `run.explore.findings` の指摘を、操作記録や画面、デモの仕様と突き合わせます。今回、請求日の差は最終報告に記録されました。終了コードや指摘件数だけでは、その差は分かりません。

操作記録を共有するときは必要な観測を抜き出し、Cookie、認証情報、DBを含む生の出力はローカルに保管します。確認が終わったらターミナルAで `Ctrl+C` を押してサーバーを終了します。

## 記事で使った実行記録

2026年12月12日（日本時間）に、WSL2、Node.js 25.6.0、Chromium 159.0.8154.6で実行しました。e2e 0.26.1、Codex ACP 2.13.0、モデル `gpt-6.2-sol` を使用しました。比較に使った両実行は、制限時間4分の範囲内で最大3ステップに達して終了しました。

| 対象 | 実行ID | 観測結果 |
| --- | --- | --- |
| 実アプリ | `01a265d3-b341-71cc-b224-6b5c84659d01` | 終了コード0。初回支払日を空欄のまま登録し、2027年1月15日を確認 |
| デモ（再実行） | `01a265d6-3345-7632-9795-74bedaead26b` | 終了コード1。フォームから一覧への追加は完了。一覧では2026年6月24日、2027年1月のカレンダーでは24日に表示。完了メッセージと編集操作について2件の指摘 |

表の終了コードは探索コマンド全体の結果です。登録できたかどうかは、最終報告と画面で確認しました。

デモの初回はフォームが開いた段階でWSLのメモリ負荷が上がり、中断しました。中断後は1ターゲットずつ実行しました。このときの環境対処として、一時的なCodex設定ディレクトリを使い、既存のログインを引き継いで普段のMCP設定（Codexから利用する外部ツールの設定）を外しました。実アプリではテンプレートアイコンのファイルを読むR2ストレージがローカル環境に設定されておらず、アイコンの取得がHTTP 500を返しました。手動入力からの登録と請求日の確認は完了しています。

Qiitaに投稿するときは、原稿の相対パスで参照しているPNGをアップロードし、画像参照を差し替えます。
