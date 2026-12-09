-- Never guess which account owns an ambiguous legacy browser endpoint.
-- Those browsers can register again after revoking the old subscription.
DELETE FROM push_subscription
WHERE endpoint IN (
  SELECT endpoint FROM push_subscription GROUP BY endpoint HAVING COUNT(DISTINCT user_id) > 1
);

-- A same-owner duplicate is not ambiguous. Keep the newest registration.
DELETE FROM push_subscription AS older
WHERE EXISTS (
  SELECT 1 FROM push_subscription AS newer
  WHERE newer.endpoint = older.endpoint
    AND (newer.updated_at > older.updated_at
      OR (newer.updated_at = older.updated_at AND newer.id > older.id))
);

DROP INDEX IF EXISTS push_subscription_endpoint_idx;
CREATE UNIQUE INDEX push_subscription_endpoint_unique ON push_subscription(endpoint);

ALTER TABLE user ADD COLUMN notification_preference_reviewed integer NOT NULL DEFAULT 0;
-- Preserve explicit or unknown legacy choices rather than prompting again.
UPDATE user SET notification_preference_reviewed = 1;

ALTER TABLE user ADD COLUMN push_preview_mode text NOT NULL DEFAULT 'summary';
