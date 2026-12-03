CREATE TABLE `__new_tracked_subscription` (
	`id` integer PRIMARY KEY,
	`user_id` text REFERENCES `user`(`id`) ON DELETE set null,
	`category_id` integer REFERENCES subscription_category(id) ON DELETE set null,
	`payment_method_id` integer REFERENCES subscription_payment_method(id) ON DELETE set null,
	`service_name` text NOT NULL,
	`service_template_id` text,
	`plan_name` text,
	`service_url` text,
	`price_edited_by_user` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`color` text DEFAULT 'blue' NOT NULL,
	`icon_type` text DEFAULT 'preset' NOT NULL,
	`icon_value` text DEFAULT 'box' NOT NULL,
	 `billing_interval_months` integer NOT NULL CHECK (billing_interval_months IN (1,3,12)),
	`cycle` text NOT NULL GENERATED ALWAYS AS (CASE billing_interval_months WHEN 1 THEN 'monthly' WHEN 3 THEN 'quarterly' WHEN 12 THEN 'yearly' END) VIRTUAL,
	`amount` real NOT NULL,
	`currency` text DEFAULT 'JPY' NOT NULL,
	`first_payment_date` text,
	`first_scheduled_billing_date` text NOT NULL,
	`billing_day` integer CHECK (billing_day BETWEEN 1 AND 31),
	`notify_days_before` integer DEFAULT 1 NOT NULL,
	`last_notified_at` integer,
	`last_notified_date` text,
 `last_notified_billing_date` text,
	`canceled_at` integer,
	`cancellation_url` text,
	`cancellation_method` text,
	`cancellation_memo` text,
	`cancellation_deadline_memo` text,
	`tags` text NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);

INSERT INTO __new_tracked_subscription (id, user_id, category_id, payment_method_id, service_name, service_template_id, plan_name, service_url, price_edited_by_user, status, color, icon_type, icon_value, billing_interval_months, amount, currency, first_payment_date, first_scheduled_billing_date, billing_day, notify_days_before, last_notified_at, last_notified_date, last_notified_billing_date, canceled_at, cancellation_url, cancellation_method, cancellation_memo, cancellation_deadline_memo, tags, updated_at, created_at)
SELECT id, user_id, category_id, payment_method_id, service_name, service_template_id, plan_name, service_url, price_edited_by_user, status, color, icon_type, icon_value, CASE cycle WHEN 'monthly' THEN 1 WHEN 'quarterly' THEN 3 WHEN 'yearly' THEN 12 END, amount, currency, substr(first_payment_date, 1, 10), substr(first_payment_date, 1, 10), CAST(substr(first_payment_date, 9, 2) AS INTEGER), notify_days_before, last_notified_at, last_notified_date, date(last_notified_date, '+' || notify_days_before || ' days'), canceled_at, cancellation_url, cancellation_method, cancellation_memo, cancellation_deadline_memo, tags, updated_at, created_at
FROM tracked_subscription;

DROP TABLE tracked_subscription;
ALTER TABLE __new_tracked_subscription RENAME TO tracked_subscription;
