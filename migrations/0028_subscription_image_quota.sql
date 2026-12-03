CREATE TABLE subscription_image_quota (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  attempts INTEGER NOT NULL
);
