# サブスク登録用MCPツールの検証

契約候補をSubTrackに渡すと、登録済みの可能性がある候補と、情報の確認が必要な候補を判別できます。登録できる候補の中から、ユーザーが選んだものだけを保存します。

この試作はローカルの検証専用です。起動するたびに、架空の利用者と登録済みの「Example Video」をメモリ上のSQLiteに作成します。終了すると登録結果は消えます。

## 自動テスト

```bash
pnpm install --frozen-lockfile
pnpm --filter @subtrack/api test src/mcp/subscriptions.spec.ts
```

MCPクライアントから2つのツールを呼び出し、重複候補の判定、情報不足、選択した候補の登録、再試行、登録上限を確認します。

## 手動で2つのツールを試す

```bash
pnpm --filter @subtrack/api mcp:preview
```

MCPクライアントから `http://127.0.0.1:8789/mcp` に Streamable HTTP で接続します。接続先には `127.0.0.1` を使い、認証方式は「認証なし」を選びます。

1. `preview_subscriptions` に次の架空データを渡します。1件目は `possible_duplicate`、2件目は次回請求日を実行日以降に設定すると `ready`、3件目は `needs_confirmation` と表示されます。

   ```json
   {
     "subscriptions": [
       {"serviceName": "Example Video", "planName": "Standard"},
       {"serviceName": "Example Music", "amount": 900, "currency": "JPY", "cycle": "monthly", "billingDay": 25, "nextBillingDate": "2026-12-25"},
       {"serviceName": "Example Storage", "amount": 500, "currency": "JPY", "cycle": "monthly"}
     ]
   }
   ```

   `billingDay` は1〜31の固定日（その日がない月は月末）か、毎回月末を指定する `"last_day"` です。未指定の場合や、利用者の請求タイムゾーンで次回請求日が過去の場合は `needs_confirmation` になります。

2. 「Example Music」の内容を確認し、`create_subscriptions` にプレビューの `previewId` と `candidateIds: [2]` を渡します。`created` と登録した契約のIDが返ります。プレビューの有効期間は15分です。
3. 同じ引数で登録を再試行すると、同じ契約IDと `already_created` が返ります。新しいプレビューで「Example Music」を確認すると `possible_duplicate` が返ります。

## ChatGPTから試す

対応ワークスペースで Secure MCP Tunnel を利用できる場合は、トンネルの転送先に `http://127.0.0.1:8789/mcp` を指定します。ChatGPT Webの「プラグイン」からカスタムMCPサーバーを追加し、接続方式として「Tunnel」を選びます。検証専用サーバーの認証方式は「認証なし」です。 [Secure MCP Tunnelの設定](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) · [カスタムMCPの接続条件](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)

Gmailとの組み合わせを試す場合は、検証用メールボックスに架空の請求メールを用意します。ChatGPTに、送信予定の契約項目を提示してからプレビューを呼ぶよう依頼します。プレビューの結果を見て、登録する候補を指定します。実メールや本番のサブスク情報は、アカウント連携とデータの取り扱いを確認した後に扱います。
