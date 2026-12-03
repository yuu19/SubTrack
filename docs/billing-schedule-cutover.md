# 請求スケジュールの本番切り替え

請求ルールを保存する方式へ切り替える際は、契約の登録・編集と定期通知を一時停止します。旧Workerは変更前のデータ構造を参照し、新Workerは変更後の構造を参照します。

## 切り替えの順序

1. PRをマージする前に、GitHub Actionsの「Deploy to Cloudflare Workers」を一時的に無効にし、実行中のデプロイが完了していることを確認します。
2. 本番へのアクセスをメンテナンス表示に切り替え、公開ホスト名とWorkerへの直接アクセスから書き込めないことを確認します。CloudflareのCronトリガーと、通知配信エンドポイントを呼び出す外部ジョブがあれば停止します。実行中のリクエストと通知処理が完了するまで待ちます。
3. 本番D1（`dishpage-database`）の復元地点を記録し、バックアップを取得します。契約件数を控えます。
4. 本番D1にマイグレーションを一度適用します。

   ```sh
   pnpm exec wrangler d1 execute dishpage-database --remote --file migrations/0029_billing_schedule.sql
   pnpm exec wrangler d1 execute dishpage-database --remote --command "PRAGMA table_xinfo(tracked_subscription); SELECT COUNT(*) AS subscriptions FROM tracked_subscription; PRAGMA foreign_key_check;"
   ```

   契約件数が一致し、外部キーの違反がなく、最初の請求予定日・請求間隔・請求日ルールに対応する列があることを確認します。

5. PRをマージし、「Deploy to Cloudflare Workers」を再度有効にします。更新後の `main` を対象にワークフローを手動実行します。デプロイがCronトリガーも反映する場合は、契約一覧とカレンダーを確認できるまで通知配信エンドポイントの停止を維持します。
6. オペレーター用のアクセスで契約一覧とカレンダーを開き、初回支払日を空欄にしたテスト契約を登録します。請求予定日が両画面で一致することを確認します。確認後、アクセス制限と通知配信の停止を解除します。

## 切り替えに失敗した場合

アクセスと通知の停止を維持します。旧Workerへ戻す場合は切り替え直前のD1も復元し、WorkerとD1が同じ形式になったことを確認してから再開します。
