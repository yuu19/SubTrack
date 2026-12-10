-- Additive Better Auth OAuth tables for the opt-in MCP preview.
CREATE TABLE "oauth_client" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "client_id" TEXT NOT NULL UNIQUE,
  "client_secret" TEXT,
  "client_discovery_id" TEXT,
  "disabled" INTEGER DEFAULT 0,
  "skip_consent" INTEGER,
  "enable_end_session" INTEGER,
  "subject_type" TEXT,
  "scopes" TEXT,
  "client_credentials_scopes" TEXT,
  "user_id" TEXT REFERENCES "user"("id") ON DELETE CASCADE,
  "created_at" INTEGER,
  "updated_at" INTEGER,
  "name" TEXT,
  "uri" TEXT,
  "icon" TEXT,
  "contacts" TEXT,
  "tos" TEXT,
  "policy" TEXT,
  "software_id" TEXT,
  "software_version" TEXT,
  "software_statement" TEXT,
  "redirect_uris" TEXT NOT NULL,
  "post_logout_redirect_uris" TEXT,
  "backchannel_logout_uri" TEXT,
  "backchannel_logout_session_required" INTEGER,
  "token_endpoint_auth_method" TEXT,
  "application_type" TEXT,
  "jwks" TEXT,
  "jwks_uri" TEXT,
  "grant_types" TEXT,
  "response_types" TEXT,
  "require_pkce" INTEGER,
  "dpop_bound_access_tokens" INTEGER DEFAULT 0,
  "reference_id" TEXT,
  "metadata" TEXT
);
--> statement-breakpoint
CREATE INDEX "oauth_client_user_id_idx" ON "oauth_client" ("user_id");
--> statement-breakpoint
CREATE TABLE "oauth_resource" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "identifier" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "access_token_ttl" INTEGER,
  "refresh_token_ttl" INTEGER,
  "signing_algorithm" TEXT,
  "signing_key_id" TEXT,
  "allowed_scopes" TEXT,
  "custom_claims" TEXT,
  "dpop_bound_access_tokens_required" INTEGER DEFAULT 0,
  "disabled" INTEGER DEFAULT 0,
  "created_at" INTEGER,
  "updated_at" INTEGER,
  "policy_version" INTEGER DEFAULT 1,
  "metadata" TEXT
);
--> statement-breakpoint
CREATE TABLE "oauth_client_resource" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "client_id" TEXT NOT NULL REFERENCES "oauth_client"("client_id") ON DELETE CASCADE,
  "resource_id" TEXT NOT NULL REFERENCES "oauth_resource"("identifier") ON DELETE CASCADE,
  "metadata" TEXT,
  "created_at" INTEGER
);
--> statement-breakpoint
CREATE INDEX "oauth_client_resource_client_id_idx" ON "oauth_client_resource" ("client_id");
--> statement-breakpoint
CREATE INDEX "oauth_client_resource_resource_id_idx" ON "oauth_client_resource" ("resource_id");
--> statement-breakpoint
CREATE TABLE "oauth_refresh_token" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "token" TEXT NOT NULL UNIQUE,
  "client_id" TEXT NOT NULL REFERENCES "oauth_client"("client_id") ON DELETE CASCADE,
  "session_id" TEXT REFERENCES "session"("id") ON DELETE SET NULL,
  "user_id" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "reference_id" TEXT,
  "authorization_code_id" TEXT,
  "resources" TEXT,
  "requested_user_info_claims" TEXT,
  "expires_at" INTEGER NOT NULL,
  "created_at" INTEGER NOT NULL,
  "revoked" INTEGER,
  "rotated_at" INTEGER,
  "rotation_replay_response" TEXT,
  "rotation_replay_expires_at" INTEGER,
  "auth_time" INTEGER,
  "confirmation" TEXT,
  "scopes" TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX "oauth_refresh_token_client_id_idx" ON "oauth_refresh_token" ("client_id");
--> statement-breakpoint
CREATE INDEX "oauth_refresh_token_session_id_idx" ON "oauth_refresh_token" ("session_id");
--> statement-breakpoint
CREATE INDEX "oauth_refresh_token_user_id_idx" ON "oauth_refresh_token" ("user_id");
--> statement-breakpoint
CREATE INDEX "oauth_refresh_token_authorization_code_id_idx" ON "oauth_refresh_token" ("authorization_code_id");
--> statement-breakpoint
CREATE TABLE "oauth_access_token" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "token" TEXT NOT NULL UNIQUE,
  "client_id" TEXT NOT NULL REFERENCES "oauth_client"("client_id") ON DELETE CASCADE,
  "session_id" TEXT REFERENCES "session"("id") ON DELETE SET NULL,
  "user_id" TEXT REFERENCES "user"("id") ON DELETE CASCADE,
  "reference_id" TEXT,
  "authorization_code_id" TEXT,
  "resources" TEXT,
  "requested_user_info_claims" TEXT,
  "refresh_id" TEXT REFERENCES "oauth_refresh_token"("id") ON DELETE CASCADE,
  "expires_at" INTEGER NOT NULL,
  "created_at" INTEGER NOT NULL,
  "revoked" INTEGER,
  "confirmation" TEXT,
  "scopes" TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX "oauth_access_token_client_id_idx" ON "oauth_access_token" ("client_id");
--> statement-breakpoint
CREATE INDEX "oauth_access_token_session_id_idx" ON "oauth_access_token" ("session_id");
--> statement-breakpoint
CREATE INDEX "oauth_access_token_user_id_idx" ON "oauth_access_token" ("user_id");
--> statement-breakpoint
CREATE INDEX "oauth_access_token_authorization_code_id_idx" ON "oauth_access_token" ("authorization_code_id");
--> statement-breakpoint
CREATE INDEX "oauth_access_token_refresh_id_idx" ON "oauth_access_token" ("refresh_id");
--> statement-breakpoint
CREATE TABLE "oauth_consent" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "client_id" TEXT NOT NULL REFERENCES "oauth_client"("client_id") ON DELETE CASCADE,
  "user_id" TEXT REFERENCES "user"("id") ON DELETE CASCADE,
  "reference_id" TEXT,
  "resources" TEXT,
  "requested_user_info_claims" TEXT,
  "scopes" TEXT NOT NULL,
  "created_at" INTEGER NOT NULL,
  "updated_at" INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX "oauth_consent_client_id_idx" ON "oauth_consent" ("client_id");
--> statement-breakpoint
CREATE INDEX "oauth_consent_user_id_idx" ON "oauth_consent" ("user_id");
--> statement-breakpoint
CREATE TABLE "oauth_client_assertion" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "expires_at" INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "oauth_client_resource_pair_idx" ON "oauth_client_resource" ("client_id", "resource_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "oauth_consent_account_client_idx" ON "oauth_consent" ("user_id", "client_id");
--> statement-breakpoint
CREATE TRIGGER "oauth_revoke_on_disconnect" AFTER DELETE ON "oauth_consent"
BEGIN
  DELETE FROM "oauth_access_token" WHERE "user_id" = OLD."user_id" AND "client_id" = OLD."client_id";
  DELETE FROM "oauth_refresh_token" WHERE "user_id" = OLD."user_id" AND "client_id" = OLD."client_id";
  DELETE FROM "verification"
  WHERE substr("identifier", 1, 32) = 'subtrack-mcp:authorization_code:'
    AND CASE WHEN json_valid("value") THEN
      json_extract("value", '$.userId') = OLD."user_id"
      AND json_extract("value", '$.query.client_id') = OLD."client_id"
    ELSE 0 END;
END;
