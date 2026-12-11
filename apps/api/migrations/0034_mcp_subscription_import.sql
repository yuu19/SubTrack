-- Apply only to the dedicated MCP staging database while writes are in preview.
CREATE TABLE mcp_import_batch (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  grant_id TEXT NOT NULL REFERENCES oauth_consent(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  candidates TEXT NOT NULL CHECK (json_valid(candidates)),
  approved_ids TEXT CHECK (approved_ids IS NULL OR json_valid(approved_ids)),
  CHECK (expires_at > created_at)
);
--> statement-breakpoint
CREATE INDEX mcp_import_owner_expiry ON mcp_import_batch(user_id, expires_at);
--> statement-breakpoint
CREATE INDEX mcp_import_expiry ON mcp_import_batch(expires_at);
--> statement-breakpoint
CREATE INDEX mcp_import_grant ON mcp_import_batch(grant_id);
--> statement-breakpoint
-- Bind a write-scope code to the consent that existed when Better Auth issued
-- it, not whichever consent exists later when the code is exchanged.
CREATE TABLE mcp_import_code_grant (
  code_hash TEXT PRIMARY KEY NOT NULL,
  grant_id TEXT NOT NULL REFERENCES oauth_consent(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX mcp_import_code_expiry ON mcp_import_code_grant(expires_at);
--> statement-breakpoint
CREATE INDEX mcp_import_code_consent ON mcp_import_code_grant(grant_id);
--> statement-breakpoint
CREATE TRIGGER mcp_import_bind_code
AFTER INSERT ON verification
WHEN substr(NEW.identifier, 1, 32) = 'subtrack-mcp:authorization_code:'
BEGIN
  DELETE FROM mcp_import_code_grant WHERE expires_at <= cast(unixepoch('subsecond') * 1000 as integer);
  INSERT INTO mcp_import_code_grant(code_hash, grant_id, expires_at)
  SELECT NEW.identifier, g.id, NEW.expires_at FROM oauth_consent g
    WHERE json_valid(NEW.value) = 1
      AND g.user_id = json_extract(NEW.value, '$.userId')
      AND g.client_id = json_extract(NEW.value, '$.query.client_id')
      AND 'mcp:create' IN (SELECT value FROM json_each(g.scopes));
END;
--> statement-breakpoint
CREATE TRIGGER mcp_import_check_code_before_token
BEFORE INSERT ON oauth_access_token
WHEN 'mcp:create' IN (SELECT value FROM json_each(NEW.scopes))
BEGIN
  SELECT RAISE(ABORT, 'MCP write authorization is no longer valid')
  WHERE NOT EXISTS (
    SELECT 1 FROM mcp_import_code_grant k JOIN oauth_consent g ON g.id = k.grant_id
    WHERE k.code_hash = NEW.authorization_code_id
      AND k.expires_at > cast(unixepoch('subsecond') * 1000 as integer)
      AND g.user_id = NEW.user_id AND g.client_id = NEW.client_id
      AND 'mcp:create' IN (SELECT value FROM json_each(g.scopes))
  );
  DELETE FROM mcp_import_code_grant WHERE code_hash = NEW.authorization_code_id;
END;
--> statement-breakpoint
-- A later grant of new permissions must not revive batches approved before a
-- write scope or resource was removed.
CREATE TRIGGER mcp_import_invalidate_on_downgrade
AFTER UPDATE OF scopes, resources ON oauth_consent
WHEN 'mcp:create' NOT IN (SELECT value FROM json_each(NEW.scopes))
  OR NEW.resources IS NOT OLD.resources
BEGIN
  DELETE FROM oauth_access_token
    WHERE user_id = OLD.user_id AND client_id = OLD.client_id
      AND 'mcp:create' IN (SELECT value FROM json_each(scopes));
  DELETE FROM mcp_import_batch WHERE grant_id = OLD.id;
  DELETE FROM mcp_import_code_grant WHERE grant_id = OLD.id;
END;
