# SubTrack

サブスクリプション管理アプリ。SvelteKit（Web）と Hono（API）は別の Cloudflare Worker。
このファイルの運用手順は本番での実行を許可するものではない。

- `apps/web`: SSR、Form Actions、UI、オフライン同期、PWA。既存オリジンを維持し API を Service Binding で呼ぶ。ここにDBバインディング、Drizzleクエリ、決済・認証のサーバーロジックを追加しない。
- `apps/api`: Honoルート、Better Auth、管理者アクセス制御、Stripe、通知、Cron、R2/KV/D1。マイグレーションとDrizzle設定もここにある。
- `packages/domain`: 請求日・ロケール・表示モデルなど、フレームワークに依存しない共有ロジック。
- `packages/schemas`: Web/APIが共有するZodとビューの既定値。
- `packages/api-client`: Hono RPCと日付を含むSSRペイロードのデコード。

`pnpm install --frozen-lockfile`、`pnpm db:push`、`pnpm dev`。
`pnpm check`、`pnpm test:server`、`pnpm test:e2e`。
ローカル/CIビルドには `SUBTRACK_LOCAL_CHECK=true WRANGLER_SEND_METRICS=false pnpm build` を使う。
ブラウザE2Eは分離したSQLiteを生成し、実Stripe・実メール・本番D1を使わない。
ワーカーの切り替え、Cron、切り戻しは [運用手順](docs/hono-worker-cutover.md) を参照。
