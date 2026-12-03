# 請求スケジュールの本番切り替え

請求ルールを保存する方式へ切り替える際は、契約の登録・編集と定期通知を一時停止します。旧Workerは変更前のデータ構造を参照し、新Workerは変更後の構造を参照します。

## 切り替えの順序

1. PRをマージする前に、GitHub Actionsの「Deploy to Cloudflare Workers」を一時的に無効にし、実行中のデプロイが完了していることを確認します。
2. 本番へのアクセスをメンテナンス表示に切り替え、公開ホスト名とWorkerへの直接アクセスから書き込めないことを確認します。CloudflareのCronトリガーと、通知配信エンドポイントを呼び出す外部ジョブがあれば停止します。通知停止用の設定は次節の手順で反映します。実行中のリクエストと通知処理が完了するまで待ちます。
3. 本番D1（`dishpage-database`）の復元地点を記録し、バックアップを取得します。契約件数を控えます。
4. 本番D1にマイグレーションを一度適用します。

   ```sh
   pnpm exec wrangler d1 execute dishpage-database --remote --file migrations/0029_billing_schedule.sql
   pnpm exec wrangler d1 execute dishpage-database --remote --command "PRAGMA table_xinfo(tracked_subscription); SELECT COUNT(*) AS subscriptions FROM tracked_subscription; PRAGMA foreign_key_check;"
   ```

   契約件数が一致し、外部キーの違反がなく、最初の請求予定日・請求間隔・請求日ルールに対応する列があることを確認します。

5. PRをマージし、「Deploy to Cloudflare Workers」を再度有効にします。更新後の `main` を対象にワークフローを手動実行します。通知停止用の設定でデプロイされたことを確認します。
6. オペレーター用のアクセスで契約一覧とカレンダーを開き、初回支払日を空欄にしたテスト契約を登録します。請求予定日が両画面で一致することを確認します。確認後、次節の手順で通知を再開し、アクセス制限を解除します。

## デプロイ中の通知を止める

1. 通常運用時の `PUSH_CRON_URL` を控えます。稼働中のWorkerとGitHub Actionsの本番環境で、このシークレットの値を一時的に `disabled-during-cutover` に変更します。CronはURLの検証に失敗すると通知配信を呼び出さず終了します。外部ジョブは停止したままにします。
2. 新しいWorkerのデプロイでCronトリガーが再設定されても、GitHub Actionsから停止用の値が反映されます。動作確認の間はそのままにします。
3. 動作確認後、稼働中のWorkerとGitHub Actionsの両方で、控えておいた通知配信URLに戻します。外部ジョブを再開する場合は、この後に再開します。

## 切り替えに失敗した場合

アクセスと通知の停止を維持します。旧Workerへ戻す場合は切り替え直前のD1も復元し、WorkerとD1が同じ形式になったことを確認してから再開します。
