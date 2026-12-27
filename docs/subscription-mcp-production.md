# MCP 本番移行と切り戻し

この文書は実施許可・完了記録を兼ねない。0034 はプレビュー中は隔離 D1 専用。プレビュー終了、本番変更承認、復元試験合格まで本番に適用しない。以下はリポジトリのルートから実行する。リモート操作は対象と権限を確認した担当者だけが行う。

## 1. 事前調査（読み取り）

- リリース SHA、担当者、作業窓、直前の Web/API バージョン、設定、Cron、復旧点と許容停止時間を変更票に残す。並行デプロイを止める。
- Cloudflare のアカウントと apps/api/wrangler.toml の DB を照合する。本番は dishpage-database（7d89d33d-c90c-4e5b-806a-dd7e14ca0bd5）。検証 DB や同名の別 ID なら中止。
- 下記の関数を同じ Bash セッションで使用する。台帳は存在するものだけ参照する。ファイル番号が重複するため番号の最大値だけで判断しない。

```bash
production_d1() { pnpm --dir apps/api exec wrangler d1 "$@"; }
inspect_schema() {
  production_d1 execute dishpage-database --remote --command "$(cat apps/api/operations/verify-mcp.sql)"
}
production_d1 info dishpage-database
production_d1 execute dishpage-database --remote --command "SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name"
inspect_schema
```

D1 コンソールで次も確認する。結果はアクセス制限した変更票に集計のみ記録する。

```sql
SELECT id,name,applied_at FROM d1_migrations ORDER BY id;
SELECT count(*) FROM "user";
SELECT count(*) FROM "session";
SELECT count(*) FROM verification;
SELECT count(*) FROM tracked_subscription;
PRAGMA quick_check;
PRAGMA foreign_key_check;
```

台帳がない場合は過去の実行記録と DDL を照合する。user.id、session.id、verification の identifier/value/expires_at、0030〜0032 の既存 deploy.yaml 検証項目を確認する。quick_check は ok、外部キー違反は 0 件が条件。対象の定義は移行 SQL と比較する。検証 SQL は種類・名前・所属テーブルと UNIQUE 索引2本の一意性を確認する。列やトリガー本文の一致までは保証しない。

| oauth_ready | import_ready | 判断 |
|---|---|---|
| 0 | 0 | 34個すべて未作成なら0033から |
| 1 | 0 | 0034の10個すべて未作成なら0034から |
| 1 | 1 | missing_objects が NULL なら再適用せず検証へ |
| 0 | 1 | 中止して調査 |

一部欠落、同名衝突、台帳との矛盾、検査失敗時は作業を止める。0033 は7表・16明示索引・1トリガー、0034 は2表・5明示索引・3トリガー。自動索引は除く。

## 2. バックアップと復元試験

[メンテナンス手順](maintenance-mode.md) に従い all、pauseBackground=true とし、Cron 配信・他の書き込みも止め、反映と処理終了を確認する。件数を再取得する。D1 Time Travel の保持期間と復元可能な時点を確認する。エクスポート中の停止時間も確保する。

```bash
umask 077
# BACKUP_DIR はリポジトリ外の暗号化された作業専用ディレクトリ（絶対パス）
backup="${BACKUP_DIR:?}/before-mcp-$(date -u +%Y%m%dT%H%M%SZ).sql"
production_d1 time-travel info dishpage-database
production_d1 export dishpage-database --remote --output "$backup"
test -s "$backup" && sha256sum "$backup" > "$backup.sha256"
sha256sum -c "$backup.sha256"
```

各コマンドが失敗したら中止。UTC 時刻、bookmark、ハッシュ、保管先、アクセス権、削除期限を記録し、暗号化した別保管先から取得して再照合する。SQL は個人情報・認証情報を含む。Git、Actions 成果物、通常の staging、チケットには置かない。

