CREATE TABLE subscription_image_daily_usage (
  day TEXT NOT NULL,
  account_key TEXT NOT NULL,
  attempts INTEGER NOT NULL,
  PRIMARY KEY (day, account_key)
);
