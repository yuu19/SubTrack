ALTER TABLE `tracked_subscription` ADD COLUMN `create_idempotency_key` text;
--> statement-breakpoint
ALTER TABLE `tracked_subscription` ADD COLUMN `create_idempotency_hash` text;
--> statement-breakpoint
CREATE TABLE `subscription_create_key` (
  `user_id` text NOT NULL REFERENCES `user`(`id`) ON DELETE CASCADE,
  `key` text NOT NULL,
  `request_hash` text NOT NULL,
  `subscription_id` integer NOT NULL,
  PRIMARY KEY (`user_id`, `key`)
);
--> statement-breakpoint
CREATE INDEX `tracked_subscription_user_status_idx`
  ON `tracked_subscription` (`user_id`, `status`);
--> statement-breakpoint
CREATE TRIGGER `tracked_subscription_reserve_create_key`
AFTER INSERT ON `tracked_subscription`
WHEN NEW.create_idempotency_key IS NOT NULL
BEGIN
  INSERT INTO subscription_create_key (user_id, key, request_hash, subscription_id)
  VALUES (NEW.user_id, NEW.create_idempotency_key, NEW.create_idempotency_hash, NEW.id);
END;