1. 本番相当のアクセス制御を持ち、Worker、Cron、外部送信に接続しない空の一時 D1 を用意する。隔離用 Wrangler 設定と資格情報に切り替え、ID が本番・共有 staging と異なることを二者で確認する。
2. 隔離用設定のディレクトリで `wrangler d1 execute <一時DB名> --remote --file "$backup"` を実行する。復元先で上記スキーマ、全業務表の件数、quick_check、foreign_key_check を元と比較する。所要時間と差分を残す。
3. 一時 D1 で未適用分だけを次節の順にリハーサルする。既存件数・制約・DDL を再確認する。失敗や時間超過なら本番移行を延期する。試験後に一時 DB と作業コピーを廃棄し記録する。試験と本番作業を分ける場合は停止解除後の変更を考慮し、本番作業直前に再度バックアップする。

## 3. 承認後の移行

対象を再確認し、次のコマンドを一段ずつ実行する。旧 SQL の一括適用、db:push、失敗時の無条件再実行は禁止。直接 execute では Wrangler の移行台帳は更新されない。各ファイルの SHA-256、実行時刻、結果を運用台帳で管理する。

```bash
production_d1 execute dishpage-database --remote --file migrations/0033_readonly_mcp_oauth.sql
inspect_schema
```

1 / 0 と未適用10個を確認してから次に進む。

```bash
production_d1 execute dishpage-database --remote --file migrations/0034_mcp_subscription_import.sql
inspect_schema
```

1 / 1、欠落なし、DDL 一致、既存件数不変、整合性検査合格を確認。初回適用時は新規9表が空であることを確認する。トリガーのために本番へ直接テスト行を投入しない。復元とトリガーの最小試験は `python3 scripts/test_mcp_production.py -v` で実行できる（SQLite 3.42 以上、架空データのみ）。本番バックアップの復元試験は別途必要。

## 4. デプロイと疎通確認

deploy.yaml は全 stage で両 Worker の更新前に0030〜0032と上記 SQL を検査する。**MCP 無効でも0033・0034が不足すると通常リリースも停止する。** マージ前に移行日程と緊急復旧用の既知の正常バージョンを確保する。Actions は移行も MCP の設定変更も行わない。

既存の [Worker 切り替え](hono-worker-cutover.md) 完了後、main の Deploy SubTrack Workers を normal で実行する。各段階は apps/api/wrangler.toml の [vars] を個別 PR で変更し、承認・デプロイ・確認の順で進める。ダッシュボードだけで変更すると再デプロイで上書きされ得る。API は非公開のままにする。

| 段階 | MCP_ENABLED | MCP_PUBLIC_MODE | MCP_IMPORT_CLEANUP_ENABLED | MCP_WRITE_ENABLED |
|---|---|---|---|---|
| 初回 | false | false | false | false |
| 読み取り | true | true | false | false |
| 削除処理を追加 / 書き込み停止 | true | true | true | false |
| 書き込み | true | true | true | true |
| MCP 停止、削除のみ継続 | false | false | true | false |

値はすべて文字列。読み取りの段階から MCP_ORIGIN は https://subtracknotify.com （末尾スラッシュなし）、MCP_CLIENT_ID と MCP_REDIRECT_URI は本番 ChatGPT の設定画面で確認した CIMD URL とコールバックの組に固定し、[API の許可形式](../apps/api/src/mcp/oauth.ts) と照合する。MCP_STAGING_MODE と MCP_STAGING_TEST_EMAIL は設定しない。既存の BETTER_AUTH_URL、Google コールバック、認証 secret の設定を確認する。公開時は必ず PUBLIC_MODE を同時に有効にして確認済みメールを要求する。

1. 初回デプロイ後、メンテナンス解除と通知再開を確認。通常ログインと契約一覧が正常、下記メタデータと POST /api/mcp は 404。以降は毎段階で通常機能も再確認する。
2. 読み取りでは下記が 200、リダイレクトなし。resource は本番 /api/mcp、issuer は本番 /api/auth、PKCE は S256、scopes_supported に mcp:create がない。未認証の MCP 呼び出しは拒否される。専用の確認済みアカウントで Google ログイン・同意、get_profile と架空候補の preview_subscriptions、登録ツール非表示、解除後の旧トークン拒否を確認する。
3. 削除処理の追加後、実際の API に CRON_ENABLED="true" と UTC 毎時0分のスケジュールが1つだけあり、旧 Worker にないことを確認。次節の完了ログと通知試験合格まで書き込みを開けない。
4. 書き込みでは mcp:create の公示、再同意前の旧権限で登録不可、[承認フロー](subscription-mcp-import.md) で承認前の登録拒否、承認した架空の1件だけ登録、同一バッチ再試行で重複なしを確認。未登録候補は約15分後にアクセス不可、連携維持中の次回 Cron 後に削除を確認する。専用アカウントで登録したテスト契約を UI で削除し、連携解除する。トークン、認可コード、候補や個人情報は記録しない。

```bash
origin=https://subtracknotify.com
curl -siS "$origin/.well-known/oauth-protected-resource/api/mcp"
curl -siS "$origin/.well-known/oauth-authorization-server/api/auth"
```

## 5. Cron 監視

公開前に Cloudflare Workers Logs の subtrack-api の scheduled イベントを確認し、監視基盤へ必要な集計だけを転送する。削除を有効にした時点から、Cron 自身に依存しない監視を5分間隔で実行する。運用当番と代替連絡先に次のルールを設定する。

- UTC 毎時0分から15分以内に当該回の `[mcp-import-cleanup]` の completedAt（Unix ms）がない、または scheduled 例外があれば即時通知。通知処理の `[cron]` だけで成功としない。
- batches と codes を個別に集計する。remaining > 0 が2回連続、または deleted が上限の2500件に達したら警告。oldestMs >= 7200000 なら緊急通知し、書き込みを停止する。完了後に残る期限切れ件数は次の SQL でも確認できる。
- 本番データを操作せず、監視先のテスト入力で正常、欠測、超過、復旧を再現し、当番への到達を記録する。計画停止中も滞留時間を追跡する。復旧時は KV の pauseBackground、スケジュール、D1 エラー、次回完了と残件解消を確認する。通知ジョブを含む Cron 全体を手動で再送しない。

```sql
SELECT 'batches' AS kind, count(*) AS remaining,
       coalesce(unixepoch('subsecond') * 1000 - min(expires_at), 0) AS oldest_ms
FROM mcp_import_batch WHERE expires_at <= unixepoch('subsecond') * 1000
UNION ALL
SELECT 'codes', count(*), coalesce(unixepoch('subsecond') * 1000 - min(expires_at), 0)
FROM mcp_import_code_grant WHERE expires_at <= unixepoch('subsecond') * 1000;
```

## 6. 障害時

1. 登録の異常・滞留時は直前の「削除処理を追加」版へ API を戻し、設定 PR も戻す。書き込みツール、既存トークンからの登録が拒否され、削除と通知が続くことを確認。結果不明の登録を再送せず、契約と作成レシートを照合する。
2. 認証や情報漏えいの疑いがあれば MCP 停止、削除のみ継続の設定へ移る。必要なら先にメンテナンスで遮断する。既存認可の失効を確認するまで再開しない。Web も原因なら互換版に戻す。ゲートが失敗する場合は新規デプロイを強行せず Cloudflare の保存済み正常版へのロールバックを使い、バインディングと Cron を再確認する。
3. DB オブジェクトを安易に削除しない。特に verification のトリガーは MCP 停止後も残る。既存認証の障害や破損時は再度書き込みを遮断し、障害時点のバックアップを別途確保する。差分修正を優先する。
4. 全体復旧は最終手段。復元点以降の通常契約、決済反映、認証・失効情報も巻き戻る。損失範囲、再照合計画と別承認を得て、D1 の Time Travel で記録済み bookmark を指定し、対象 ID と時刻を再確認して復元する。保持期間外は試験済みバックアップを新規 D1 に復元し、検証後に API の DB バインディングを切り替える。移行前に戻した場合は対応する旧 Worker を使う。件数、制約、失効状態、Stripe 再送、通常ログイン、通知を照合してから再開する。

## 実施記録

変更票に環境、DB ID、UTC 開始・終了、承認者、実行者、SHA、適用前後の検査結果、復元点・復元試験時間、Worker 版、各段階の疎通、アラート受信者、切り戻し判断、試験データ廃棄を記録する。本番の調査・復元・公開・監視設定は未実施。
